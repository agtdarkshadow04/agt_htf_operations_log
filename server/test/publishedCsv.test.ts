import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { asOperationOwner } from '../dataWrite';
import { insertLog } from '../repository';
import { PROCESSED_LOGS_BANNER, PROCESSED_LOGS_HEADER } from '../../src/lib/processedLogsCsv';
import { GOLDEN_CSV, createTestServer, goldenLogs, seedLog } from './helpers';
import type { TestServer } from './helpers';

// The published CSV (#8, docs/PLAN.md §5): the sheet's ProcessedLogs CSV, byte for byte.

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });
async function server() {
  const created = await createTestServer();
  servers.push(created);
  return created;
}

const csv = (test: TestServer) => test.app.inject({ method: 'GET', url: '/api/published-logs.csv' });

describe('GET /api/published-logs.csv', () => {
  it('returns the banner and the header only while nothing is published', async () => {
    const test = await server();
    seedLog(test, { status: 'submitted', publishedAt: null });
    const response = await csv(test);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'text/csv; charset=utf-8');
    assert.equal(response.body, `${PROCESSED_LOGS_BANNER}${','.repeat(29)}\r\n${PROCESSED_LOGS_HEADER.join(',')}`);
  });

  it('reproduces the sheet\'s published CSV byte for byte from the same logs', async () => {
    const test = await server();
    // Stored newest first, to show that the order comes from sort_key alone; unpublished logs stay out.
    asOperationOwner(() => {
      for (const log of goldenLogs().reverse()) insertLog(test.context.db, log);
    });
    for (const status of ['draft', 'submitted', 'changes_requested', 'rejected', 'unpublished'] as const) {
      seedLog(test, { status, title: `Hidden ${status} log`, publishedAt: null, sortKey: null });
    }
    const response = await csv(test);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'text/csv; charset=utf-8');
    assert.equal(response.rawPayload.length, GOLDEN_CSV.length);
    assert.ok(response.rawPayload.equals(GOLDEN_CSV), 'identical bytes');
  });

  it('puts logs without a sort key after the numbered ones, by publication', async () => {
    const test = await server();
    seedLog(test, { title: 'Published later', sortKey: null, publishedAt: '2026-07-02T00:00:00.000Z' });
    seedLog(test, { title: 'Published first', sortKey: null, publishedAt: '2026-07-01T00:00:00.000Z' });
    seedLog(test, { title: 'Numbered', sortKey: 5 });
    const titles = (await csv(test)).body.split('\r\n').slice(2).map((row) => /Numbered|Published first|Published later/.exec(row)?.[0]);
    assert.deepEqual(titles, ['Numbered', 'Published first', 'Published later']);
  });

  it('is public, never cached, and writes nothing (SEC-3, BAK-8)', async () => {
    const test = await server();
    seedLog(test);
    const before = test.context.db.prepare('SELECT total_changes() AS n').get() as { n: number };
    const response = await csv(test);
    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers['cache-control']), /no-store/);
    assert.equal(response.headers['access-control-allow-origin'], undefined, 'no CORS (SEC-6)');
    assert.equal((test.context.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n, before.n);
  });
});
