import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { CSRF, createMember, createTestServer, memberCookie, setupAdmin, ADMIN } from './helpers';
import type { TestServer } from './helpers';

// The Admin's Logs tab (#9, docs/PLAN.md §6.1 item 10): every log but drafts, and the review actions without a member
// account.

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });

interface Log { id: string; status: string; version: number; title: string; actions: string[]; events: { action: string; actorName: string }[] }

const complete = (title: string) => ({
  title, body: 'Body.', startDate: '2026-06-20', significance: 'Low', eventType: 'Lore', galaxy: 'Hyades',
});

async function world() {
  const test = await createTestServer();
  servers.push(test);
  const admin = await setupAdmin(test);
  await createMember(test, { username: 'tess', displayName: 'Tess Traveller' });
  const tess = await memberCookie(test, 'tess');
  const member = (method: 'POST' | 'PUT', url: string, payload: object) => test.app.inject({ method, url, headers: { ...CSRF, cookie: tess }, payload });
  const asAdmin = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
    test.app.inject({ method, url, headers: { ...CSRF, cookie: admin }, ...(payload ? { payload } : {}) });
  const draft = (await member('POST', '/api/member/logs', complete('A private draft log'))).json().log as Log;
  let submitted = (await member('POST', '/api/member/logs', complete('A submitted log here'))).json().log as Log;
  submitted = (await member('POST', `/api/member/logs/${submitted.id}/submit`, { version: submitted.version })).json().log as Log;
  return { test, admin, tess, asAdmin, draft, submitted };
}

describe('the Admin\'s Logs tab (#9)', () => {
  it('lists every log but drafts, with the counts per status, and filters by status', async () => {
    const { asAdmin, draft, submitted } = await world();
    const page = (await asAdmin('GET', '/api/admin/operations-logs')).json();
    assert.deepEqual(page.items.map((log: Log) => log.id), [submitted.id]);
    assert.deepEqual(page.counts, { draft: 1, submitted: 1, changes_requested: 0, published: 0, rejected: 0, unpublished: 0 });
    assert.deepEqual(page.items[0].actions, ['edit', 'publish', 'requestChanges', 'reject', 'delete']);
    assert.deepEqual((await asAdmin('GET', '/api/admin/operations-logs?status=published')).json().items, []);
    assert.equal((await asAdmin('GET', '/api/admin/operations-logs?status=draft')).statusCode, 400, 'drafts are never listed');
    assert.equal((await asAdmin('GET', `/api/admin/operations-logs/${draft.id}`)).statusCode, 404, 'nor shown');
  });

  it('publishes, unpublishes, rejects and deletes, at the log\'s version, in the Admin\'s name', async () => {
    const { test, asAdmin, submitted } = await world();
    const stale = await asAdmin('POST', `/api/admin/operations-logs/${submitted.id}/publish`, { version: submitted.version - 1 });
    assert.equal(stale.statusCode, 409);
    let log = (await asAdmin('POST', `/api/admin/operations-logs/${submitted.id}/publish`, { version: submitted.version })).json().log as Log;
    assert.equal(log.status, 'published');
    assert.deepEqual(log.events.at(-1), { ...log.events.at(-1)!, action: 'published', actorName: ADMIN.username });
    assert.equal((await test.app.inject({ method: 'GET', url: `/api/logs/${log.id}` })).statusCode, 200);
    log = (await asAdmin('POST', `/api/admin/operations-logs/${log.id}/unpublish`, { version: log.version, note: 'Wrong date.' })).json().log as Log;
    assert.equal(log.status, 'unpublished');
    assert.equal((await test.app.inject({ method: 'GET', url: `/api/logs/${log.id}` })).statusCode, 404);
    log = (await asAdmin('POST', `/api/admin/operations-logs/${log.id}/publish`, { version: log.version })).json().log as Log;
    const notSubmitted = await asAdmin('POST', `/api/admin/operations-logs/${log.id}/request-changes`, { version: log.version, note: 'Too late.' });
    assert.equal(notSubmitted.statusCode, 403, 'changes are requested only of a submitted log');
    assert.equal((await asAdmin('DELETE', `/api/admin/operations-logs/${log.id}?version=${log.version}`)).statusCode, 204);
    assert.deepEqual((await asAdmin('GET', '/api/admin/operations-logs')).json().items, []);
    const audit = test.context.logs.listAudit({}, 100).items.filter((entry) => entry.targetType === 'log' && entry.outcome === 'success' && entry.action.startsWith('admin'));
    assert.deepEqual(audit.map((entry) => entry.action).sort(), ['adminDeleteLog', 'adminPublishLog', 'adminPublishLog', 'adminUnpublishLog']);
    assert.ok(audit.every((entry) => entry.actorType === 'admin'));
    assert.ok(audit.every((entry) => entry.actor === ADMIN.username));
    assert.equal(JSON.stringify(test.context.logs.db.prepare('SELECT * FROM audit_log').all()).includes('Wrong date.'), false, 'notes are not audited');
  });

  it('requests changes with a required note and rejects, like an Archivist', async () => {
    const { asAdmin, submitted } = await world();
    const noNote = await asAdmin('POST', `/api/admin/operations-logs/${submitted.id}/request-changes`, { version: submitted.version, note: ' ' });
    assert.equal(noNote.statusCode, 400);
    const back = (await asAdmin('POST', `/api/admin/operations-logs/${submitted.id}/request-changes`, { version: submitted.version, note: 'Add the region.' })).json().log as Log;
    assert.equal(back.status, 'changes_requested');
    const rejected = (await asAdmin('POST', `/api/admin/operations-logs/${back.id}/reject`, { version: back.version })).json().log as Log;
    assert.equal(rejected.status, 'rejected');
  });

  it('needs the Admin\'s session: a member cookie is refused (MEM-5)', async () => {
    const { test, tess, submitted } = await world();
    assert.equal((await test.app.inject({ method: 'GET', url: '/api/admin/operations-logs' })).statusCode, 401);
    assert.equal((await test.app.inject({ method: 'GET', url: '/api/admin/operations-logs', headers: { cookie: tess } })).statusCode, 401);
    const publish = await test.app.inject({ method: 'POST', url: `/api/admin/operations-logs/${submitted.id}/publish`, headers: { ...CSRF, cookie: tess }, payload: { version: submitted.version } });
    assert.equal(publish.statusCode, 401);
  });
});
