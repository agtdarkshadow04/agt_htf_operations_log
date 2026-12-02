import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { GOLDEN_CSV, CSRF, createMember, createTestServer, memberCookie, setupAdmin } from './helpers';
import type { TestServer } from './helpers';

// Writing and review (#9): drafts, submission and review by role × action × status, versions, history, the queue,
// the badges and the audit summaries.

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });

interface Log { id: string; status: string; version: number; reportingTraveller: string; sortKey: number | null; actions: string[]; events: { action: string; note: string; actorName: string }[]; authorName: string | null }

/** A server with a Traveller (Tess), another Traveller (Ola) and an Archivist (Arch), each signed in. */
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
  const create = async (who: Who, payload: Record<string, unknown> = complete()) => {
    const response = await call(who, 'POST', '/api/member/logs', payload);
    assert.equal(response.statusCode, 201, response.body);
    return response.json().log as Log;
  };
  const act = (who: Who, log: { id: string; version: number }, action: string, extra: Record<string, unknown> = {}) =>
    call(who, 'POST', `/api/member/logs/${log.id}/${action}`, { version: log.version, ...extra });
  const ok = async (response: Awaited<ReturnType<typeof call>>) => {
    assert.ok(response.statusCode < 300, response.body);
    return response.json().log as Log;
  };
  return { test, cookies, call, create, act, ok };
}

const complete = (overrides: Record<string, unknown> = {}) => ({
  title: 'HTF Alba Research Academy', body: 'The academy opened its doors.', startDate: '2026-06-20', endDate: '',
  significance: 'Low', eventType: 'Base', galaxy: 'Hyades', region: 'Oimudumu', system: '', planet: '', coordinates: '',
  planetIndex: null, reportingTraveller: 'Someone Else', mentionedTravellers: 'IGravemind', mentionedCivilizations: '',
  links: ['https://example.com/academy'], images: [], ...overrides,
});

const csv = (test: TestServer) => test.app.inject({ method: 'GET', url: '/api/published-logs.csv' }).then((response) => response.body);
const feedIds = (test: TestServer) => test.app.inject({ method: 'GET', url: '/api/logs' }).then((response) => response.json().items.map((log: { id: string }) => log.id));

describe('drafts (#9)', () => {
  it('lets a Traveller keep an incomplete draft, under their own Traveller name', async () => {
    const { create, call } = await world();
    const draft = await create('tess', { startDate: '2026-06-20', title: '', reportingTraveller: 'Impostor' });
    assert.equal(draft.status, 'draft');
    assert.equal(draft.version, 1);
    assert.equal(draft.reportingTraveller, 'Tess Traveller', 'a Traveller\'s logs carry their own name');
    assert.equal(draft.sortKey, null);
    assert.deepEqual(draft.actions, ['edit', 'submit', 'delete']);
    assert.deepEqual(draft.events.map((event) => event.action), ['created']);
    // What a draft does fill in must still be valid; the start date is always needed.
    for (const [payload, field] of [[{ galaxy: 'Nowhere' }, 'galaxy'], [{ startDate: '' }, 'startDate'], [{ title: '=SUM(1)' }, 'title']] as const) {
      const response = await call('tess', 'POST', '/api/member/logs', { startDate: '2026-06-20', ...payload });
      assert.equal(response.statusCode, 400, JSON.stringify(payload));
      assert.ok(response.json().fields.some((error: { field: string }) => error.field === field), field);
    }
    const unknown = await call('tess', 'POST', '/api/member/logs', { startDate: '2026-06-20', status: 'published' });
    assert.equal(unknown.json().log.status, 'draft', 'status is the server\'s: an undeclared field is dropped');
  });

  it('lets an Archivist set any Reporting Traveller', async () => {
    const { create } = await world();
    assert.equal((await create('arch')).reportingTraveller, 'Someone Else');
  });

  it('keeps drafts private: other members and Archivists cannot see or touch them', async () => {
    const { create, call } = await world();
    const draft = await create('tess');
    for (const who of ['ola', 'arch'] as const) {
      assert.equal((await call(who, 'GET', `/api/member/logs/${draft.id}`)).statusCode, 404, who);
      assert.equal((await call(who, 'PUT', `/api/member/logs/${draft.id}`, { version: 1, title: 'Hijacked' })).statusCode, 404, who);
      assert.equal((await call(who, 'DELETE', `/api/member/logs/${draft.id}?version=1`)).statusCode, 404, who);
    }
    assert.equal((await call('tess', 'GET', '/api/member/logs/not-a-uuid')).statusCode, 404);
  });

  it('changes a log only at its current version (409 conflict otherwise)', async () => {
    const { create, call, act } = await world();
    const draft = await create('tess');
    const edited = await call('tess', 'PUT', `/api/member/logs/${draft.id}`, { version: 1, ...complete({ title: 'HTF Alba Research Academy Opens' }) });
    assert.equal(edited.statusCode, 200, edited.body);
    assert.equal(edited.json().log.version, 2);
    const stale = await call('tess', 'PUT', `/api/member/logs/${draft.id}`, { version: 1, ...complete() });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error, 'conflict');
    assert.equal((await act('tess', draft, 'submit')).statusCode, 409);
    assert.equal((await call('tess', 'DELETE', `/api/member/logs/${draft.id}?version=1`)).statusCode, 409);
    assert.equal(edited.json().log.events.length, 1, 'the author\'s own edits are not history entries');
  });
});

describe('submission and review (#9)', () => {
  it('runs a log from draft to published, with its history, place in the CSV and the badges', async () => {
    const { test, create, act, ok, call } = await world();
    const before = await csv(test);
    let log = await create('tess', { startDate: '2026-06-20', title: 'Unfinished draft' });
    const incomplete = await act('tess', log, 'submit');
    assert.equal(incomplete.statusCode, 400, 'only a complete log is submitted');
    assert.ok(incomplete.json().fields.some((error: { field: string }) => error.field === 'body'));

    log = await ok(await call('tess', 'PUT', `/api/member/logs/${log.id}`, { version: log.version, ...complete({ reportingTraveller: '' }) }));
    log = await ok(await act('tess', log, 'submit'));
    assert.equal(log.status, 'submitted');
    assert.equal(log.sortKey, 1, 'the first submission gives the log its place in the CSV');
    assert.deepEqual(log.actions, ['edit', 'withdraw', 'delete']);
    assert.deepEqual((await call('arch', 'GET', '/api/member/logs/counts')).json(), { changesRequested: 0, review: 1 });
    assert.deepEqual((await call('tess', 'GET', '/api/member/logs/counts')).json(), { changesRequested: 0, review: null });
    assert.deepEqual(await feedIds(test), [], 'not public before it is published');

    // A Traveller cannot review, not even their own log.
    for (const action of ['publish', 'request-changes', 'reject', 'unpublish']) {
      assert.equal((await act('tess', log, action, { note: 'x' })).statusCode, 403, action);
    }
    const noNote = await act('arch', log, 'request-changes', { note: '  ' });
    assert.equal(noNote.statusCode, 400);
    assert.deepEqual(noNote.json().fields.map((error: { field: string; code: string }) => [error.field, error.code]), [['note', 'required']]);
    log = await ok(await act('arch', log, 'request-changes', { note: 'Please add the system name.' }));
    assert.equal(log.status, 'changes_requested');
    assert.deepEqual((await call('tess', 'GET', '/api/member/logs/counts')).json(), { changesRequested: 1, review: null });
    const seen = (await call('tess', 'GET', `/api/member/logs/${log.id}`)).json() as Log;
    assert.deepEqual(seen.events.at(-1), { ...seen.events.at(-1)!, action: 'changes_requested', note: 'Please add the system name.', actorName: 'IGravemind' });

    log = await ok(await call('tess', 'PUT', `/api/member/logs/${log.id}`, { version: log.version, ...complete({ system: 'AGT Momusthandi HTF' }) }));
    log = await ok(await act('tess', log, 'submit'));
    assert.equal(log.sortKey, 1, 'a resubmission keeps the place');
    log = await ok(await act('arch', log, 'publish'));
    assert.equal(log.status, 'published');
    assert.deepEqual(log.events.map((event) => event.action), ['created', 'submitted', 'changes_requested', 'resubmitted', 'published']);
    assert.deepEqual(await feedIds(test), [log.id]);
    const published = await csv(test);
    assert.notEqual(published, before);
    assert.match(published, /\r\nY,,20-Jun-2026,Low,Oimudumu,AGT Momusthandi HTF,,The academy opened its doors\.,IGravemind,,HTF Alba Research Academy,Hyades,Base,Tess Traveller,/);

    // Published: the author can no longer edit or delete it in place.
    assert.deepEqual((await call('tess', 'GET', `/api/member/logs/${log.id}`)).json().actions, ['revise'], 'only a revision');
    assert.equal((await call('tess', 'PUT', `/api/member/logs/${log.id}`, { version: log.version, ...complete() })).statusCode, 403);
    assert.equal((await call('tess', 'DELETE', `/api/member/logs/${log.id}?version=${log.version}`)).statusCode, 403);

    // Unpublished and published again: it keeps its place.
    log = await ok(await act('arch', log, 'unpublish', { note: 'Checking the dates.' }));
    assert.deepEqual(await feedIds(test), []);
    log = await ok(await act('arch', log, 'publish'));
    assert.equal(log.sortKey, 1);
    assert.deepEqual(await feedIds(test), [log.id]);
  });

  it('lets an author withdraw a submission, and revise and resubmit a rejected log', async () => {
    const { create, act, ok, call } = await world();
    let log = await create('tess');
    log = await ok(await act('tess', log, 'submit'));
    log = await ok(await act('tess', log, 'withdraw'));
    assert.equal(log.status, 'draft');
    log = await ok(await act('tess', log, 'submit'));
    log = await ok(await act('arch', log, 'reject', { note: 'Not an HTF event.' }));
    assert.equal(log.status, 'rejected');
    assert.deepEqual((await call('arch', 'GET', '/api/member/logs/counts')).json().review, 0);
    log = await ok(await call('tess', 'PUT', `/api/member/logs/${log.id}`, { version: log.version, ...complete({ body: 'Now with the HTF part.' }) }));
    log = await ok(await act('tess', log, 'submit'));
    assert.equal(log.status, 'submitted');
    assert.deepEqual(log.events.map((event) => event.action), ['created', 'submitted', 'withdrawn', 'resubmitted', 'rejected', 'resubmitted']);
  });

  it('lets an Archivist publish their own log, and records an Archivist\'s edit of someone else\'s log', async () => {
    const { create, act, ok, call } = await world();
    let own = await create('arch');
    own = await ok(await act('arch', own, 'submit'));
    own = await ok(await act('arch', own, 'publish'));
    assert.equal(own.status, 'published');

    let theirs = await create('tess');
    theirs = await ok(await act('tess', theirs, 'submit'));
    theirs = await ok(await call('arch', 'PUT', `/api/member/logs/${theirs.id}`, { version: theirs.version, ...complete({ title: 'HTF Alba Research Academy (edited)', reportingTraveller: 'Tess T.' }) }));
    assert.equal(theirs.reportingTraveller, 'Tess T.', 'an Archivist may set the name on someone\'s log');
    assert.equal(theirs.events.at(-1)!.action, 'edited');
    // The author's next edit keeps the name the Archivist set.
    theirs = await ok(await act('tess', theirs, 'withdraw'));
    theirs = await ok(await call('tess', 'PUT', `/api/member/logs/${theirs.id}`, { version: theirs.version, ...complete({ reportingTraveller: 'Changed Back' }) }));
    assert.equal(theirs.reportingTraveller, 'Tess T.');
  });

  it('lists a member\'s own logs, last changed first, and the queue, oldest submission first, for Archivists only', async () => {
    const { create, act, ok, call } = await world();
    const first = await ok(await act('tess', await create('tess', complete({ title: 'First log of four words' })), 'submit'));
    const second = await ok(await act('ola', await create('ola', complete({ title: 'Second log of four words' })), 'submit'));
    await create('tess', { startDate: '2026-01-01', title: 'A private draft' });
    const queue = (await call('arch', 'GET', '/api/member/logs?scope=queue&limit=1')).json();
    assert.deepEqual(queue.items.map((log: Log) => log.id), [first.id]);
    const rest = (await call('arch', 'GET', `/api/member/logs?scope=queue&limit=1&cursor=${queue.nextCursor}`)).json();
    assert.deepEqual(rest.items.map((log: Log) => log.id), [second.id]);
    assert.equal(rest.nextCursor, null);
    const forbidden = await call('tess', 'GET', '/api/member/logs?scope=queue');
    assert.equal(forbidden.statusCode, 403);
    assert.equal(forbidden.json().error, 'forbidden');
    const mine = (await call('tess', 'GET', '/api/member/logs')).json().items.map((log: Log) => log.status);
    assert.deepEqual(mine, ['draft', 'submitted']);
    assert.equal((await call('tess', 'GET', '/api/member/logs?cursor=garbage')).statusCode, 400);
  });

  it('deletes before publication (authors) and in any status but another member\'s draft (Archivists)', async () => {
    const { test, create, act, ok, call } = await world();
    const draft = await create('tess');
    assert.equal((await call('tess', 'DELETE', `/api/member/logs/${draft.id}?version=1`)).statusCode, 204);
    assert.equal((await call('tess', 'GET', `/api/member/logs/${draft.id}`)).statusCode, 404);
    let log = await ok(await act('tess', await create('tess'), 'submit'));
    log = await ok(await act('arch', log, 'publish'));
    assert.equal((await call('arch', 'DELETE', `/api/member/logs/${log.id}?version=${log.version}`)).statusCode, 204);
    assert.deepEqual(await feedIds(test), []);
    const left = (test.context.db.prepare('SELECT count(*) AS n FROM log_events').get() as { n: number }).n;
    assert.equal(left, 0, 'the history goes with the log');
  });

  it('keeps a deleted member\'s logs, without their name as author, and still reviewable', async () => {
    const { test, create, act, ok, call } = await world();
    const log = await ok(await act('tess', await create('tess'), 'submit'));
    const admin = await setupAdmin(test);
    const tess = (await test.app.inject({ method: 'GET', url: '/api/admin/members?q=tess', headers: { cookie: admin } })).json().items[0];
    await test.app.inject({ method: 'DELETE', url: `/api/admin/members/${tess.id}`, headers: { ...CSRF, cookie: admin } });
    const seen = (await call('arch', 'GET', `/api/member/logs/${log.id}`)).json() as Log;
    assert.equal(seen.authorName, null);
    assert.equal(seen.reportingTraveller, 'Tess Traveller');
    assert.equal((await act('arch', seen, 'publish')).statusCode, 200);
  });

  it('takes review powers away with the Archivist role (regression)', async () => {
    const { test, create, act, ok, call } = await world();
    const log = await ok(await act('tess', await create('tess'), 'submit'));
    const admin = await setupAdmin(test);
    const arch = (await test.app.inject({ method: 'GET', url: '/api/admin/members?q=arch', headers: { cookie: admin } })).json().items[0];
    await test.app.inject({ method: 'PUT', url: `/api/admin/members/${arch.id}`, headers: { ...CSRF, cookie: admin }, payload: { displayName: 'IGravemind', role: 'Traveller', isActive: true } });
    assert.equal((await call('arch', 'GET', '/api/member/logs/counts')).statusCode, 401, 'the role change ended the session');
    const demoted = await memberCookie(test, 'arch');
    const response = await test.app.inject({ method: 'POST', url: `/api/member/logs/${log.id}/publish`, headers: { ...CSRF, cookie: demoted }, payload: { version: log.version } });
    assert.equal(response.statusCode, 404, 'a Traveller cannot even see someone else\'s log');
  });

  it('publishes an imported log that waits for review, keeping the sheet\'s values', async () => {
    const { test, call, act } = await world();
    const admin = await setupAdmin(test);
    const text = GOLDEN_CSV.toString('utf8').split('\r\n').slice(0, 5).join('\r\n').replaceAll('\r\nY,', '\r\n,');
    const { multipart } = await import('./helpers');
    const form = multipart({ action: 'import' }, [{ name: 'file', fileName: 'p.csv', contentType: 'text/csv', data: Buffer.from(text) }]);
    const imported = await test.app.inject({ method: 'POST', url: '/api/admin/import', payload: form.payload, headers: { ...form.headers, ...CSRF, cookie: admin } });
    assert.equal(imported.json().counts.submitted, 3);
    const queue = (await call('arch', 'GET', '/api/member/logs?scope=queue')).json().items as (Log & { imported: boolean; region: string })[];
    assert.equal(queue.length, 3);
    assert.ok(queue.every((log) => log.imported && log.authorName === null));
    const linannaq = queue.find((log) => log.region === ' Linannaq Terminus')!;
    assert.ok(linannaq, 'values stay verbatim, leading spaces included');
    assert.equal((await act('arch', linannaq, 'publish')).statusCode, 200);
    assert.match(await csv(test), /, Linannaq Terminus,/);
  });

  it('audits status changes and edits by ID, status and changed field names, never the text or the note (LOG-14)', async () => {
    const { test, create, act, ok, call } = await world();
    let log = await create('tess');
    log = await ok(await call('tess', 'PUT', `/api/member/logs/${log.id}`, { version: log.version, ...complete({ body: 'A secret body text.' }) }));
    log = await ok(await act('tess', log, 'submit'));
    await act('arch', log, 'request-changes', { note: 'A secret review note.' });
    const entries = test.context.logs.listAudit({}, 100).items.filter((entry) => entry.targetType === 'log');
    const update = entries.find((entry) => entry.action === 'replaceLog')!;
    assert.deepEqual(update.details, { status: 'draft', changed: ['body'] });
    assert.equal(update.actorType, 'member');
    assert.equal(update.actor, 'tess');
    const review = entries.find((entry) => entry.action === 'requestLogChanges')!;
    assert.deepEqual(review.details, { status: 'changes_requested', noted: true });
    const dump = JSON.stringify(test.context.logs.db.prepare('SELECT * FROM audit_log').all());
    for (const secret of ['A secret body text.', 'A secret review note.', 'HTF Alba Research Academy']) assert.equal(dump.includes(secret), false, secret);
  });

  it('needs a member session and the CSRF header (MEM-5, SEC-5)', async () => {
    const { test, create } = await world();
    const log = await create('tess');
    assert.equal((await test.app.inject({ method: 'GET', url: `/api/member/logs/${log.id}` })).statusCode, 401);
    const admin = await setupAdmin(test);
    assert.equal((await test.app.inject({ method: 'GET', url: '/api/member/logs', headers: { cookie: admin } })).statusCode, 401, 'the Admin cookie is no member session');
  });
});

describe('duplicate-log notices (#19)', () => {
  type Notice = { field: string; code: string; params?: { title?: string } };
  const duplicates = (notices: Notice[]) => notices.filter((notice) => notice.code.startsWith('duplicate_')).map((notice) => [notice.field, notice.code, notice.params?.title]);

  it('notes another log with the same title, or the same start date and system, without stopping the save', async () => {
    const { call, create, act, ok } = await world();
    const published = await create('tess', complete({ title: 'HTF Alba Research Academy', system: 'AGT Momusthandi HTF' }));
    await ok(await act('arch', await ok(await act('tess', published, 'submit')), 'publish'));

    const sameTitle = await call('ola', 'POST', '/api/member/logs', complete({ title: '  htf alba research ACADEMY ', startDate: '2025-01-01' }));
    assert.equal(sameTitle.statusCode, 201, 'a notice never blocks the save');
    assert.deepEqual(duplicates(sameTitle.json().notices), [['title', 'duplicate_title', 'HTF Alba Research Academy']]);
    assert.match(sameTitle.json().notices.find((notice: Notice) => notice.code === 'duplicate_title').message, /same as another log’s, “HTF Alba Research Academy”/);

    const sameDateAndSystem = await call('ola', 'POST', '/api/member/logs', complete({ title: 'Academy opening day', system: ' agt momusthandi htf ' }));
    assert.deepEqual(duplicates(sameDateAndSystem.json().notices), [['startDate', 'duplicate_date_system', 'HTF Alba Research Academy']]);

    // A different date, or no system, is no match; a log never matches itself, nor its own revision.
    const other = await call('ola', 'POST', '/api/member/logs', complete({ title: 'Another event', startDate: '2026-06-21', system: 'AGT Momusthandi HTF' }));
    assert.deepEqual(duplicates(other.json().notices), []);
    const noSystem = await call('ola', 'POST', '/api/member/logs', complete({ title: 'Another event 2', system: '' }));
    assert.deepEqual(duplicates(noSystem.json().notices), []);
    const current = (await call('tess', 'GET', `/api/member/logs/${published.id}`)).json() as Log;
    const revised = await call('tess', 'PUT', `/api/member/logs/${published.id}/revision`, {
      version: current.version, ...complete({ title: 'HTF Alba Research Academy', system: 'AGT Momusthandi HTF', body: 'Revised text.' }),
    });
    assert.equal(revised.statusCode, 200, revised.body);
    assert.deepEqual(duplicates(revised.json().notices), []);
  });

  it('compares only with logs the writer may see, so a notice never reveals someone else\'s draft or review', async () => {
    const { call, create, act, ok } = await world();
    const hidden = await create('ola', complete({ title: 'Secret Expedition Plan', system: 'Hidden System' }));

    // Another member's draft: nobody else is told about it, Archivists included.
    for (const who of ['tess', 'arch'] as const) {
      const response = await call(who, 'POST', '/api/member/logs', complete({ title: 'secret expedition plan', system: 'Hidden System' }));
      assert.deepEqual(duplicates(response.json().notices), [], who);
      // The probe is a draft of its own, which would rightly match its author's later saves: remove it.
      const probe = response.json().log as Log;
      assert.equal((await call(who, 'DELETE', `/api/member/logs/${probe.id}?version=${probe.version}`)).statusCode, 204);
    }
    // In review: Archivists see it, other Travellers still do not; its author always does.
    await ok(await act('ola', hidden, 'submit'));
    const forArchivist = await call('arch', 'POST', '/api/member/logs', complete({ title: 'Secret Expedition Plan' }));
    assert.deepEqual(duplicates(forArchivist.json().notices), [['title', 'duplicate_title', 'Secret Expedition Plan']]);
    const forTraveller = await call('tess', 'POST', '/api/member/logs', complete({ title: 'Secret Expedition Plan' }));
    assert.deepEqual(duplicates(forTraveller.json().notices), []);
    const forAuthor = await call('ola', 'POST', '/api/member/logs', complete({ title: 'Secret Expedition Plan' }));
    assert.deepEqual(duplicates(forAuthor.json().notices), [['title', 'duplicate_title', 'Secret Expedition Plan']]);
  });
});
