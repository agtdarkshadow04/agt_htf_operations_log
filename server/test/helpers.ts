import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { parseConfigText, resolveConfig } from '../config';
import type { AppContext } from '../context';
import { OperationLock, asOperationOwner } from '../dataWrite';
import { openDatabase } from '../db';
import { LogStore } from '../logs';
import { insertLog } from '../repository';
import type { StoredLog } from '../repository';
import { writeZip } from '../zip';

export const SETUP_PASSWORD = 'temporary-setup-password';
export const ADMIN = { username: 'admin', password: 'correct horse battery staple' };
export const CSRF = { 'x-agt-request': '1' };

export interface TestServer {
  app: FastifyInstance;
  context: AppContext;
  dir: string;
  close(): Promise<void>;
}

export async function createTestServer(
  options: { config?: string; setupPassword?: string | null; staticDir?: string; version?: string } = {},
): Promise<TestServer> {
  const dir = mkdtempSync(path.join(tmpdir(), 'htf-test-'));
  const configText = options.config ?? '';
  const file = parseConfigText(configText);
  const config = resolveConfig(file, configText || null, path.join(dir, 'config.yaml'), dir);
  const context: AppContext = {
    config,
    db: openDatabase(config.databaseFile),
    logs: LogStore.open(config.logDatabaseFile),
    setupPassword: options.setupPassword === undefined ? SETUP_PASSWORD : options.setupPassword,
    version: options.version ?? 'test',
    operation: new OperationLock(),
  };
  const app = await buildApp(context, { staticDir: options.staticDir });
  return {
    app,
    context,
    dir,
    close: async () => {
      await app.close();
      context.db.close();
      context.logs.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function cookieFrom(response: { headers: Record<string, unknown> }): string {
  const header = response.headers['set-cookie'];
  const value = Array.isArray(header) ? header[0] : String(header ?? '');
  return value.split(';')[0];
}

export async function setupAdmin(server: TestServer): Promise<string> {
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/setup',
    headers: CSRF,
    payload: { setupPassword: SETUP_PASSWORD, ...ADMIN },
  });
  if (response.statusCode !== 201) throw new Error(`Setup failed: ${response.body}`);
  return cookieFrom(response);
}

export interface MultipartFile { name: string; fileName: string; contentType: string; data: Buffer }

export function multipart(fields: Record<string, string>, files: MultipartFile[] = []) {
  const boundary = `----agt${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  for (const file of files) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.fileName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    ));
    chunks.push(file.data, Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

export async function makeZip(dir: string, name: string, files: { name: string; data?: Buffer | string }[]): Promise<Buffer> {
  const zipPath = path.join(dir, name);
  await writeZip(zipPath, files);
  return readFileSync(zipPath);
}

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** A published log as the sheet has it (the HTF Alba Research Academy row of the golden CSV). */
export function sampleLog(overrides: Partial<StoredLog> = {}): StoredLog {
  return {
    title: 'HTF Alba Research Academy',
    body: 'HTF Exploration Division IGravemind establishes the HTF Alba Research Academy.',
    startDate: '2026-06-20',
    endDate: '2026-06-24',
    significance: 'Low',
    eventType: 'Base',
    galaxy: 'Hyades',
    region: 'Oimudumu',
    system: 'AGT Momusthandi HTF',
    planet: 'Isma O29',
    coordinates: '0245:007F:0BBA:040A',
    planetIndex: null,
    reportingTraveller: 'IGravemind',
    mentionedTravellers: 'IGravemind',
    mentionedCivilizations: 'Hyades Travellers Foundation',
    links: ['https://nomanssky.fandom.com/wiki/HTF_Alba_Research_Academy'],
    images: [{ url: 'https://static.wikia.nocookie.net/nomanssky_gamepedia/images/6/6c/20260624113756_1.jpg', caption: 'HTF Alba Research Academy', credit: 'IGravemind' }],
    status: 'published',
    sortKey: null,
    submittedAt: '2026-06-24T10:00:00.000Z',
    publishedAt: '2026-06-24T12:00:00.000Z',
    ...overrides,
  };
}

/** Stores a log directly, as the data's owner would (seeding outside a request, BAK-8). */
export function seedLog(server: TestServer, overrides: Partial<StoredLog> = {}): string {
  return asOperationOwner(() => insertLog(server.context.db, sampleLog(overrides)));
}
