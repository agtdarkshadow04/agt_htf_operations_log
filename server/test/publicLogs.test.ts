import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { insertLog } from '../repository';
import { decodeLogCursor, encodeLogCursor } from '../publicLogRoutes';
import { createTestServer, sampleLog, seedLog } from './helpers';
import type { TestServer } from './helpers';

// Operations logs: storage and the public reads (#7; API-3, API-8, BAK-8).

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });
async function server() {
  const created = await createTestServer();
  servers.push(created);
  return created;
}

const PUBLIC_FIELDS = [
  'body', 'coordinates', 'endDate', 'eventType', 'galaxy', 'id', 'images', 'links', 'mentionedCivilizations',
  'mentionedTravellers', 'planet', 'planetIndex', 'publishedAt', 'region', 'reportingTraveller', 'significance', 'startDate', 'system', 'title',
];

describe('storing logs', () => {
  it('writes only inside a data write (BAK-8)', async () => {
    const test = await server();
    assert.throws(() => insertLog(test.context.db, sampleLog()), /insertLog\(\) writes data outside withDataWrite\(\)/);
  });

  it('keeps link and image positions, and derives names and the search entry', async () => {
    const test = await server();
    const id = seedLog(test, {
      mentionedTravellers: 'IGravemind, AGTDarkShadow04', mentionedCivilizations: 'Hyades Travellers Foundation, Gravemind Expeditionary Force',
      links: ['', 'https://example.com/second'],
      images: [{ url: '', caption: 'Caption without an image', credit: '' }, { url: 'https://example.com/b.png', caption: 'B', credit: 'C' }],
    });
    const db = test.context.db;
    assert.deepEqual(db.prepare('SELECT position, url FROM log_links WHERE log_id = ? ORDER BY position').all(id),
      [{ position: 1, url: '' }, { position: 2, url: 'https://example.com/second' }]);
    assert.equal((db.prepare('SELECT count(*) AS n FROM log_images WHERE log_id = ?').get(id) as { n: number }).n, 2);
    assert.deepEqual(db.prepare('SELECT kind, normalized_name FROM log_names WHERE log_id = ? ORDER BY kind, normalized_name').all(id), [
      { kind: 'civilization', normalized_name: 'gravemind expeditionary force' },
      { kind: 'civilization', normalized_name: 'hyades travellers foundation' },
      { kind: 'mentioned_traveller', normalized_name: 'agtdarkshadow04' },
      { kind: 'mentioned_traveller', normalized_name: 'igravemind' },
      { kind: 'reporting_traveller', normalized_name: 'igravemind' },
    ]);
    assert.deepEqual(db.prepare("SELECT log_id FROM logs_fts WHERE logs_fts MATCH 'academy'").all(), [{ log_id: id }]);
    assert.deepEqual(db.prepare("SELECT log_id FROM logs_fts WHERE logs_fts MATCH 'oimudumu'").all(), [{ log_id: id }], 'places are searchable');
  });
});

describe('GET /api/logs/{id}', () => {
  it('returns a published log with public fields only (API-3)', async () => {
    const test = await server();
    const id = seedLog(test, { sortKey: 7, planetIndex: 3, links: ['', 'https://example.com/a'], images: [{ url: '', caption: 'x', credit: '' }] });
    const response = await test.app.inject({ method: 'GET', url: `/api/logs/${id}` });
    assert.equal(response.statusCode, 200);
    const log = response.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(log).sort(), PUBLIC_FIELDS);
    assert.equal(log.title, 'HTF Alba Research Academy');
    assert.equal(log.planetIndex, 3, 'the portal code\'s first digit is public (#17)');
    assert.deepEqual(log.mentionedCivilizations, ['Hyades Travellers Foundation']);
    assert.deepEqual(log.links, ['https://example.com/a'], 'empty link positions are not shown');
    assert.deepEqual(log.images, [], 'an image row without a URL is not shown');
  });

  it('answers 404 for unpublished, unknown and malformed IDs alike', async () => {
    const test = await server();
    const hidden = await Promise.all(['draft', 'submitted', 'changes_requested', 'rejected', 'unpublished']
      .map(async (status) => seedLog(test, { status: status as never, publishedAt: null })));
    for (const id of [...hidden, '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c', 'not-a-uuid']) {
      const response = await test.app.inject({ method: 'GET', url: `/api/logs/${id}` });
      assert.equal(response.statusCode, 404, id);
      assert.equal(response.json().error, 'not_found');
    }
  });
});

describe('GET /api/logs', () => {
  it('pages published logs newest start date first, with stable cursors (API-8)', async () => {
    const test = await server();
    const dates = ['2020-01-01', '2026-09-16', '2026-09-16', '2025-08-16', '2021-02-11'];
    const ids = dates.map((startDate, index) => seedLog(test, { startDate, endDate: '', title: `Log ${index}` }));
    seedLog(test, { status: 'submitted', publishedAt: null, startDate: '2030-01-01', title: 'Not yet published' });

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor ? `?limit=2&cursor=${encodeURIComponent(cursor)}` : '?limit=2';
      const response = await test.app.inject({ method: 'GET', url: `/api/logs${query}` });
      assert.equal(response.statusCode, 200);
      const page = response.json() as { items: { id: string; startDate: string }[]; nextCursor: string | null };
      assert.ok(page.items.length <= 2);
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      // A log published while paging never shifts the pages after the cursor.
      if (seen.length === 2) seedLog(test, { startDate: '2027-01-01', title: 'Published while paging' });
    } while (cursor);

    const sameDay = ids.filter((_, index) => dates[index] === '2026-09-16').sort().reverse();
    assert.deepEqual(seen, [...sameDay, ids[3], ids[4], ids[0]], 'by start date, then ID, newest first; nothing twice');
  });

  it('refuses a cursor it cannot decode', async () => {
    const test = await server();
    for (const cursor of ['not-base64-json', Buffer.from('["2026-01-01","x"]').toString('base64url'), Buffer.from('{}').toString('base64url')]) {
      const response = await test.app.inject({ method: 'GET', url: `/api/logs?cursor=${cursor}` });
      assert.equal(response.statusCode, 400, cursor);
      assert.equal(response.json().error, 'invalid_request');
    }
    const position = { startDate: '2026-01-01', id: '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c' };
    assert.deepEqual(decodeLogCursor(encodeLogCursor(position)), position);
  });

  it('checks limit, and never obeys unknown query parameters', async () => {
    const test = await server();
    for (const query of ['?limit=0', '?limit=201', '?limit=x']) {
      assert.equal((await test.app.inject({ method: 'GET', url: `/api/logs${query}` })).statusCode, 400, query);
    }
    seedLog(test, { status: 'draft', publishedAt: null });
    // Unknown parameters are dropped, never obeyed: a status filter cannot reveal unpublished logs.
    assert.deepEqual((await test.app.inject({ method: 'GET', url: '/api/logs?status=draft' })).json(), { items: [], nextCursor: null, total: 0 });
  });
});
