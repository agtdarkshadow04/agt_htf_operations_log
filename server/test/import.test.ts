import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { after, describe, it } from 'node:test';
import { CSRF, GOLDEN_CSV, createTestServer, multipart, setupAdmin } from './helpers';
import type { TestServer } from './helpers';

// The sheet import (#11): the SEC-9 deviation's limits, the preview, the import, idempotency, and the round trip from
// the sheet to the published CSV, byte for byte.

const PROCESSING = readFileSync('tests/fixtures/sheet/ProcessingLogs.csv');

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });
async function server(config?: string) {
  const created = await createTestServer({ config });
  servers.push(created);
  return created;
}

function upload(test: TestServer, cookie: string | null, data: Buffer, options: { action?: string; contentType?: string; fileName?: string } = {}) {
  const form = multipart(options.action ? { action: options.action } : {}, [
    { name: 'file', fileName: options.fileName ?? 'HTF Operations Log - ProcessingLogs.csv', contentType: options.contentType ?? 'text/csv', data },
  ]);
  return test.app.inject({
    method: 'POST', url: '/api/admin/import', payload: form.payload,
    headers: { ...form.headers, ...CSRF, ...(cookie ? { cookie } : {}) },
  });
}

const count = (test: TestServer, where = '1 = 1') =>
  (test.context.db.prepare(`SELECT count(*) AS n FROM logs WHERE ${where}`).get() as { n: number }).n;
const auditEntries = (test: TestServer) => test.context.logs.listAudit({}, 200).items.filter((entry) => entry.action === 'importSheet');

describe('POST /api/admin/import', () => {
  it('previews without writing anything', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    const response = await upload(test, cookie, PROCESSING);
    assert.equal(response.statusCode, 200, response.body);
    const report = response.json();
    assert.equal(report.action, 'preview');
    assert.equal(report.imported, false);
    assert.equal(report.rows, 17);
    assert.deepEqual(report.counts, { published: 16, rejected: 1, submitted: 0 });
    assert.equal(report.alreadyImported, 0);
    assert.deepEqual(report.problems, []);
    assert.equal(report.logs.length, 17);
    assert.deepEqual(report.logs[1], {
      row: 4, status: 'rejected', outcome: 'new', startDate: '2026-06-05', title: 'Test Record', reportingTraveller: 'AGTDarkShadow04',
    });
    assert.equal(count(test), 0);
  });

  it('imports the ProcessingLogs tab, and the published CSV is then the sheet\'s, byte for byte', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    const response = await upload(test, cookie, PROCESSING, { action: 'import' });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().imported, true);
    assert.equal(count(test, "status = 'published'"), 16);
    const rejected = test.context.db.prepare(`SELECT title, published_at, log_events.action, log_events.note FROM logs
      JOIN log_events ON log_events.log_id = logs.id WHERE status = 'rejected'`).get();
    assert.deepEqual(rejected, { title: 'Test Record', published_at: null, action: 'imported', note: 'Test record with every field filled' });
    const csv = await test.app.inject({ method: 'GET', url: '/api/published-logs.csv' });
    assert.ok(csv.rawPayload.equals(GOLDEN_CSV), 'identical bytes');
    // Public reads never show the private note.
    const feed = await test.app.inject({ method: 'GET', url: '/api/logs?limit=200' });
    assert.equal(feed.json().items.length, 16);
    assert.equal(feed.body.includes('Test record with every field filled'), false);
  });

  it('imports the published ProcessedLogs CSV too, giving the same CSV back', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    assert.equal((await upload(test, cookie, GOLDEN_CSV, { action: 'import' })).statusCode, 200);
    const csv = await test.app.inject({ method: 'GET', url: '/api/published-logs.csv' });
    assert.ok(csv.rawPayload.equals(GOLDEN_CSV));
  });

  it('adds nothing on a second import, and puts new rows after the logs already stored', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    await upload(test, cookie, PROCESSING, { action: 'import' });
    const again = await upload(test, cookie, PROCESSING, { action: 'import' });
    assert.equal(again.statusCode, 200);
    assert.deepEqual(again.json().counts, { published: 0, rejected: 0, submitted: 0 });
    assert.equal(again.json().alreadyImported, 17);
    assert.ok(again.json().logs.every((log: { outcome: string }) => log.outcome === 'already_imported'));
    assert.equal(count(test), 17);

    // The sheet gained a row: only that one is added, after the others in the CSV order.
    const text = PROCESSING.toString('utf8').replace('\n,,,', '\n,,07/01/2026,Low,,,,A newer log.,,,A newer log entry here,Hyades,Lore,AGTDarkShadow04,,,,,,,,,,,,,,,,\n,,,');
    const added = await upload(test, cookie, Buffer.from(text), { action: 'import' });
    assert.equal(added.statusCode, 200, added.body);
    assert.deepEqual(added.json().counts, { published: 0, rejected: 0, submitted: 1 });
    const last = test.context.db.prepare('SELECT title, status, sort_key FROM logs ORDER BY sort_key DESC LIMIT 1').get();
    assert.deepEqual(last, { title: 'A newer log entry here', status: 'submitted', sort_key: 18 });
  });

  it('refuses to import a file with problems, writing nothing', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    const broken = Buffer.from(PROCESSING.toString('utf8').replace('06/01/2026', '13/01/2026'));
    const preview = await upload(test, cookie, broken);
    assert.equal(preview.statusCode, 200);
    assert.deepEqual(preview.json().problems, [{ row: 3, column: 'Start Date', code: 'invalid_date' }]);
    assert.equal(preview.json().counts.published, 15);
    const refused = await upload(test, cookie, broken, { action: 'import' });
    assert.equal(refused.statusCode, 400);
    assert.equal(refused.json().error, 'import_refused');
    assert.deepEqual(refused.json().params, { count: 1 });
    assert.equal(count(test), 0);
  });

  it('checks the upload as text: media type, NUL bytes, UTF-8, a byte order mark ignored (SEC-9 deviation)', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    for (const contentType of ['text/plain', 'application/vnd.ms-excel', 'text/csv; charset=utf-8']) {
      assert.equal((await upload(test, cookie, PROCESSING, { contentType })).statusCode, 200, contentType);
    }
    const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), PROCESSING]);
    assert.equal((await upload(test, cookie, withBom)).json().rows, 17);
    for (const [data, contentType] of [
      [PROCESSING, 'image/png'], [PROCESSING, 'application/octet-stream'], [PROCESSING, 'text/html'],
      [Buffer.from('Publish?,Start Date\u0000\n'), 'text/csv'], [Buffer.from([0x50, 0xff, 0xfe, 0x0a]), 'text/csv'],
    ] as const) {
      const response = await upload(test, cookie, data, { contentType });
      assert.equal(response.statusCode, 400, contentType);
      assert.equal(response.json().error, 'invalid_csv');
    }
    const malformed = await upload(test, cookie, Buffer.from('a,b\n"c,d\n'));
    assert.equal(malformed.json().error, 'csv_syntax');
    assert.deepEqual(malformed.json().params, { row: 2, column: 1 });
    assert.equal(count(test), 0);
  });

  it('refuses files over 1 MiB, missing files and unknown actions, and keeps nothing on disk', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    const large = await upload(test, cookie, Buffer.alloc(1024 * 1024 + 1, 'a'));
    assert.equal(large.statusCode, 413);
    assert.equal(large.json().error, 'file_too_large');
    const form = multipart({ action: 'preview' });
    const missing = await test.app.inject({ method: 'POST', url: '/api/admin/import', payload: form.payload, headers: { ...form.headers, ...CSRF, cookie } });
    assert.equal(missing.json().error, 'file_required');
    assert.equal((await upload(test, cookie, PROCESSING, { action: 'restore' })).json().error, 'invalid_request');
    const files = readdirSync(test.context.config.dataDir, { recursive: true }).map(String);
    assert.deepEqual(files.filter((name) => /\.(csv|bin)$/.test(name) || name.includes('.upload-')), []);
  });

  it('is the Admin\'s only: a session and the CSRF header are required', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    assert.equal((await upload(test, null, PROCESSING)).statusCode, 401);
    const form = multipart({}, [{ name: 'file', fileName: 'a.csv', contentType: 'text/csv', data: PROCESSING }]);
    const noCsrf = await test.app.inject({ method: 'POST', url: '/api/admin/import', payload: form.payload, headers: { ...form.headers, cookie } });
    assert.equal(noCsrf.statusCode, 403);
    assert.equal(count(test), 0);
  });

  it('is rate limited by rateLimits.adminUploads (SEC-7)', async () => {
    const test = await server('rateLimits:\n  adminUploads:\n    max: 2\n');
    const cookie = await setupAdmin(test);
    assert.equal((await upload(test, cookie, PROCESSING)).statusCode, 200);
    assert.equal((await upload(test, cookie, PROCESSING)).statusCode, 200);
    assert.equal((await upload(test, cookie, PROCESSING)).statusCode, 429);
  });

  it('audits counts, never the file\'s content (LOG-14)', async () => {
    const test = await server();
    const cookie = await setupAdmin(test);
    await upload(test, cookie, PROCESSING, { action: 'import' });
    const [entry] = auditEntries(test);
    assert.equal(entry.outcome, 'success');
    assert.equal(entry.targetType, 'import');
    const details = entry.details as Record<string, unknown>;
    assert.equal(details.action, 'import');
    assert.equal(details.rows, 17);
    assert.deepEqual(details.counts, { published: 16, rejected: 1, submitted: 0 });
    assert.equal(JSON.stringify(entry).includes('Test record'), false);
    assert.equal(JSON.stringify(entry).includes('HTF FSRF'), false);
  });
});
