import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { CSRF, createMember, createTestServer, memberCookie, seedLog, setupAdmin } from './helpers';
import type { TestServer } from './helpers';

// The Manager role (#44, docs/PLAN.md §3): everything an Archivist does, plus the Manage page and direct edits of any
// log but other members' drafts, published logs included, once an open revision is decided.

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });

interface Log {
  id: string; status: string; version: number; title: string; body: string; sortKey: number | null; actions: string[];
  events: { action: string; actorName: string }[]; revision: { version: number } | null; imported: boolean;
}

/** A Traveller (Tess), an Archivist (Arch) and a Manager (Mona), signed in, and an imported published log. */
async function world() {
  const test = await createTestServer();
  servers.push(test);
  await createMember(test, { username: 'tess', displayName: 'Tess Traveller' });
  await createMember(test, { username: 'arch', displayName: 'IGravemind', role: 'Archivist' });
  await createMember(test, { username: 'mona', displayName: 'Mona Manager', role: 'Manager' });
  const cookies = { tess: await memberCookie(test, 'tess'), arch: await memberCookie(test, 'arch'), mona: await memberCookie(test, 'mona') };
  type Who = keyof typeof cookies;
  const call = (who: Who, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
    test.app.inject({ method, url, headers: { ...CSRF, cookie: cookies[who] }, ...(payload === undefined ? {} : { payload: payload as object }) });
  const get = async (who: Who, id: string) => (await call(who, 'GET', `/api/member/logs/${id}`)).json() as Log;
  const ok = async (response: Awaited<ReturnType<typeof call>>) => {
    assert.ok(response.statusCode < 300, response.body);
    return response.json().log as Log;
  };
  const imported = seedLog(test, { title: 'Imported embassy', importKey: 'sheet-1', sortKey: 7, authorId: null });
  return { test, cookies, call, get, ok, imported };
}

const complete = (overrides: Record<string, unknown> = {}) => ({
  title: 'HTF Alba Research Academy', body: 'The academy opened its doors.', startDate: '2026-06-20', endDate: '',
  significance: 'Low', eventType: 'Base', galaxy: 'Hyades', region: 'Oimudumu', system: '', planet: '', coordinates: '',
  planetIndex: null, reportingTraveller: 'IGravemind', mentionedTravellers: '', mentionedCivilizations: '',
  links: [], images: [], ...overrides,
});

const csv = (test: TestServer) => test.app.inject({ method: 'GET', url: '/api/published-logs.csv' }).then((response) => response.body);

describe('direct edits by Managers (#44)', () => {
  it('edits a published imported log in place: the feed and the CSV change at once, its place stays, the history names the Manager', async () => {
    const { test, call, get, ok, imported } = await world();
    const before = await get('mona', imported);
    assert.ok(before.imported);
    assert.deepEqual(before.actions, ['edit', 'unpublish', 'delete', 'revise']);
    const edited = await ok(await call('mona', 'PUT', `/api/member/logs/${imported}`, { version: before.version, ...complete({ title: 'Embassy, corrected' }) }));
    assert.equal(edited.status, 'published');
    assert.equal(edited.title, 'Embassy, corrected');
    assert.equal(edited.sortKey, 7, 'its place in the CSV stays');
    assert.deepEqual(edited.events.at(-1), { ...edited.events.at(-1), action: 'edited', actorName: 'Mona Manager' });
    const page = (await test.app.inject({ method: 'GET', url: `/api/logs/${imported}` })).json();
    assert.equal(page.title, 'Embassy, corrected');
    assert.match(await csv(test), /Embassy, corrected/);
    const audit = test.context.logs.listAudit({}, 100).items.find((entry) => entry.action === 'replaceLog')!;
    const details = audit.details as { status: string; changed: string[] };
    assert.equal(details.status, 'published');
    assert.ok(details.changed.includes('title') && details.changed.includes('body'), 'changed field names, never values (LOG-14)');
    assert.equal(JSON.stringify(test.context.logs.db.prepare('SELECT * FROM audit_log').all()).includes('Embassy, corrected'), false);
    // A stale version is still a conflict.
    const stale = await call('mona', 'PUT', `/api/member/logs/${imported}`, { version: before.version, ...complete() });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error, 'conflict');
  });

  it('records the Manager\'s edit of their own published log too, and checks it as a complete log', async () => {
    const { call, ok } = await world();
    let own = await ok(await call('mona', 'POST', '/api/member/logs', complete()));
    own = await ok(await call('mona', 'POST', `/api/member/logs/${own.id}/submit`, { version: own.version }));
    own = await ok(await call('mona', 'POST', `/api/member/logs/${own.id}/publish`, { version: own.version }));
    own = await ok(await call('mona', 'PUT', `/api/member/logs/${own.id}`, { version: own.version, ...complete({ body: 'Changed in place.' }) }));
    assert.equal(own.events.at(-1)!.action, 'edited', 'a published log\'s history shows every change');
    const incomplete = await call('mona', 'PUT', `/api/member/logs/${own.id}`, { version: own.version, ...complete({ title: '' }) });
    assert.equal(incomplete.statusCode, 400, 'a published log stays complete');
  });

  it('decides an open revision first: 409 revision_open, then the edit goes through', async () => {
    const { call, get, ok, imported } = await world();
    let log = await get('arch', imported);
    log = await ok(await call('arch', 'PUT', `/api/member/logs/${imported}/revision`, { version: log.version, ...complete({ title: 'Proposed title' }) }));
    log = await get('mona', imported);
    assert.ok(log.revision);
    assert.equal(log.actions.includes('edit'), false, 'no Edit while a revision is open');
    assert.ok(log.actions.includes('acceptRevision') && log.actions.includes('rejectRevision'));
    const blocked = await call('mona', 'PUT', `/api/member/logs/${imported}`, { version: log.version, ...complete({ title: 'Mine' }) });
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().error, 'revision_open');
    assert.equal((await get('mona', imported)).title, 'Imported embassy', 'nothing changed');
    log = await ok(await call('mona', 'POST', `/api/member/logs/${imported}/revision/reject`, { revisionVersion: log.revision!.version, note: '' }));
    assert.ok(log.actions.includes('edit'));
    log = await ok(await call('mona', 'PUT', `/api/member/logs/${imported}`, { version: log.version, ...complete({ title: 'Mine' }) }));
    assert.equal(log.title, 'Mine');
  });

  it('gives Archivists, Travellers and the Admin no direct edit of a published log, and Managers no other member\'s draft', async () => {
    const { test, call, get, ok, imported } = await world();
    const log = await get('arch', imported);
    assert.equal(log.actions.includes('edit'), false);
    const archivist = await call('arch', 'PUT', `/api/member/logs/${imported}`, { version: log.version, ...complete() });
    assert.equal(archivist.statusCode, 403);
    const own = await ok(await call('tess', 'POST', '/api/member/logs', complete()));
    const traveller = await call('tess', 'PUT', `/api/member/logs/${imported}`, { version: log.version, ...complete() });
    assert.equal(traveller.statusCode, 404, 'a Traveller only sees published logs on the public pages');
    assert.equal((await call('mona', 'GET', `/api/member/logs/${own.id}`)).statusCode, 404, 'other members\' drafts stay private');
    assert.equal((await call('mona', 'PUT', `/api/member/logs/${own.id}`, { version: own.version, ...complete() })).statusCode, 404);
    // The Admin's Operations logs tab has no edit route at all.
    const admin = await setupAdmin(test);
    const adminEdit = await test.app.inject({ method: 'PUT', url: `/api/admin/operations-logs/${imported}`, headers: { ...CSRF, cookie: admin }, payload: { version: log.version, ...complete() } });
    assert.equal(adminEdit.statusCode, 404);
  });

  it('takes the Manager\'s powers away with the role, and ends the sessions of a role change (AUTH-4, regression)', async () => {
    const { test, call, get, imported } = await world();
    const admin = await setupAdmin(test);
    const mona = (await test.app.inject({ method: 'GET', url: '/api/admin/members?q=mona', headers: { cookie: admin } })).json().items[0];
    assert.equal(mona.role, 'Manager');
    const demote = await test.app.inject({ method: 'PUT', url: `/api/admin/members/${mona.id}`, headers: { ...CSRF, cookie: admin }, payload: { displayName: 'Mona Manager', role: 'Archivist', isActive: true } });
    assert.equal(demote.statusCode, 200, demote.body);
    assert.equal((await call('mona', 'GET', '/api/member/logs/counts')).statusCode, 401, 'the role change ended the session');
    const cookie = await memberCookie(test, 'mona');
    const log = await get('arch', imported);
    const edit = await test.app.inject({ method: 'PUT', url: `/api/member/logs/${imported}`, headers: { ...CSRF, cookie }, payload: { version: log.version, ...complete() } });
    assert.equal(edit.statusCode, 403);
    assert.equal((await test.app.inject({ method: 'GET', url: '/api/member/logs/manage', headers: { cookie } })).statusCode, 403);
    // The Admin can make a member a Manager.
    const promote = await test.app.inject({ method: 'PUT', url: `/api/admin/members/${mona.id}`, headers: { ...CSRF, cookie: admin }, payload: { displayName: 'Mona Manager', role: 'Manager', isActive: true } });
    assert.equal(promote.json().member.role, 'Manager');
  });
});

describe('the Manage page (#44)', () => {
  it('lists every log but other members\' drafts, last changed first, with the total, for Managers only', async () => {
    const { test, call, ok, imported } = await world();
    const tessDraft = await ok(await call('tess', 'POST', '/api/member/logs', complete({ title: 'Tess draft' })));
    let submitted = await ok(await call('tess', 'POST', '/api/member/logs', complete({ title: 'Tess submitted' })));
    submitted = await ok(await call('tess', 'POST', `/api/member/logs/${submitted.id}/submit`, { version: submitted.version }));
    const monaDraft = await ok(await call('mona', 'POST', '/api/member/logs', complete({ title: 'Mona draft' })));
    const list = async (query = '') => {
      const response = await call('mona', 'GET', `/api/member/logs/manage${query}`);
      assert.equal(response.statusCode, 200, response.body);
      const body = response.json() as { items: Log[]; nextCursor: string | null; total: number };
      return { ids: body.items.map((log) => log.id), nextCursor: body.nextCursor, total: body.total, items: body.items };
    };
    const all = await list();
    assert.deepEqual(all.ids, [monaDraft.id, submitted.id, imported]);
    assert.equal(all.total, 3);
    assert.equal(all.ids.includes(tessDraft.id), false);
    assert.ok(all.items.find((log) => log.id === imported)!.actions.includes('edit'));
    assert.deepEqual((await list('?status=published')).ids, [imported]);
    assert.deepEqual((await list('?status=draft')).ids, [monaDraft.id], 'only the Manager\'s own drafts');
    assert.deepEqual((await list('?q=submitted')).ids, [submitted.id], 'the feed\'s search works on every status');
    assert.deepEqual((await list('?q=embassy&status=submitted')).ids, []);
    // Paged with stable cursors.
    const first = await list('?limit=2');
    assert.deepEqual([first.ids, first.total], [[monaDraft.id, submitted.id], 3]);
    assert.deepEqual((await list(`?limit=2&cursor=${first.nextCursor}`)).ids, [imported]);
    // Invalid filters and cursors, and other roles.
    const invalid = await call('mona', 'GET', '/api/member/logs/manage?galaxy=Andromeda');
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.json().fields[0].field, 'galaxy');
    assert.equal((await call('mona', 'GET', '/api/member/logs/manage?status=deleted')).statusCode, 400);
    assert.equal((await call('mona', 'GET', '/api/member/logs/manage?cursor=nonsense')).statusCode, 400);
    for (const who of ['tess', 'arch'] as const) assert.equal((await call(who, 'GET', '/api/member/logs/manage')).statusCode, 403, who);
    assert.equal((await test.app.inject({ method: 'GET', url: '/api/member/logs/manage' })).statusCode, 401);
  });
});

describe('the Manage page\'s search suggestions (#44)', () => {
  it('suggests the names and places of every log the Manager may list, never another member\'s draft, for Managers only', async () => {
    const { test, call, ok } = await world();
    let submitted = await ok(await call('tess', 'POST', '/api/member/logs', complete({ region: 'Submitted Reach', mentionedTravellers: 'Sub Traveller' })));
    submitted = await ok(await call('tess', 'POST', `/api/member/logs/${submitted.id}/submit`, { version: submitted.version }));
    await ok(await call('tess', 'POST', '/api/member/logs', complete({ region: 'Hidden Draft Reach', mentionedCivilizations: 'Draft Civ' })));
    await ok(await call('mona', 'POST', '/api/member/logs', complete({ system: 'Mona Own System' })));
    const response = await call('mona', 'GET', '/api/member/logs/manage/facets');
    assert.equal(response.statusCode, 200, response.body);
    const facets = response.json() as { regions: string[]; systems: string[]; travellers: string[]; civilizations: string[] };
    assert.ok(facets.regions.includes('Submitted Reach'));
    assert.ok(facets.travellers.includes('Sub Traveller'));
    assert.ok(facets.systems.includes('Mona Own System'), 'the Manager\'s own drafts');
    assert.equal(facets.regions.includes('Hidden Draft Reach'), false, 'never another member\'s draft');
    assert.equal(facets.civilizations.includes('Draft Civ'), false);
    // The public suggestions still name published logs only.
    const published = (await test.app.inject({ method: 'GET', url: '/api/logs/facets' })).json() as { regions: string[] };
    assert.equal(published.regions.includes('Submitted Reach'), false);
    for (const who of ['tess', 'arch'] as const) assert.equal((await call(who, 'GET', '/api/member/logs/manage/facets')).statusCode, 403, who);
    assert.equal((await test.app.inject({ method: 'GET', url: '/api/member/logs/manage/facets' })).statusCode, 401);
  });
});

describe('AGT sign-in maps an IAM tier to Manager (#44)', () => {
  it('accepts Manager in iam.roleMap and iam.defaultRole', async () => {
    const test = await createTestServer({ config: 'iam:\n  defaultRole: Traveller\n  roleMap:\n    ADMIN: Manager\n    SUBADMIN1: Archivist\n' });
    servers.push(test);
    assert.equal(test.context.config.iam.roleMap.ADMIN, 'Manager');
  });
});
