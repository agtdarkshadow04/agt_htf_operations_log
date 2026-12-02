import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { CSRF, createMember, createTestServer, memberCookie } from './helpers';
import type { TestServer } from './helpers';

// Revisions of published logs (#9, docs/PLAN.md §6.1 item 3): one open revision per log, the published text live until
// an Archivist accepts it, versions, history, the queue, badges and the audit.

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });

interface Revision { id: string; status: string; version: number; authorName: string; content: Record<string, unknown> }
interface Log { id: string; status: string; version: number; title: string; body: string; sortKey: number | null; actions: string[]; revision: Revision | null; events: { action: string; note: string }[] }

const complete = (overrides: Record<string, unknown> = {}) => ({
  title: 'HTF Alba Research Academy', body: 'The academy opened its doors.', startDate: '2026-06-20', endDate: '',
  significance: 'Low', eventType: 'Base', galaxy: 'Hyades', region: 'Oimudumu', system: '', planet: '', coordinates: '',
  planetIndex: null, reportingTraveller: '', mentionedTravellers: '', mentionedCivilizations: '', links: [], images: [], ...overrides,
});

/** Tess (Traveller) with a published log, Ola (Traveller) and Arch (Archivist). */
async function world() {
  const test = await createTestServer();
  servers.push(test);
  await createMember(test, { username: 'tess', displayName: 'Tess Traveller' });
  await createMember(test, { username: 'ola', displayName: 'Ola Other' });
  await createMember(test, { username: 'arch', displayName: 'IGravemind', role: 'Archivist' });
  const cookies = { tess: await memberCookie(test, 'tess'), ola: await memberCookie(test, 'ola'), arch: await memberCookie(test, 'arch') };
  type Who = keyof typeof cookies;
  const call = (who: Who, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
    test.app.inject({ method, url, headers: { ...CSRF, cookie: cookies[who] }, ...(payload === undefined ? {} : { payload: payload as object }) });
  const ok = async (response: Awaited<ReturnType<typeof call>>) => {
    assert.ok(response.statusCode < 300, response.body);
    return response.json().log as Log;
  };
  let log = await ok(await call('tess', 'POST', '/api/member/logs', complete()));
  log = await ok(await call('tess', 'POST', `/api/member/logs/${log.id}/submit`, { version: log.version }));
  log = await ok(await call('arch', 'POST', `/api/member/logs/${log.id}/publish`, { version: log.version }));
  const revise = (who: Who, current: Log, overrides: Record<string, unknown>, revisionVersion?: number) =>
    call(who, 'PUT', `/api/member/logs/${current.id}/revision`, { version: current.version, ...(revisionVersion ? { revisionVersion } : {}), ...complete(overrides) });
  const reviewRevision = (who: Who, current: Log, action: string, extra: Record<string, unknown> = {}) =>
    call(who, 'POST', `/api/member/logs/${current.id}/revision/${action}`, { revisionVersion: current.revision!.version, ...extra });
  return { test, call, ok, log, revise, reviewRevision };
}

const publicLog = (test: TestServer, id: string) => test.app.inject({ method: 'GET', url: `/api/logs/${id}` }).then((response) => response.json() as { title: string; body: string });
const csv = (test: TestServer) => test.app.inject({ method: 'GET', url: '/api/published-logs.csv' }).then((response) => response.body);

describe('revisions of published logs (#9)', () => {
  it('keeps the published text live until an Archivist accepts the revision, then applies it in place', async () => {
    const { test, call, ok, log, revise, reviewRevision } = await world();
    assert.deepEqual(log.actions, ['unpublish', 'delete', 'revise']);
    let mine = await ok(await revise('tess', log, { body: 'The academy opened its doors to every traveller.' }));
    assert.equal(mine.status, 'published');
    assert.equal(mine.version, log.version, 'proposing a revision does not change the log');
    assert.equal(mine.revision?.status, 'submitted');
    assert.equal(mine.revision?.authorName, 'Tess Traveller');
    assert.equal(mine.revision?.content.reportingTraveller, 'Tess Traveller', 'a Traveller\'s revision keeps their name');
    assert.deepEqual(mine.actions, ['revise', 'withdrawRevision']);
    assert.equal((await publicLog(test, log.id)).body, 'The academy opened its doors.', 'the published text stays live');
    assert.doesNotMatch(await csv(test), /every traveller/);

    // A second edit replaces the open revision, at its version.
    const stale = await revise('tess', mine, { body: 'Again.' }, mine.revision!.version + 1);
    assert.equal(stale.statusCode, 409);
    const missing = await revise('tess', mine, { body: 'Again.' });
    assert.equal(missing.statusCode, 409, 'revisionVersion is required while a revision is open');
    mine = await ok(await revise('tess', mine, { body: 'The academy opened its doors to every traveller in Hyades.' }, mine.revision!.version));
    assert.equal(mine.revision?.version, 2);

    // Counts and the queue: the revision waits for review.
    assert.deepEqual((await call('arch', 'GET', '/api/member/logs/counts')).json(), { changesRequested: 0, review: 1 });
    const queue = (await call('arch', 'GET', '/api/member/logs?scope=queue')).json().items as Log[];
    assert.deepEqual(queue.map((item) => item.id), [log.id]);
    assert.equal(queue[0].revision?.content.body, 'The academy opened its doors to every traveller in Hyades.');
    assert.deepEqual(queue[0].actions, ['unpublish', 'delete', 'revise', 'acceptRevision', 'requestRevisionChanges', 'rejectRevision']);

    // Travellers cannot review revisions, not even their own.
    for (const action of ['accept', 'request-changes', 'reject']) {
      assert.equal((await reviewRevision('tess', mine, action, { note: 'x' })).statusCode, 403, action);
    }
    const accepted = await ok(await reviewRevision('arch', queue[0], 'accept'));
    assert.equal(accepted.revision, null);
    assert.equal(accepted.status, 'published');
    assert.equal(accepted.sortKey, log.sortKey, 'the log keeps its place in the CSV');
    assert.equal(accepted.version, log.version + 1);
    assert.equal((await publicLog(test, log.id)).body, 'The academy opened its doors to every traveller in Hyades.');
    assert.match(await csv(test), /every traveller in Hyades/);
    assert.deepEqual(accepted.events.map((event) => event.action).slice(-2), ['revision_submitted', 'revision_accepted']);
    assert.deepEqual((await call('arch', 'GET', '/api/member/logs/counts')).json().review, 0);
  });

  it('sends a revision back with a required note, counts it for its author, and takes the resubmission', async () => {
    const { call, ok, log, revise, reviewRevision } = await world();
    const proposed = await ok(await revise('tess', log, { title: 'HTF Alba Research Academy Opens' }));
    const noNote = await reviewRevision('arch', proposed, 'request-changes', { note: '' });
    assert.equal(noNote.statusCode, 400);
    assert.deepEqual(noNote.json().fields.map((error: { field: string; code: string }) => [error.field, error.code]), [['note', 'required']]);
    let back = await ok(await reviewRevision('arch', proposed, 'request-changes', { note: 'Keep the original title.' }));
    assert.equal(back.revision?.status, 'changes_requested');
    assert.deepEqual(back.actions.includes('acceptRevision'), false, 'only a submitted revision is accepted');
    assert.deepEqual((await call('tess', 'GET', '/api/member/logs/counts')).json(), { changesRequested: 1, review: null });
    assert.deepEqual((await call('arch', 'GET', '/api/member/logs?scope=queue')).json().items, [], 'out of the queue while back with its author');
    back = (await call('tess', 'GET', `/api/member/logs/${log.id}`)).json() as Log;
    assert.deepEqual(back.events.at(-1), { ...back.events.at(-1)!, action: 'revision_changes_requested', note: 'Keep the original title.' });
    const resubmitted = await ok(await revise('tess', back, { body: 'A clearer text.' }, back.revision!.version));
    assert.equal(resubmitted.revision?.status, 'submitted');
    assert.equal(resubmitted.events.at(-1)!.action, 'revision_submitted');
    assert.deepEqual((await call('tess', 'GET', '/api/member/logs/counts')).json().changesRequested, 0);
  });

  it('rejects or withdraws a revision, leaving the published log as it was', async () => {
    const { test, ok, log, revise, reviewRevision, call } = await world();
    let proposed = await ok(await revise('tess', log, { body: 'Rejected text.' }));
    const rejected = await ok(await reviewRevision('arch', proposed, 'reject', { note: 'Not needed.' }));
    assert.equal(rejected.revision, null);
    assert.equal(rejected.version, log.version);
    assert.equal((await publicLog(test, log.id)).body, 'The academy opened its doors.');
    proposed = await ok(await revise('tess', rejected, { body: 'Withdrawn text.' }));
    const withdrawn = await ok(await call('tess', 'DELETE', `/api/member/logs/${log.id}/revision?revisionVersion=${proposed.revision!.version}`));
    assert.equal(withdrawn.revision, null);
    assert.deepEqual(withdrawn.events.map((event) => event.action).slice(-4), ['revision_submitted', 'revision_rejected', 'revision_submitted', 'revision_withdrawn']);
  });

  it('allows one open revision per log: someone else\'s open revision blocks the author, not an Archivist', async () => {
    const { ok, log, revise, call } = await world();
    const archRevision = await ok(await revise('arch', log, { body: 'An Archivist\'s correction.', reportingTraveller: 'Tess T.' }));
    assert.equal(archRevision.revision?.content.reportingTraveller, 'Tess T.', 'an Archivist may set the name');
    const blocked = await revise('tess', archRevision, { body: 'Mine.' }, archRevision.revision!.version);
    assert.equal(blocked.statusCode, 403);
    assert.deepEqual((await call('tess', 'GET', `/api/member/logs/${log.id}`)).json().actions, []);
    assert.equal((await call('tess', 'DELETE', `/api/member/logs/${log.id}/revision?revisionVersion=${archRevision.revision!.version}`)).statusCode, 403);
    // The Archivist accepts their own revision.
    const accepted = await ok(await call('arch', 'POST', `/api/member/logs/${log.id}/revision/accept`, { revisionVersion: archRevision.revision!.version }));
    assert.equal(accepted.revision, null);
  });

  it('refuses a revision that changes nothing, an incomplete one, and one by another Traveller', async () => {
    const { ok, log, revise, call } = await world();
    const unchanged = await revise('tess', log, {});
    assert.equal(unchanged.statusCode, 400);
    assert.equal(unchanged.json().fields[0].code, 'unchanged');
    const incomplete = await revise('tess', log, { body: '' });
    assert.equal(incomplete.statusCode, 400, 'a revision is a complete log');
    assert.equal((await revise('ola', log, { body: 'Hijack.' })).statusCode, 404, 'another Traveller cannot see the log here');
    assert.equal((await call('tess', 'PUT', `/api/member/logs/${log.id}`, { version: log.version, ...complete({ body: 'In place.' }) })).statusCode, 403, 'never edited in place');
    void ok;
  });

  it('closes an open revision when the log is unpublished, and drops it when the log is deleted', async () => {
    const { test, ok, log, revise, call } = await world();
    const proposed = await ok(await revise('tess', log, { body: 'Pending text.' }));
    const unpublished = await ok(await call('arch', 'POST', `/api/member/logs/${log.id}/unpublish`, { version: proposed.version }));
    assert.equal(unpublished.revision, null);
    assert.equal(unpublished.events.at(-1)!.action, 'revision_rejected');
    const republished = await ok(await call('arch', 'POST', `/api/member/logs/${log.id}/publish`, { version: unpublished.version }));
    assert.equal(republished.revision, null, 'the closed revision does not come back');
    const again = await ok(await revise('tess', republished, { body: 'Another pending text.' }));
    assert.equal((await call('arch', 'DELETE', `/api/member/logs/${log.id}?version=${again.version}`)).statusCode, 204);
    assert.equal((test.context.db.prepare('SELECT count(*) AS n FROM log_revisions').get() as { n: number }).n, 0);
  });

  it('audits revisions with the changed field names, never the text or the note (LOG-14)', async () => {
    const { test, ok, log, revise, reviewRevision } = await world();
    const proposed = await ok(await revise('tess', log, { body: 'A secret revision text.' }));
    await reviewRevision('arch', proposed, 'request-changes', { note: 'A secret revision note.' });
    const entries = test.context.logs.listAudit({}, 100).items;
    assert.deepEqual(entries.find((entry) => entry.action === 'reviseLog')!.details, { status: 'published', revision: 'submitted', changed: ['body'] });
    assert.deepEqual(entries.find((entry) => entry.action === 'requestLogRevisionChanges')!.details, { status: 'published', revision: 'request-changes', noted: true });
    const dump = JSON.stringify(test.context.logs.db.prepare('SELECT * FROM audit_log').all());
    for (const secret of ['A secret revision text.', 'A secret revision note.']) assert.equal(dump.includes(secret), false);
  });
});
