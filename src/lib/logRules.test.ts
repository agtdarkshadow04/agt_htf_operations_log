import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOG_STATUSES, allowedLogActions, canSeeLog, canSetReportingTraveller, isManager } from './logRules';
import type { LogStatus, LogViewer } from './logRules';

const author: LogViewer = { kind: 'member', id: 'a', role: 'Traveller' };
const otherTraveller: LogViewer = { kind: 'member', id: 'b', role: 'Traveller' };
const archivist: LogViewer = { kind: 'member', id: 'c', role: 'Archivist' };
const archivistAuthor: LogViewer = { kind: 'member', id: 'a', role: 'Archivist' };
const manager: LogViewer = { kind: 'member', id: 'm', role: 'Manager' };
const managerAuthor: LogViewer = { kind: 'member', id: 'a', role: 'Manager' };
const admin: LogViewer = { kind: 'admin' };
const log = (status: LogStatus) => ({ status, authorId: 'a' });

describe('log rules (#9): role × action × status', () => {
  it('gives the author edit, submit, withdraw and delete until publication', () => {
    const expected: Record<LogStatus, string[]> = {
      draft: ['edit', 'submit', 'delete'],
      submitted: ['edit', 'withdraw', 'delete'],
      changes_requested: ['edit', 'submit', 'delete'],
      rejected: ['edit', 'submit', 'delete'],
      published: ['revise'],
      unpublished: [],
    };
    for (const status of LOG_STATUSES) assert.deepEqual(allowedLogActions(author, log(status)), expected[status], status);
  });

  it('gives Archivists and the Admin the review actions, never on another member\'s draft', () => {
    const expected: Record<LogStatus, string[]> = {
      draft: [],
      submitted: ['edit', 'publish', 'requestChanges', 'reject', 'delete'],
      changes_requested: ['edit', 'reject', 'delete'],
      published: ['unpublish', 'delete', 'revise'],
      rejected: ['edit', 'delete'],
      unpublished: ['edit', 'publish', 'delete'],
    };
    for (const viewer of [archivist, admin]) {
      for (const status of LOG_STATUSES) assert.deepEqual(allowedLogActions(viewer, log(status)), expected[status], `${viewer.kind} ${status}`);
    }
    assert.equal(canSeeLog(archivist, log('draft')), false);
  });

  it('lets an Archivist publish their own log, and gives other Travellers nothing', () => {
    assert.deepEqual(allowedLogActions(archivistAuthor, log('submitted')), ['edit', 'withdraw', 'publish', 'requestChanges', 'reject', 'delete']);
    assert.deepEqual(allowedLogActions(archivistAuthor, log('draft')), ['edit', 'submit', 'delete']);
    for (const status of LOG_STATUSES) {
      assert.deepEqual(allowedLogActions(otherTraveller, log(status)), [], status);
      assert.equal(canSeeLog(otherTraveller, log(status)), false);
    }
    assert.deepEqual(allowedLogActions(archivist, { status: 'submitted', authorId: null }), ['edit', 'publish', 'requestChanges', 'reject', 'delete'], 'imported logs');
  });

  it('lets only Archivists and the Admin set the Reporting Traveller', () => {
    assert.equal(canSetReportingTraveller(author), false);
    assert.equal(canSetReportingTraveller(archivist), true);
    assert.equal(canSetReportingTraveller(admin), true);
  });
});

describe('Manager rules (#44): an Archivist who also edits published logs directly', () => {
  const open = { status: 'submitted' as const, authorType: 'member' as const, authorId: 'c' };

  it('gives Managers every Archivist action, and Edit on a published log without an open revision', () => {
    const expected: Record<LogStatus, string[]> = {
      draft: [],
      submitted: ['edit', 'publish', 'requestChanges', 'reject', 'delete'],
      changes_requested: ['edit', 'reject', 'delete'],
      published: ['edit', 'unpublish', 'delete', 'revise'],
      rejected: ['edit', 'delete'],
      unpublished: ['edit', 'publish', 'delete'],
    };
    for (const status of LOG_STATUSES) assert.deepEqual(allowedLogActions(manager, log(status)), expected[status], status);
    assert.deepEqual(allowedLogActions(manager, { status: 'published', authorId: null }), expected.published, 'imported logs');
    assert.deepEqual(allowedLogActions(managerAuthor, log('published')), expected.published, 'their own published log');
    assert.deepEqual(allowedLogActions(managerAuthor, log('draft')), ['edit', 'submit', 'delete'], 'their own draft');
  });

  it('decides an open revision before editing: no Edit while one is open', () => {
    assert.deepEqual(allowedLogActions(manager, log('published'), open), ['unpublish', 'delete', 'revise', 'acceptRevision', 'requestRevisionChanges', 'rejectRevision']);
  });

  it('keeps other members\' drafts private and never makes the Admin or an Archivist a Manager', () => {
    assert.equal(canSeeLog(manager, log('draft')), false);
    assert.equal(isManager(manager), true);
    for (const viewer of [admin, archivist, author]) {
      assert.equal(isManager(viewer), false);
      assert.equal(allowedLogActions(viewer, log('published')).includes('edit'), false);
    }
  });
});

describe('revision rules (#9): one open revision per published log', () => {
  const published = log('published');
  const byAuthor = { status: 'submitted' as const, authorType: 'member' as const, authorId: 'a' };
  const byArchivist = { status: 'submitted' as const, authorType: 'member' as const, authorId: 'c' };

  it('lets the log\'s author propose, edit and withdraw their own revision, never review it', () => {
    assert.deepEqual(allowedLogActions(author, published, byAuthor), ['revise', 'withdrawRevision']);
    assert.deepEqual(allowedLogActions(author, published, { ...byAuthor, status: 'changes_requested' }), ['revise', 'withdrawRevision']);
    assert.deepEqual(allowedLogActions(author, published, byArchivist), [], 'someone else\'s open revision blocks the author');
    assert.deepEqual(allowedLogActions(author, published, { ...byArchivist, status: 'accepted' }), ['revise'], 'a closed revision does not');
  });

  it('lets Archivists and the Admin review an open revision, and accept their own', () => {
    for (const viewer of [archivist, admin]) {
      assert.deepEqual(allowedLogActions(viewer, published, byAuthor), ['unpublish', 'delete', 'revise', 'acceptRevision', 'requestRevisionChanges', 'rejectRevision']);
      assert.deepEqual(allowedLogActions(viewer, published, { ...byAuthor, status: 'changes_requested' }), ['unpublish', 'delete', 'revise', 'rejectRevision']);
    }
    assert.deepEqual(allowedLogActions(archivist, published, byArchivist),
      ['unpublish', 'delete', 'revise', 'withdrawRevision', 'acceptRevision', 'requestRevisionChanges', 'rejectRevision']);
    assert.deepEqual(allowedLogActions(admin, published, { status: 'submitted', authorType: 'admin', authorId: null }),
      ['unpublish', 'delete', 'revise', 'withdrawRevision', 'acceptRevision', 'requestRevisionChanges', 'rejectRevision']);
  });

  it('offers no revision on logs that are not published, nor to other Travellers', () => {
    for (const status of LOG_STATUSES.filter((value) => value !== 'published')) {
      assert.equal(allowedLogActions(archivist, log(status), byAuthor).some((action) => action.toLowerCase().includes('revis')), false, status);
    }
    assert.deepEqual(allowedLogActions(otherTraveller, published, null), []);
  });
});
