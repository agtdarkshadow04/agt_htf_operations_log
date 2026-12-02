import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { createTestServer, seedLog } from './helpers';
import type { TestServer } from './helpers';

// Search and filters of the feed (#13): FTS5 text search and every filter, combined, paged, published logs only.

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });

async function world() {
  const test = await createTestServer();
  servers.push(test);
  const academy = seedLog(test, {
    title: 'HTF Alba Research Academy', body: 'The academy opens its doors to every traveller.', startDate: '2026-06-20',
    significance: 'Low', eventType: 'Base', galaxy: 'Hyades', region: 'Oimudumu', system: 'AGT Momusthandi HTF',
    reportingTraveller: 'IGravemind', mentionedTravellers: 'Fulgre, Kalda', mentionedCivilizations: 'Hyades Travellers Foundation',
  });
  const embassy = seedLog(test, {
    title: 'Embassy of Isdoraijung', body: 'An embassy is founded in Euclid.', startDate: '2025-03-09',
    significance: 'Major', eventType: 'Embassy', galaxy: 'Euclid', region: 'Sea of Zehkovs', system: 'Isdoraijung',
    reportingTraveller: 'Fulgre', mentionedTravellers: '', mentionedCivilizations: 'Galactic Hub, Hyades Travellers Foundation',
  });
  const expedition = seedLog(test, {
    title: 'Expedition to the core', body: 'Travellers set out for the galactic core.', startDate: '2026-01-05',
    significance: 'Minor', eventType: 'Expedition', galaxy: 'Hyades', region: 'oimudumu', system: 'Other System',
    reportingTraveller: 'Kalda', mentionedTravellers: 'IGravemind', mentionedCivilizations: '',
  });
  // Never matches anything: not published.
  seedLog(test, { title: 'Academy draft', body: 'Academy', status: 'submitted', publishedAt: null, reportingTraveller: 'IGravemind' });
  const list = async (query: Record<string, string>) => {
    const response = await test.app.inject({ method: 'GET', url: `/api/logs?${new URLSearchParams(query).toString()}` });
    assert.equal(response.statusCode, 200, response.body);
    const body = response.json() as { items: { id: string }[]; nextCursor: string | null; total: number };
    return { ids: body.items.map((item) => item.id), nextCursor: body.nextCursor, total: body.total };
  };
  return { test, list, academy, embassy, expedition };
}

describe('search and filters (#13)', () => {
  it('lists every published log with the total when nothing is set', async () => {
    const { list, academy, embassy, expedition } = await world();
    assert.deepEqual(await list({}), { ids: [academy, expedition, embassy], nextCursor: null, total: 3 });
  });

  it('searches words as prefixes in the title, text, places and names, all of them required', async () => {
    const { list, academy, embassy, expedition } = await world();
    assert.deepEqual((await list({ q: 'academy' })).ids, [academy]);
    assert.deepEqual((await list({ q: 'acad' })).ids, [academy], 'a prefix matches');
    assert.deepEqual((await list({ q: 'ACADEMY doors' })).ids, [academy]);
    assert.deepEqual((await list({ q: 'academy core' })).ids, []);
    assert.deepEqual((await list({ q: 'Zehkovs' })).ids, [embassy], 'places are searched');
    assert.deepEqual((await list({ q: 'kalda' })).ids, [academy, expedition], 'names are searched');
    // FTS5 syntax is only text: no error, no operator.
    for (const q of ['"', 'OR', 'NEAR(', '*', 'academy OR core', '-- ;']) {
      const response = await list({ q });
      assert.ok(Array.isArray(response.ids), q);
    }
    assert.deepEqual((await list({ q: 'academy OR core' })).ids, []);
    assert.deepEqual((await list({ q: '--' })).ids, [], 'a search without words matches nothing');
  });

  it('filters by event type, significance, galaxy, region, system, traveller, civilization and dates, combined', async () => {
    const { list, academy, embassy, expedition } = await world();
    assert.deepEqual((await list({ eventType: 'Embassy' })).ids, [embassy]);
    assert.deepEqual((await list({ significance: 'Minor' })).ids, [expedition]);
    assert.deepEqual((await list({ galaxy: 'hyades' })).ids, [academy, expedition]);
    assert.deepEqual((await list({ region: 'OIMUDUMU' })).ids, [academy, expedition], 'places ignore case');
    assert.deepEqual((await list({ system: 'agt momusthandi htf' })).ids, [academy]);
    assert.deepEqual((await list({ traveller: 'igravemind' })).ids, [academy, expedition], 'reported by or mentioned');
    assert.deepEqual((await list({ traveller: 'Fulgre' })).ids, [academy, embassy]);
    assert.deepEqual((await list({ civilization: 'galactic  hub' })).ids, [embassy]);
    assert.deepEqual((await list({ civilization: 'Hyades Travellers Foundation' })).ids, [academy, embassy]);
    assert.deepEqual((await list({ from: '2026-01-05' })).ids, [academy, expedition]);
    assert.deepEqual((await list({ to: '2026-01-05' })).ids, [expedition, embassy]);
    assert.deepEqual((await list({ from: '2026-01-06', to: '2026-06-20' })).ids, [academy]);
    assert.deepEqual((await list({ galaxy: 'Hyades', traveller: 'IGravemind', q: 'core' })).ids, [expedition]);
    assert.deepEqual((await list({ galaxy: 'Euclid', eventType: 'Base' })), { ids: [], nextCursor: null, total: 0 });
  });

  it('pages a filtered list with stable cursors and the same total', async () => {
    const { list, academy, expedition } = await world();
    const first = await list({ galaxy: 'Hyades', limit: '1' });
    assert.deepEqual([first.ids, first.total], [[academy], 2]);
    const second = await list({ galaxy: 'Hyades', limit: '1', cursor: first.nextCursor! });
    assert.deepEqual([second.ids, second.nextCursor, second.total], [[expedition], null, 2]);
  });

  it('refuses invalid filters with field errors, and ignores unknown parameters', async () => {
    const { test } = await world();
    const response = await test.app.inject({ method: 'GET', url: '/api/logs?eventType=base&from=2026-02-30&galaxy=Andromeda' });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error, 'validation_failed');
    assert.deepEqual(response.json().fields.map((field: { field: string; code: string }) => [field.field, field.code]),
      [['eventType', 'not_allowed'], ['galaxy', 'not_allowed'], ['from', 'invalid_format']]);
    const reversed = await test.app.inject({ method: 'GET', url: '/api/logs?from=2026-03-01&to=2026-02-01' });
    assert.equal(reversed.json().fields[0].code, 'end_before_start');
    // Unknown parameters are dropped by the schema, so they never narrow the list.
    const unknown = await test.app.inject({ method: 'GET', url: '/api/logs?author=me' });
    assert.equal(unknown.json().total, 3);
  });

  it('lists what published logs name, for the form\'s suggestions, without unpublished logs or duplicates', async () => {
    const { test } = await world();
    const response = await test.app.inject({ method: 'GET', url: '/api/logs/facets' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), {
      regions: ['Oimudumu', 'Sea of Zehkovs'],
      systems: ['AGT Momusthandi HTF', 'Isdoraijung', 'Other System'],
      travellers: ['Fulgre', 'IGravemind', 'Kalda'],
      civilizations: ['Galactic Hub', 'Hyades Travellers Foundation'],
    });
  });

  it('returns a traveller\'s and a civilization\'s record from published logs only, by normalized name (#14)', async () => {
    const { test } = await world();
    const get = (url: string) => test.app.inject({ method: 'GET', url });
    // IGravemind reported the academy and is mentioned in the expedition; the submitted log does not count.
    assert.deepEqual((await get('/api/travellers/igravemind')).json(), {
      name: 'IGravemind', logs: 2, reported: 1, mentioned: 1, firstDate: '2026-01-05', lastDate: '2026-06-20',
    });
    assert.deepEqual((await get('/api/travellers/Fulgre')).json(), {
      name: 'Fulgre', logs: 2, reported: 1, mentioned: 1, firstDate: '2025-03-09', lastDate: '2026-06-20',
    });
    assert.deepEqual((await get(`/api/civilizations/${encodeURIComponent('hyades  travellers foundation')}`)).json(), {
      name: 'Hyades Travellers Foundation', logs: 2, reported: 0, mentioned: 2, firstDate: '2025-03-09', lastDate: '2026-06-20',
    });
    // A civilization is not a traveller, and an unknown or empty name has no record.
    assert.equal((await get('/api/travellers/Galactic%20Hub')).statusCode, 404);
    assert.equal((await get('/api/civilizations/Nobody')).statusCode, 404);
    assert.equal((await get('/api/travellers/%20')).statusCode, 404);
    // Longer than any name can be: Fastify's path parameter limit refuses it first.
    assert.equal((await get(`/api/travellers/${'x'.repeat(101)}`)).statusCode, 414);
  });

  it('lists every published log by year, newest first, with the stardate year (#16)', async () => {
    const { test, academy, embassy, expedition } = await world();
    const response = await test.app.inject({ method: 'GET', url: '/api/logs/timeline' });
    assert.equal(response.statusCode, 200);
    const { years } = response.json() as { years: { year: number; stardateYear: number; logs: { id: string; title: string; startDate: string }[] }[] };
    assert.deepEqual(years.map((year) => [year.year, year.stardateYear, year.logs.map((log) => log.id)]), [
      [2026, 3742, [academy, expedition]],
      [2025, 3741, [embassy]],
    ]);
    // Compact entries: the public fields the list needs, nothing more; the submitted log never shows.
    assert.deepEqual(Object.keys(years[0].logs[0]).sort(), ['endDate', 'eventType', 'id', 'significance', 'startDate', 'title']);
    assert.ok(!JSON.stringify(years).includes('Academy draft'));
  });

  it('counts published logs by year, event type, significance, region and reporting traveller (#18)', async () => {
    const { test } = await world();
    const response = await test.app.inject({ method: 'GET', url: '/api/logs/stats' });
    assert.equal(response.statusCode, 200);
    const stats = response.json();
    assert.equal(stats.total, 3, 'the submitted log is not counted');
    assert.deepEqual(stats.years, [{ key: '2026', count: 2 }, { key: '2025', count: 1 }]);
    // Every event type and significance, in their lists' order, with 0 for none.
    assert.equal(stats.eventTypes.length, 15);
    assert.deepEqual(stats.eventTypes.filter((row: { count: number }) => row.count > 0),
      [{ key: 'Base', count: 1 }, { key: 'Expedition', count: 1 }, { key: 'Embassy', count: 1 }]);
    assert.deepEqual(stats.significances.map((row: { key: string }) => row.key), ['Major', 'Minor', 'Low', 'Event Detail', 'Insignificant']);
    assert.deepEqual(stats.significances.map((row: { count: number }) => row.count), [1, 1, 1, 0, 0]);
    // Regions ignoring case (Oimudumu twice), the most frequent first; reporting travellers only.
    assert.deepEqual(stats.regions, { rows: [{ key: 'Oimudumu', count: 2 }, { key: 'Sea of Zehkovs', count: 1 }], distinct: 2 });
    assert.deepEqual(stats.travellers, { rows: [{ key: 'Fulgre', count: 1 }, { key: 'IGravemind', count: 1 }, { key: 'Kalda', count: 1 }], distinct: 3 });
  });
});
