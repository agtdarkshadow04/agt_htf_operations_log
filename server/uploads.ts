/**
 * Uploaded images (#10, SEC-9, DATA-9): detection by magic bytes, storage as `uploads/<uuid>.<ext>`, who may see a
 * file, the daily clean-up of unused uploads, and the routes: `POST /api/member/uploads` and `GET /uploads/{name}`.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AdminMember } from '../src/lib/api';
import { canSeeLog, isReviewer } from '../src/lib/logRules';
import type { LogViewer } from '../src/lib/logRules';
import { FILE_EXTENSIONS, STORED_UPLOAD_NAME, UPLOAD_TYPES, uploadPath } from '../src/lib/uploads';
import type { UploadExtension, UploadMimeType } from '../src/lib/uploads';
import { setAudit } from './audit';
import type { AppContext } from './context';
import { setting } from './context';
import { maintenanceError } from './dataWrite';
import { HttpError, readMultipart } from './http';
import type { UploadedFile } from './http';
import { SECURITY, errorResponses } from './openapi';
import * as repo from './repository';
import type { UploadRecord } from './repository';
import { UploadFormSchema, UploadSchema } from './schemas';

export interface DetectedImage { mimeType: UploadMimeType; extension: UploadExtension; width: number; height: number }

/**
 * The type and dimensions of a PNG, JPEG, WebP or GIF from its bytes (SEC-9); null for anything else, including SVG,
 * and for an image whose header cannot be read.
 */
export function detectImage(data: Buffer): DetectedImage | null {
  const found = (extension: UploadExtension, width: number, height: number): DetectedImage | null =>
    width > 0 && height > 0 ? { mimeType: UPLOAD_TYPES[extension], extension, width, height } : null;
  if (data.length >= 24 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    && data.toString('latin1', 12, 16) === 'IHDR') {
    return found('png', data.readUInt32BE(16), data.readUInt32BE(20));
  }
  if (data.length >= 10 && (data.toString('latin1', 0, 6) === 'GIF87a' || data.toString('latin1', 0, 6) === 'GIF89a')) {
    return found('gif', data.readUInt16LE(6), data.readUInt16LE(8));
  }
  if (data.length >= 30 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') {
    const chunk = data.toString('latin1', 12, 16);
    if (chunk === 'VP8 ' && data[23] === 0x9d && data[24] === 0x01 && data[25] === 0x2a) {
      return found('webp', data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff);
    }
    if (chunk === 'VP8L' && data[20] === 0x2f) {
      const bits = data.readUInt32LE(21);
      return found('webp', (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (chunk === 'VP8X') return found('webp', data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1);
    return null;
  }
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    let offset = 2;
    while (offset + 4 <= data.length) {
      if (data[offset] !== 0xff) return null;
      const marker = data[offset + 1];
      if (marker === 0xff) { offset += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) return null;
      const length = data.readUInt16BE(offset + 2);
      if (length < 2) return null;
      const startOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (startOfFrame) {
        if (offset + 9 > data.length) return null;
        return found('jpg', data.readUInt16BE(offset + 7), data.readUInt16BE(offset + 5));
      }
      offset += 2 + length;
    }
    return null;
  }
  return null;
}

/** Who looks at an upload: the Admin, a member, or a visitor. */
export interface UploadViewer { admin: boolean; member: AdminMember | null }

const logViewer = (viewer: UploadViewer): LogViewer | null =>
  viewer.admin ? { kind: 'admin' } : viewer.member ? { kind: 'member', id: viewer.member.id, role: viewer.member.role } : null;

/**
 * Whether a viewer may see an upload (SEC-9 and its deviation): everyone once a published log shows it; otherwise the
 * Admin, the member who uploaded it, and whoever may see a log that shows it or the open revision that carries it
 * (its author and Archivists, never another member's draft).
 */
export function uploadVisibility(context: AppContext, upload: UploadRecord, viewer: UploadViewer): 'public' | 'private' | null {
  const uses = repo.uploadUses(context.db, upload.id);
  if (uses.logs.some((log) => log.status === 'published')) return 'public';
  const as = logViewer(viewer);
  if (!as) return null;
  if (as.kind === 'admin') return 'private';
  if (upload.ownerId === as.id) return 'private';
  if (uses.logs.some((log) => canSeeLog(as, { status: log.status as never, authorId: log.authorId }))) return 'private';
  if (uses.revisions.some((revision) => isReviewer(as) || revision.authorId === as.id)) return 'private';
  return null;
}

/** The checks of SEC-9 on one uploaded file: its bytes decide the type, and its declared type and name must agree. */
export function checkImage(file: UploadedFile): DetectedImage {
  const data = file.data ?? Buffer.alloc(0);
  const detected = detectImage(data);
  const unsupported = () => new HttpError(400, 'unsupported_image', 'Upload a PNG, JPEG, WebP or GIF image.');
  if (!detected) throw unsupported();
  if (file.mimeType && file.mimeType !== 'application/octet-stream' && file.mimeType !== detected.mimeType) throw unsupported();
  const extension = path.extname(file.fileName ?? '').slice(1).toLowerCase();
  if (extension && !FILE_EXTENSIONS[detected.extension].includes(extension)) throw unsupported();
  return detected;
}

/** Stores an image for a member (inside the route's data write): the file first, then its row. */
export function storeUpload(context: AppContext, member: AdminMember, file: UploadedFile): UploadRecord {
  const detected = checkImage(file);
  const data = file.data!;
  const id = randomUUID();
  const name = `${id}.${detected.extension}`;
  mkdirSync(context.config.uploadsDir, { recursive: true });
  const target = path.join(context.config.uploadsDir, name);
  const temporary = path.join(context.config.uploadsDir, `.${name}.tmp`);
  writeFileSync(temporary, data);
  renameSync(temporary, target);
  try {
    return repo.insertUpload(context.db, {
      id, ownerId: member.id, mimeType: detected.mimeType, extension: detected.extension, size: data.length,
      sha256: createHash('sha256').update(data).digest('hex'), width: detected.width, height: detected.height,
    });
  } catch (error) {
    rmSync(target, { force: true });
    throw error;
  }
}

export const toApiUpload = (upload: UploadRecord) => ({
  id: upload.id, url: uploadPath(upload.id, upload.extension), mimeType: upload.mimeType, size: upload.size,
  width: upload.width, height: upload.height,
});

/** Unused uploads are kept for a day, so a draft being written can still pick up what it just uploaded. */
export const UPLOAD_GRACE_MS = 24 * 60 * 60 * 1000;
export const UPLOAD_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** The clean-up changes the main database and `uploads/`, so it is a data write (BAK-8). */
export const UPLOAD_CLEANUP_JOB = { name: 'uploadCleanup', writesData: true } as const;

/**
 * Deletes the uploads no log image and no open revision uses, once they are a day old: their rows in one transaction,
 * then their files (BAK-8: files after the commit). Files with no row (a write that failed half-way) go too, after the
 * same day. Returns how many uploads and stray files were removed.
 */
export function cleanUpUploads(context: AppContext, now = Date.now()): { uploads: number; strayFiles: number } {
  const before = new Date(now - UPLOAD_GRACE_MS).toISOString();
  const unused = repo.unusedUploads(context.db, before);
  context.db.transaction(() => repo.deleteUploads(context.db, unused.map((upload) => upload.id)))();
  const dir = context.config.uploadsDir;
  for (const upload of unused) rmSync(path.join(dir, `${upload.id}.${upload.extension}`), { force: true });
  let strayFiles = 0;
  if (existsSync(dir)) {
    const known = new Set(repo.listUploads(context.db).map((upload) => `${upload.id}.${upload.extension}`));
    for (const name of readdirSync(dir)) {
      if (known.has(name) || !(STORED_UPLOAD_NAME.test(name) || /^\..+\.tmp$/.test(name))) continue;
      const file = path.join(dir, name);
      if (statSync(file).mtimeMs >= now - UPLOAD_GRACE_MS) continue;
      rmSync(file, { force: true });
      strayFiles += 1;
    }
  }
  return { uploads: unused.length, strayFiles };
}

/** Runs the clean-up when the app is ready and then daily, inside the operation lock's activity (BAK-8). */
export function scheduleUploadCleanup(app: FastifyInstance, context: AppContext): void {
  let timer: NodeJS.Timeout | null = null;
  const run = () => void context.operation.runJob(UPLOAD_CLEANUP_JOB, () => {
    const removed = cleanUpUploads(context);
    if (removed.uploads + removed.strayFiles > 0) {
      app.log.info({ source: 'uploads', details: removed }, `Removed ${removed.uploads} unused uploads and ${removed.strayFiles} stray files.`);
    }
  }).catch((error: unknown) => app.log.error({ source: 'uploads', err: error }, 'The clean-up of unused uploads failed.'));
  app.addHook('onReady', async () => {
    run();
    timer = setInterval(run, UPLOAD_CLEANUP_INTERVAL_MS);
    timer.unref();
  });
  app.addHook('onClose', async () => {
    if (timer) clearInterval(timer);
  });
}

declare module 'fastify' {
  interface FastifyRequest {
    /** On `GET /uploads/{name}`: who is looking, from either session cookie (the authentication hook sets it). */
    uploadViewer?: UploadViewer;
  }
}

export function registerUploadRoutes(app: FastifyInstance, context: AppContext): void {
  app.post('/api/member/uploads', {
    config: {
      writesData: true,
      multipartBody: UploadFormSchema,
      rateLimit: { max: context.config.rateLimits.memberUploads.max, timeWindow: context.config.rateLimits.memberUploads.windowMinutes * 60_000 },
    },
    schema: {
      operationId: 'uploadImage', tags: ['writing'],
      summary: 'Uploads an image (PNG, JPEG, WebP or GIF) for the caller\'s logs; a log shows it through its `url`.',
      security: SECURITY.memberWrite,
      response: { 201: UploadSchema, ...errorResponses },
    },
  }, async (request, reply) => {
    if (!context.config.publicUrl) {
      throw new HttpError(409, 'uploads_disabled', 'Image uploads are off: site.publicUrl is not set in config.yaml.');
    }
    const maxBytes = setting(context, 'uploads.maxImageBytes') as number;
    const form = await readMultipart(request, { fileFields: ['file'], maxFileBytes: maxBytes });
    try {
      const file = form.files.get('file');
      if (!file?.data || file.data.length === 0) throw new HttpError(400, 'unsupported_image', 'Upload a PNG, JPEG, WebP or GIF image.');
      const upload = storeUpload(context, request.member!, file);
      setAudit(request, { targetType: 'upload', targetId: upload.id, details: { mimeType: upload.mimeType, size: upload.size } });
      return reply.status(201).send(toApiUpload(upload));
    } finally {
      form.cleanup();
    }
  });

  // Not an API route: images are linked from pages and the published CSV. Unknown and hidden uploads are both 404.
  app.get('/uploads/:name', {
    schema: { hide: true },
  }, async (request: FastifyRequest<{ Params: { name: string } }>, reply: FastifyReply) => {
    if (context.operation.maintenance) throw maintenanceError();
    const notFound = () => new HttpError(404, 'not_found', 'This image does not exist.');
    const match = STORED_UPLOAD_NAME.exec(request.params.name);
    if (!match) throw notFound();
    const upload = repo.getUpload(context.db, match[1]);
    if (!upload || upload.extension !== match[2]) throw notFound();
    const visibility = uploadVisibility(context, upload, request.uploadViewer ?? { admin: false, member: null });
    if (!visibility) throw notFound();
    let data: Buffer;
    try {
      data = readFileSync(path.join(context.config.uploadsDir, request.params.name));
    } catch {
      throw notFound();
    }
    return reply
      .header('Content-Type', upload.mimeType)
      .header('Content-Disposition', `inline; filename="${request.params.name}"`)
      .header('X-Content-Type-Options', 'nosniff')
      // A published image may be cached briefly; one that is not public never is (it can be unpublished any time).
      .header('Cache-Control', visibility === 'public' ? 'public, max-age=300' : 'private, no-store')
      .send(data);
  });
}
