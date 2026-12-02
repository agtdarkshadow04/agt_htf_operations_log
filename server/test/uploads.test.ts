import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { openSafeZip } from '../zip';
import { asOperationOwner } from '../dataWrite';
import { cleanUpUploads, detectImage } from '../uploads';
import { CSRF, PNG, createMember, createTestServer, makeZip, memberCookie, multipart, setupAdmin } from './helpers';
import type { TestServer } from './helpers';

// Image uploads (#10, SEC-9, DATA-9): detection, the upload route, images on logs, who sees them, the CSV's links,
// the clean-up and backups.

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });

const PUBLIC_URL = 'https://logs.example.org';

const GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([2, 0, 3, 0, 0x80, 0, 0]), Buffer.alloc(16)]);
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x05, 0x00, 0x07, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
]);
const riff = (chunk: string, payload: number[]) => {
  const body = Buffer.concat([Buffer.from(chunk, 'latin1'), Buffer.from([payload.length, 0, 0, 0]), Buffer.from(payload)]);
  const head = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WEBP', 'latin1')]);
  head.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([head, body, Buffer.alloc(8)]);
};
// VP8X: canvas 640 × 480 (stored minus one, 24-bit little endian).
const WEBP = riff('VP8X', [0, 0, 0, 0, 0x7f, 0x02, 0x00, 0xdf, 0x01, 0x00]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>');

const complete = (overrides: Record<string, unknown> = {}) => ({
  title: 'HTF Alba Research Academy', body: 'The academy opened its doors.', startDate: '2026-06-20', significance: 'Low',
  eventType: 'Base', galaxy: 'Hyades', reportingTraveller: 'Tess Traveller', images: [], ...overrides,
});

async function world(config = `site:\n  publicUrl: ${PUBLIC_URL}/\n`) {
  const test = await createTestServer({ config });
  servers.push(test);
  const admin = await setupAdmin(test);
  await createMember(test, { username: 'tess', displayName: 'Tess Traveller' });
  await createMember(test, { username: 'ola', displayName: 'Ola Other' });
  await createMember(test, { username: 'arch', displayName: 'IGravemind', role: 'Archivist' });
  const cookies = { tess: await memberCookie(test, 'tess'), ola: await memberCookie(test, 'ola'), arch: await memberCookie(test, 'arch'), admin, visitor: '' };
  type Who = keyof typeof cookies;
  const call = (who: Who, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
    test.app.inject({ method, url, headers: { ...CSRF, ...(cookies[who] ? { cookie: cookies[who] } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) });
  const upload = (who: Who, data: Buffer, fileName = 'picture.png', contentType = 'image/png') => {
    const body = multipart({}, [{ name: 'file', fileName, contentType, data }]);
    return test.app.inject({ method: 'POST', url: '/api/member/uploads', payload: body.payload, headers: { ...CSRF, ...body.headers, ...(cookies[who] ? { cookie: cookies[who] } : {}) } });
  };
  const uploaded = async (who: Who = 'tess', data = PNG) => {
    const response = await upload(who, data);
    assert.equal(response.statusCode, 201, response.body);
    return response.json() as { id: string; url: string; mimeType: string; size: number; width: number; height: number };
  };
  const view = (who: Who, url: string) => test.app.inject({ method: 'GET', url, headers: cookies[who] ? { cookie: cookies[who] } : {} });
  const create = async (who: Who, payload: Record<string, unknown>) => {
    const response = await call(who, 'POST', '/api/member/logs', payload);
    assert.equal(response.statusCode, 201, response.body);
    return response.json().log as { id: string; version: number; status: string };
  };
  const act = async (who: Who, log: { id: string; version: number }, action: string) => {
    const response = await call(who, 'POST', `/api/member/logs/${log.id}/${action}`, { version: log.version });
    assert.ok(response.statusCode < 300, response.body);
    return response.json().log as { id: string; version: number; status: string };
  };
  return { test, call, upload, uploaded, view, create, act };
}

describe('image uploads (#10)', () => {
  it('detects PNG, JPEG, WebP and GIF by their bytes, with their dimensions, and nothing else', () => {
    assert.deepEqual(detectImage(PNG), { mimeType: 'image/png', extension: 'png', width: 1, height: 1 });
    assert.deepEqual(detectImage(JPEG), { mimeType: 'image/jpeg', extension: 'jpg', width: 7, height: 5 });
    assert.deepEqual(detectImage(WEBP), { mimeType: 'image/webp', extension: 'webp', width: 640, height: 480 });
    assert.deepEqual(detectImage(GIF), { mimeType: 'image/gif', extension: 'gif', width: 2, height: 3 });
    const lossless = riff('VP8L', [0x2f, 0x09, 0xc0, 0x01, 0x00]);
    assert.deepEqual(detectImage(lossless), { mimeType: 'image/webp', extension: 'webp', width: 10, height: 8 });
    for (const other of [SVG, Buffer.from('%PDF-1.7'), Buffer.from('<html></html>'), Buffer.alloc(0), PNG.subarray(0, 12), JPEG.subarray(0, 12)]) {
      assert.equal(detectImage(other), null);
    }
  });

  it('stores an image for a member: a server-made name, the detected type, its size and SHA-256 (SEC-9, DATA-9)', async () => {
    const { test, upload, uploaded } = await world();
    const image = await uploaded('tess', PNG);
    assert.match(image.url, /^\/uploads\/[0-9a-f-]{36}\.png$/);
    assert.deepEqual({ mimeType: image.mimeType, size: image.size, width: image.width, height: image.height }, { mimeType: 'image/png', size: PNG.length, width: 1, height: 1 });
    assert.deepEqual(readdirSync(test.context.config.uploadsDir), [`${image.id}.png`]);
    const row = test.context.db.prepare('SELECT owner_id, sha256 FROM uploads WHERE id = ?').get(image.id) as { owner_id: string; sha256: string };
    assert.equal(row.sha256, createHash('sha256').update(PNG).digest('hex'));

    // The bytes decide; the declared type and the name must agree with them. SVG and anything else are refused.
    for (const [data, name, type] of [
      [SVG, 'icon.svg', 'image/svg+xml'], [SVG, 'icon.png', 'image/png'], [PNG, 'picture.png', 'image/gif'],
      [PNG, 'picture.jpg', 'image/png'], [Buffer.from('hello'), 'notes.txt', 'text/plain'],
    ] as const) {
      const response = await upload('tess', data, name, type);
      assert.equal(response.statusCode, 400, `${name} as ${type}`);
      assert.equal(response.json().error, 'unsupported_image');
    }
    assert.equal((await upload('tess', JPEG, 'photo.jpeg', 'image/jpeg')).statusCode, 201);
    assert.equal((await upload('tess', WEBP, 'shot.webp', 'image/webp')).statusCode, 201);
    assert.equal((await upload('tess', GIF, 'anim.gif', 'image/gif')).statusCode, 201);
    assert.equal(readdirSync(test.context.config.uploadsDir).length, 4, 'refused files leave nothing behind');

    // Members only, with the CSRF header.
    assert.equal((await upload('visitor', PNG)).statusCode, 401);
    assert.equal((await upload('admin', PNG)).statusCode, 401, 'the Admin cookie is no member session');
    const body = multipart({}, [{ name: 'file', fileName: 'p.png', contentType: 'image/png', data: PNG }]);
    const tess = (await memberCookie(test, 'tess'));
    const noCsrf = await test.app.inject({ method: 'POST', url: '/api/member/uploads', payload: body.payload, headers: { ...body.headers, cookie: tess } });
    assert.equal(noCsrf.statusCode, 403);
  });

  it('enforces uploads.maxImageBytes while streaming, and needs site.publicUrl', async () => {
    const small = await world(`site:\n  publicUrl: ${PUBLIC_URL}\nuploads:\n  maxImageBytes: 1024\n`);
    const big = Buffer.concat([PNG, Buffer.alloc(2048)]);
    const response = await small.upload('tess', big);
    assert.equal(response.statusCode, 413);
    assert.equal(response.json().error, 'file_too_large');
    assert.equal(existsSync(small.test.context.config.uploadsDir) ? readdirSync(small.test.context.config.uploadsDir).length : 0, 0);
    const settings = await small.test.app.inject({ method: 'GET', url: '/api/settings/public' });
    assert.deepEqual(settings.json().uploads, { enabled: true, maxImageBytes: 1024 });

    const off = await world('');
    const refused = await off.upload('tess', PNG);
    assert.equal(refused.statusCode, 409);
    assert.equal(refused.json().error, 'uploads_disabled');
    assert.equal((await off.test.app.inject({ method: 'GET', url: '/api/settings/public' })).json().uploads.enabled, false);
  });

  it('lets an author use only their own uploads, and an Archivist keep the ones a log already shows', async () => {
    const { call, uploaded, create, act } = await world();
    const mine = await uploaded('tess');
    const theirs = await uploaded('ola');
    const image = (url: string) => ({ images: [{ url, caption: 'The academy', credit: 'Tess' }] });

    const refusals = [theirs.url, mine.url.replace('.png', '.gif'), '/uploads/0b6c2f1e-7d4a-4c1e-9a52-3f0e8d2b6a71.png'];
    for (const url of refusals) {
      const response = await call('tess', 'POST', '/api/member/logs', complete(image(url)));
      assert.equal(response.statusCode, 400, url);
      assert.deepEqual(response.json().fields.map((field: { field: string; code: string }) => [field.field, field.code]), [['images.0.url', 'invalid_upload']]);
    }
    const bad = await call('tess', 'POST', '/api/member/logs', complete(image('/uploads/not-an-upload.png')));
    assert.equal(bad.json().fields[0].code, 'invalid_url');

    const log = await create('tess', complete(image(mine.url)));
    const submitted = await act('tess', log, 'submit');
    // The Archivist edits the caption and keeps the author's upload; another member's upload stays refused.
    const kept = await call('arch', 'PUT', `/api/member/logs/${log.id}`, { version: submitted.version, ...complete({ images: [{ url: mine.url, caption: 'Edited', credit: 'Tess' }] }) });
    assert.equal(kept.statusCode, 200, kept.body);
    const swapped = await call('arch', 'PUT', `/api/member/logs/${log.id}`, { version: kept.json().log.version, ...complete(image(theirs.url)) });
    assert.equal(swapped.statusCode, 400);
    const read = await call('tess', 'GET', `/api/member/logs/${log.id}`);
    assert.deepEqual(read.json().images, [{ url: mine.url, caption: 'Edited', credit: 'Tess' }]);
  });

  it('shows an image only to who may see it until a published log shows it (the SEC-9 deviation)', async () => {
    const { uploaded, view, create, act, call } = await world();
    const image = await uploaded('tess');
    const sees = async (expected: Record<string, number>) => {
      for (const [who, status] of Object.entries(expected)) {
        assert.equal((await view(who as never, image.url)).statusCode, status, `${who} on ${image.url}`);
      }
    };
    // Not on a log yet: its uploader and the Admin.
    await sees({ tess: 200, ola: 404, arch: 404, admin: 200, visitor: 404 });
    // On a draft: still only its author (Archivists never see drafts) and the Admin.
    const log = await create('tess', complete({ images: [{ url: image.url, caption: '', credit: '' }] }));
    await sees({ tess: 200, ola: 404, arch: 404, admin: 200, visitor: 404 });
    // Submitted: Archivists too.
    const submitted = await act('tess', log, 'submit');
    await sees({ tess: 200, ola: 404, arch: 200, admin: 200, visitor: 404 });
    // Published: everyone, inline, with the detected type and nosniff.
    const published = await act('arch', submitted, 'publish');
    await sees({ ola: 200, visitor: 200 });
    const response = await view('visitor', image.url);
    assert.equal(response.headers['content-type'], 'image/png');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.match(String(response.headers['content-disposition']), /^inline; filename="[0-9a-f-]{36}\.png"$/);
    assert.equal(response.headers['cache-control'], 'public, max-age=300');
    assert.deepEqual(response.rawPayload, PNG);
    // Unpublished: private again, and never cached.
    const unpublished = await call('arch', 'POST', `/api/member/logs/${log.id}/unpublish`, { version: published.version, note: '' });
    assert.equal(unpublished.statusCode, 200, unpublished.body);
    await sees({ tess: 200, ola: 404, arch: 200, visitor: 404 });
    assert.equal((await view('tess', image.url)).headers['cache-control'], 'private, no-store');
    // Unknown names, a wrong extension and other paths are 404s.
    for (const url of [image.url.replace('.png', '.gif'), '/uploads/0b6c2f1e-7d4a-4c1e-9a52-3f0e8d2b6a71.png', '/uploads/..%2Fagt-htf-operations-log.sqlite']) {
      assert.equal((await view('admin', url)).statusCode, 404, url);
    }
  });

  it('shows an image of an open revision to its author and Archivists, and puts it live when the revision is accepted', async () => {
    const { uploaded, view, create, act, call } = await world();
    const log = await act('arch', await act('tess', await create('tess', complete()), 'submit'), 'publish');
    const image = await uploaded('tess');
    const revised = await call('tess', 'PUT', `/api/member/logs/${log.id}/revision`, {
      version: log.version, ...complete({ images: [{ url: image.url, caption: 'New', credit: '' }] }),
    });
    assert.equal(revised.statusCode, 200, revised.body);
    for (const [who, status] of [['tess', 200], ['arch', 200], ['ola', 404], ['visitor', 404]] as const) {
      assert.equal((await view(who, image.url)).statusCode, status, who);
    }
    const accepted = await call('arch', 'POST', `/api/member/logs/${log.id}/revision/accept`, { revisionVersion: revised.json().log.revision.version });
    assert.equal(accepted.statusCode, 200, accepted.body);
    assert.equal((await view('visitor', image.url)).statusCode, 200);
    const feed = await call('visitor', 'GET', `/api/logs/${log.id}`);
    assert.deepEqual(feed.json().images, [{ url: image.url, caption: 'New', credit: '' }]);
  });

  it('links uploaded images absolutely in the published CSV, on site.publicUrl', async () => {
    const { uploaded, create, act, call } = await world();
    const image = await uploaded('tess');
    await act('arch', await act('tess', await create('tess', complete({
      images: [{ url: 'https://example.com/a.png', caption: 'Web', credit: '' }, { url: image.url, caption: 'Uploaded', credit: 'Tess' }],
    })), 'submit'), 'publish');
    const csv = (await call('visitor', 'GET', '/api/published-logs.csv')).body;
    const row = csv.split('\r\n')[2];
    assert.ok(row.includes(`,https://example.com/a.png,${PUBLIC_URL}${image.url},`), row);
    assert.ok(!row.includes(`,${image.url},`));
  });

  it('removes unused uploads after a day, and their files, but never one a log or an open revision uses (BAK-8)', async () => {
    const { test, uploaded, create } = await world();
    const used = await uploaded('tess');
    const unused = await uploaded('tess');
    await create('tess', complete({ images: [{ url: used.url, caption: '', credit: '' }] }));
    const dir = test.context.config.uploadsDir;
    const stray = path.join(dir, '0b6c2f1e-7d4a-4c1e-9a52-3f0e8d2b6a71.png');
    writeFileSync(stray, PNG);

    // Within the day nothing goes.
    assert.deepEqual(asOperationOwner(() => cleanUpUploads(test.context)), { uploads: 0, strayFiles: 0 });
    // A cleanup outside a data write is refused (BAK-8).
    assert.throws(() => cleanUpUploads(test.context, Date.now() + 2 * 86_400_000), /outside withDataWrite/);

    const old = new Date(Date.now() - 3 * 86_400_000);
    utimesSync(stray, old, old);
    const result = await test.context.operation.runJob({ name: 'uploadCleanup', writesData: true }, () => cleanUpUploads(test.context, Date.now() + 2 * 86_400_000));
    assert.deepEqual(result, { uploads: 1, strayFiles: 1 });
    assert.deepEqual(readdirSync(dir), [`${used.id}.png`]);
    assert.equal((test.context.db.prepare('SELECT count(*) AS n FROM uploads').get() as { n: number }).n, 1);
    assert.ok(unused.id);
  });

  it('backs up and restores uploads with the database, and refuses a backup missing one it uses (BAK-2, BAK-4)', async () => {
    const { test, uploaded, create } = await world();
    const image = await uploaded('tess');
    await create('tess', complete({ images: [{ url: image.url, caption: '', credit: '' }] }));
    const admin = { cookie: await (async () => {
      const response = await test.app.inject({ method: 'POST', url: '/api/admin/login', headers: CSRF, payload: { username: 'admin', password: 'correct horse battery staple' } });
      return String(response.headers['set-cookie']).split(';')[0];
    })(), ...CSRF };
    const backup = await test.app.inject({ method: 'GET', url: '/api/admin/backup', headers: admin });
    assert.equal(backup.statusCode, 200);
    const scratch = mkdtempSync(path.join(tmpdir(), 'htf-upload-backup-'));
    const zipFile = path.join(scratch, 'backup.zip');
    writeFileSync(zipFile, backup.rawPayload);
    const zip = await openSafeZip(zipFile, { maxEntries: 100, maxUncompressedBytes: 1e9 });
    const files = new Map<string, Buffer>();
    for (const entry of zip.entries) if (!entry.isDirectory) files.set(entry.name, await zip.read(entry));
    zip.close();
    assert.deepEqual(files.get(`uploads/${image.id}.png`), PNG);

    const restore = async (entries: Map<string, Buffer>, action: 'preview' | 'restore') => {
      const list = [...entries].filter(([name]) => name !== 'manifest.json');
      const manifest = JSON.parse(entries.get('manifest.json')!.toString());
      manifest.files = list.map(([name, data]) => ({ path: name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') }));
      const data = await makeZip(scratch, `${Math.random()}.zip`, [{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) }, ...list.map(([name, body]) => ({ name, data: body }))]);
      const body = multipart({ action }, [{ name: 'backup', fileName: 'backup.zip', contentType: 'application/zip', data }]);
      return test.app.inject({ method: 'POST', url: '/api/admin/restore', payload: body.payload, headers: { ...admin, ...body.headers } });
    };

    // A missing or altered upload refuses the backup.
    const missing = new Map(files);
    missing.delete(`uploads/${image.id}.png`);
    const refused = await restore(missing, 'preview');
    assert.equal(refused.statusCode, 422, refused.body);
    assert.match(refused.json().message, /missing from the backup/);
    const altered = new Map(files);
    altered.set(`uploads/${image.id}.png`, GIF);
    assert.match((await restore(altered, 'preview')).json().message, /does not match its record/);

    // The real thing: the upload comes back with the data, and files no row names are dropped.
    const extra = new Map(files);
    extra.set('uploads/0b6c2f1e-7d4a-4c1e-9a52-3f0e8d2b6a71.png', PNG);
    const restored = await restore(extra, 'restore');
    assert.equal(restored.statusCode, 200, restored.body);
    assert.deepEqual(restored.json().droppedFiles, ['uploads/0b6c2f1e-7d4a-4c1e-9a52-3f0e8d2b6a71.png']);
    assert.deepEqual(readdirSync(test.context.config.uploadsDir), [`${image.id}.png`]);
  });
});
