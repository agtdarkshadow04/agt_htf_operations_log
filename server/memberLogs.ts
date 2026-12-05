/**
 * Writing and review (#9, docs/PLAN.md §3, §6.1 items 3–4): drafts, submission, withdrawal and deletion by authors;
 * publishing, requesting changes, rejecting, unpublishing and deleting by Archivists (and the Admin, who reviews like
 * one). Every change carries the log's `version` (`409 conflict` otherwise) and is recorded in its history.
 */
import type { AdminMember } from '../src/lib/api';
import { fieldError } from '../src/lib/errors';
import type { FieldError } from '../src/lib/errors';
import { MAX_NOTE_LENGTH, allowedLogActions, canSeeLog, canSetReportingTraveller, isManager, isReviewer } from '../src/lib/logRules';
import type { LogActionName, LogStatus, LogViewer } from '../src/lib/logRules';
import type { LogFilters } from '../src/lib/logSearch';
import { parseUploadUrl } from '../src/lib/uploads';
import { isUuidV4, validateLogInput } from '../src/lib/validation';
import type { LogInput } from '../src/lib/validation';
import type { AppContext } from './context';
import { queueAnnouncement } from './discord';
import { HttpError } from './http';
import * as repo from './repository';
import type { LogAction, LogContent, LogEvent, MemberLogPosition, MemberLogRecord } from './repository';

/** Who acts: a member, or the Admin (#9, the Admin's Logs tab). */
export type LogActor = { kind: 'member'; member: AdminMember } | { kind: 'admin'; username: string };

/** A log's open revision, as its author and Archivists see it (#9). */
export interface RevisionView {
  id: string;
  status: 'submitted' | 'changes_requested';
  version: number;
  authorName: string;
  content: LogContent;
  submittedAt: string;
  updatedAt: string;
}

/** A log with its history, its open revision and the actions its viewer may take. */
export interface MemberLog extends MemberLogRecord {
  events: LogEvent[];
  revision: RevisionView | null;
  actions: LogActionName[];
}

const viewerOf = (actor: LogActor): LogViewer =>
  (actor.kind === 'admin' ? { kind: 'admin' } : { kind: 'member', id: actor.member.id, role: actor.member.role });

const eventActor = (actor: LogActor) => (actor.kind === 'admin'
  ? { actorType: 'admin' as const, actorId: null, actorName: actor.username }
  : { actorType: 'member' as const, actorId: actor.member.id, actorName: actor.member.displayName });

const notFound = () => new HttpError(404, 'not_found', 'Log not found.');
const conflict = () => new HttpError(409, 'conflict', 'The log was changed meanwhile. Reload it and try again.');
const forbidden = () => new HttpError(403, 'forbidden', 'You may not do this with this log.');

function validation(errors: FieldError[]): never {
  throw new HttpError(400, 'validation_failed', errors[0].message, errors);
}

/** The stored content of a log as validator input. */
const asInput = (log: LogContent): Record<string, unknown> => ({ ...log, links: [...log.links], images: log.images.map((image) => ({ ...image })) });

const toContent = (input: LogInput): LogContent => ({ ...input, images: input.images.map((image) => ({ ...image })) });

/** API-8: member log list cursors, opaque to clients. */
export const encodeMemberLogCursor = (position: MemberLogPosition) => Buffer.from(JSON.stringify([position.at, position.id])).toString('base64url');

export function decodeMemberLogCursor(cursor: string): MemberLogPosition | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'string' && isUuidV4(value[1])) {
      return { at: value[0], id: value[1] };
    }
  } catch {
    // An unreadable cursor is a wrong one.
  }
  return null;
}

export class LogService {
  constructor(private readonly context: AppContext) {}

  private get db() {
    return this.context.db;
  }

  private view(actor: LogActor, record: MemberLogRecord): MemberLog {
    const open = record.status === 'published' ? repo.getOpenRevision(this.db, record.id) : null;
    const revision = open && (open.status === 'submitted' || open.status === 'changes_requested') ? {
      id: open.id, status: open.status, version: open.version, authorName: open.authorName, content: open.content,
      submittedAt: open.submittedAt, updatedAt: open.updatedAt,
    } : null;
    return { ...record, events: repo.listLogEvents(this.db, record.id), revision, actions: allowedLogActions(viewerOf(actor), record, open) };
  }

  /** The log, if the actor may see it; `404` otherwise, so other members' logs stay unknown. */
  private load(actor: LogActor, id: string): MemberLogRecord {
    const record = isUuidV4(id) ? repo.getMemberLog(this.db, id.toLowerCase()) : null;
    if (!record || !canSeeLog(viewerOf(actor), record)) throw notFound();
    return record;
  }

  /** Loads the log and checks the version and that the action is allowed in its status. */
  private loadFor(actor: LogActor, id: string, version: number, action: LogActionName): MemberLogRecord {
    const record = this.load(actor, id);
    if (record.version !== version) throw conflict();
    const open = record.status === 'published' ? repo.getOpenRevision(this.db, record.id) : null;
    if (!allowedLogActions(viewerOf(actor), record, open).includes(action)) throw forbidden();
    return record;
  }

  /** The log and its open revision at the revision's `version`, if the action on it is allowed. */
  private loadRevision(actor: LogActor, id: string, revisionVersion: number, action: LogActionName): { record: MemberLogRecord; revision: repo.RevisionRecord } {
    const record = this.load(actor, id);
    const revision = record.status === 'published' ? repo.getOpenRevision(this.db, record.id) : null;
    if (!revision) throw notFound();
    if (revision.version !== revisionVersion) throw conflict();
    if (!allowedLogActions(viewerOf(actor), record, revision).includes(action)) throw forbidden();
    return { record, revision };
  }

  get(actor: LogActor, id: string): MemberLog {
    return this.view(actor, this.load(actor, id));
  }

  list(actor: LogActor & { kind: 'member' }, scope: 'mine' | 'queue', query: { limit?: number; cursor?: string }) {
    if (scope === 'queue' && !canSetReportingTraveller(viewerOf(actor))) throw forbidden();
    const after = query.cursor === undefined ? null : decodeMemberLogCursor(query.cursor);
    if (query.cursor !== undefined && after === null) throw new HttpError(400, 'invalid_request', 'The cursor is invalid.');
    const page = repo.listMemberLogs(this.db, scope === 'mine' ? { scope, authorId: actor.member.id } : { scope }, { limit: query.limit ?? 50, after });
    return { items: page.items.map((record) => this.view(actor, record)), nextCursor: page.next ? encodeMemberLogCursor(page.next) : null };
  }

  /** The Admin's Logs tab (#9): every log but drafts, last changed first, optionally of one status, with the counts. */
  listForAdmin(actor: LogActor & { kind: 'admin' }, status: LogStatus | null, query: { limit?: number; cursor?: string }) {
    const after = query.cursor === undefined ? null : decodeMemberLogCursor(query.cursor);
    if (query.cursor !== undefined && after === null) throw new HttpError(400, 'invalid_request', 'The cursor is invalid.');
    if (status === 'draft') throw forbidden();
    const page = repo.listAdminLogs(this.db, { status }, { limit: query.limit ?? 50, after });
    return {
      items: page.items.map((record) => this.view(actor, record)),
      nextCursor: page.next ? encodeMemberLogCursor(page.next) : null,
      counts: repo.logStatusCounts(this.db),
    };
  }

  /** The Manage page (#44): every log but other members' drafts, filtered like the feed, optionally of one status. */
  listManaged(actor: LogActor & { kind: 'member' }, status: LogStatus | null, filters: LogFilters, query: { limit?: number; cursor?: string }) {
    if (!isManager(viewerOf(actor))) throw forbidden();
    const after = query.cursor === undefined ? null : decodeMemberLogCursor(query.cursor);
    if (query.cursor !== undefined && after === null) throw new HttpError(400, 'invalid_request', 'The cursor is invalid.');
    const page = repo.listManagedLogs(this.db, { viewerId: actor.member.id, status, filters }, { limit: query.limit ?? 50, after });
    return {
      items: page.items.map((record) => this.view(actor, record)),
      nextCursor: page.next ? encodeMemberLogCursor(page.next) : null,
      total: page.total,
    };
  }

  /** The Manage page's search suggestions (#44): the names and places of every log the Manager may list. */
  managedFacets(actor: LogActor & { kind: 'member' }): repo.LogFacets {
    if (!isManager(viewerOf(actor))) throw forbidden();
    return repo.managedLogFacets(this.db, actor.member.id);
  }

  /** The header badges: the member's logs waiting for them, and, for Archivists, the review queue (#9). */
  counts(member: AdminMember): { changesRequested: number; review: number | null } {
    const counts = repo.memberLogCounts(this.db, member.id);
    return { changesRequested: counts.changesRequested, review: canSetReportingTraveller({ kind: 'member', id: member.id, role: member.role }) ? counts.submitted : null };
  }

  /**
   * Checks a log's content. A draft may leave its title, text, significance, event type and Reporting Traveller empty;
   * anything else must be complete. A Traveller's logs carry their own Traveller name (docs/PLAN.md §3).
   */
  private content(actor: LogActor, raw: Record<string, unknown>, draft: boolean, current?: MemberLogRecord): { content: LogContent; notices: FieldError[] } {
    const input = { ...raw };
    if (!canSetReportingTraveller(viewerOf(actor))) {
      // A Traveller cannot change the name: their own, or the one an Archivist already set on their log.
      input.reportingTraveller = current?.reportingTraveller || (actor.kind === 'member' ? actor.member.displayName : '');
    }
    const result = validateLogInput(input, { draft });
    if (!result.ok) validation(result.errors);
    this.checkUploads(actor, result.value.images, current);
    return { content: toContent(result.value), notices: [...result.notices, ...this.duplicateNotices(actor, result.value, current)] };
  }

  /**
   * Non-blocking notices when another log the actor may see looks like the same event (#19): the same title, or the
   * same start date and system. They catch double submissions, as the form era had; saving goes ahead either way.
   */
  private duplicateNotices(actor: LogActor, log: { title: string; startDate: string; system: string }, current?: MemberLogRecord): FieldError[] {
    const viewer = viewerOf(actor);
    const similar = repo.similarLogs(this.db, { id: current?.id ?? null, ...log }, {
      memberId: viewer.kind === 'member' ? viewer.id : null, reviewer: isReviewer(viewer),
    });
    return [
      ...(similar.sameTitle ? [fieldError('title', 'duplicate_title', 'The title', { title: similar.sameTitle.title })] : []),
      ...(similar.sameDateAndSystem ? [fieldError('startDate', 'duplicate_date_system', 'The start date', { title: similar.sameDateAndSystem.title })] : []),
    ];
  }

  /**
   * An image that points at an upload (#10) must name a stored upload of the right type that the actor uploaded, or one
   * the log already shows or its open revision carries (an Archivist keeps the author's images when editing).
   */
  private checkUploads(actor: LogActor, images: { url: string }[], current?: MemberLogRecord): void {
    let onLog: Set<string> | null = null;
    const errors = images.flatMap((image, index) => {
      const ref = parseUploadUrl(image.url);
      if (!ref) return [];
      const upload = repo.getUpload(this.db, ref.id);
      onLog ??= current ? repo.logUploadIds(this.db, current.id) : new Set();
      const ownUpload = actor.kind === 'member' && upload?.ownerId === actor.member.id;
      if (upload && upload.extension === ref.extension && (ownUpload || onLog.has(upload.id))) return [];
      return [fieldError(`images.${index}.url`, 'invalid_upload', 'This image')];
    });
    if (errors.length > 0) validation(errors);
  }

  /** Every check of a complete log, before it is submitted or published. */
  private complete(record: MemberLogRecord): void {
    const result = validateLogInput(asInput(record));
    if (!result.ok) validation(result.errors);
  }

  /** A new draft of the actor's own (`201`). */
  create(actor: LogActor & { kind: 'member' }, raw: Record<string, unknown>): { log: MemberLog; notices: FieldError[] } {
    const { content, notices } = this.content(actor, raw, true);
    const id = this.db.transaction(() => {
      const created = repo.insertLog(this.db, {
        ...content, status: 'draft', sortKey: null, submittedAt: null, publishedAt: null, authorId: actor.member.id,
      });
      repo.insertLogEvent(this.db, created, { ...eventActor(actor), action: 'created' });
      return created;
    })();
    return { log: this.get(actor, id), notices };
  }

  /**
   * Replaces a log's content at `version`. An edit by someone other than the author is recorded in the history, and so
   * is every edit of a published log: only a Manager makes one (#44), in place, keeping its place in the CSV. While the
   * published log has an open revision, a Manager decides on it first (`409 revision_open`), so no proposed change is
   * silently lost.
   */
  update(actor: LogActor, id: string, version: number, raw: Record<string, unknown>): { log: MemberLog; notices: FieldError[]; changed: string[] } {
    const seen = this.load(actor, id);
    if (seen.status === 'published' && isManager(viewerOf(actor)) && seen.version === version && repo.getOpenRevision(this.db, seen.id)) {
      throw new HttpError(409, 'revision_open', 'This log has an open revision. Accept or reject it before editing the log.');
    }
    const record = this.loadFor(actor, id, version, 'edit');
    const { content, notices } = this.content(actor, raw, record.status === 'draft', record);
    const changed = (Object.keys(content) as (keyof LogContent)[])
      .filter((key) => JSON.stringify(content[key]) !== JSON.stringify(record[key]));
    this.db.transaction(() => {
      if (!repo.updateLogContent(this.db, record.id, version, content)) throw conflict();
      const byAuthor = actor.kind === 'member' && actor.member.id === record.authorId;
      if ((!byAuthor || record.status === 'published') && changed.length > 0) repo.insertLogEvent(this.db, record.id, { ...eventActor(actor), action: 'edited' });
    })();
    return { log: this.get(actor, record.id), notices, changed };
  }

  /** A status change at `version`, with its event. */
  private transition(actor: LogActor, id: string, version: number, action: LogActionName, change: (record: MemberLogRecord) => {
    status: LogStatus; event: LogAction; note?: string; sortKey?: number | null; submittedAt?: string | null; publishedAt?: string | null;
  }, inside?: (record: MemberLogRecord) => void): MemberLog {
    const record = this.loadFor(actor, id, version, action);
    const next = change(record);
    this.db.transaction(() => {
      const { event, note, ...fields } = next;
      if (!repo.updateLogStatus(this.db, record.id, version, fields)) throw conflict();
      repo.insertLogEvent(this.db, record.id, { ...eventActor(actor), action: event, note });
      inside?.(record);
    })();
    return this.get(actor, record.id);
  }

  /** Submits a log for review: its first submission gives it its place in the published CSV (`sort_key`, §5). */
  submit(actor: LogActor, id: string, version: number): MemberLog {
    return this.transition(actor, id, version, 'submit', (record) => {
      this.complete(record);
      return {
        status: 'submitted',
        event: record.status === 'draft' && record.submittedAt === null ? 'submitted' : 'resubmitted',
        sortKey: record.sortKey ?? repo.nextSortKey(this.db),
        submittedAt: new Date().toISOString(),
      };
    });
  }

  withdraw(actor: LogActor, id: string, version: number): MemberLog {
    return this.transition(actor, id, version, 'withdraw', () => ({ status: 'draft', event: 'withdrawn' }));
  }

  /**
   * Publishes a log. Its first publication queues its Discord announcement in the same transaction when `notify` is on
   * and announcements are available (#36); publishing it again never announces it twice.
   */
  publish(actor: LogActor, id: string, version: number, notify = true): { log: MemberLog; announcementQueued: boolean } {
    let announcementQueued = false;
    let first = false;
    const log = this.transition(actor, id, version, 'publish', (record) => {
      this.complete(record);
      first = repo.isFirstPublication(this.db, record.id);
      return { status: 'published', event: 'published', sortKey: record.sortKey ?? repo.nextSortKey(this.db), publishedAt: new Date().toISOString() };
    }, (record) => {
      if (first) announcementQueued = queueAnnouncement(this.context, this.db, record.id, notify);
    });
    return { log, announcementQueued };
  }

  requestChanges(actor: LogActor, id: string, version: number, note: string): MemberLog {
    const text = checkNote(note, true);
    return this.transition(actor, id, version, 'requestChanges', () => ({ status: 'changes_requested', event: 'changes_requested', note: text }));
  }

  reject(actor: LogActor, id: string, version: number, note: string): MemberLog {
    const text = checkNote(note, false);
    return this.transition(actor, id, version, 'reject', () => ({ status: 'rejected', event: 'rejected', note: text }));
  }

  /** Takes a log off the feed and the CSV; an open revision is closed with it (an unpublished log is edited directly). */
  unpublish(actor: LogActor, id: string, version: number, note: string): MemberLog {
    const text = checkNote(note, false);
    return this.db.transaction(() => {
      const open = isUuidV4(id) ? repo.getOpenRevision(this.db, id.toLowerCase()) : null;
      const log = this.transition(actor, id, version, 'unpublish', () => ({ status: 'unpublished', event: 'unpublished', note: text }));
      if (open) {
        repo.updateRevisionStatus(this.db, open.id, open.version, 'rejected');
        repo.insertLogEvent(this.db, log.id, { ...eventActor(actor), action: 'revision_rejected' });
      }
      return this.get(actor, log.id);
    })();
  }

  // ------------------------------------------------------------- revisions of published logs (#9)

  /**
   * Proposes a change to a published log, or replaces the open revision (one per log; changing it after changes were
   * requested submits it again). The published text stays live until an Archivist accepts it. `revisionVersion` is
   * required while a revision is open.
   */
  revise(actor: LogActor, id: string, version: number, revisionVersion: number | undefined, raw: Record<string, unknown>): { log: MemberLog; notices: FieldError[]; changed: string[] } {
    const record = this.loadFor(actor, id, version, 'revise');
    const open = repo.getOpenRevision(this.db, record.id);
    const { content, notices } = this.content(actor, raw, false, record);
    const changed = (Object.keys(content) as (keyof LogContent)[]).filter((key) => JSON.stringify(content[key]) !== JSON.stringify(record[key]));
    if (changed.length === 0) validation([fieldError('revision', 'unchanged', 'The revision')]);
    this.db.transaction(() => {
      if (open) {
        if (open.version !== revisionVersion) throw conflict();
        if (!repo.updateRevisionContent(this.db, open.id, open.version, content, record.version)) throw conflict();
        if (open.status === 'changes_requested') repo.insertLogEvent(this.db, record.id, { ...eventActor(actor), action: 'revision_submitted' });
      } else {
        const author = actor.kind === 'admin'
          ? { authorType: 'admin' as const, authorId: null, authorName: actor.username }
          : { authorType: 'member' as const, authorId: actor.member.id, authorName: actor.member.displayName };
        repo.insertRevision(this.db, { logId: record.id, ...author, content, baseVersion: record.version });
        repo.insertLogEvent(this.db, record.id, { ...eventActor(actor), action: 'revision_submitted' });
      }
    })();
    return { log: this.get(actor, record.id), notices, changed };
  }

  /** Applies the open revision to the published log: its content changes, its place in the CSV stays. */
  acceptRevision(actor: LogActor, id: string, revisionVersion: number): MemberLog {
    const { record, revision } = this.loadRevision(actor, id, revisionVersion, 'acceptRevision');
    this.db.transaction(() => {
      if (!repo.updateLogContent(this.db, record.id, record.version, revision.content)) throw conflict();
      if (!repo.updateRevisionStatus(this.db, revision.id, revision.version, 'accepted')) throw conflict();
      repo.insertLogEvent(this.db, record.id, { ...eventActor(actor), action: 'revision_accepted' });
    })();
    return this.get(actor, record.id);
  }

  requestRevisionChanges(actor: LogActor, id: string, revisionVersion: number, note: string): MemberLog {
    const text = checkNote(note, true);
    return this.closeOrReturnRevision(actor, id, revisionVersion, 'requestRevisionChanges', 'changes_requested', 'revision_changes_requested', text);
  }

  rejectRevision(actor: LogActor, id: string, revisionVersion: number, note: string): MemberLog {
    const text = checkNote(note, false);
    return this.closeOrReturnRevision(actor, id, revisionVersion, 'rejectRevision', 'rejected', 'revision_rejected', text);
  }

  /** The revision's author takes it back; the published log stays as it is. */
  withdrawRevision(actor: LogActor, id: string, revisionVersion: number): MemberLog {
    const { record, revision } = this.loadRevision(actor, id, revisionVersion, 'withdrawRevision');
    this.db.transaction(() => {
      if (!repo.deleteRevision(this.db, revision.id, revision.version)) throw conflict();
      repo.insertLogEvent(this.db, record.id, { ...eventActor(actor), action: 'revision_withdrawn' });
    })();
    return this.get(actor, record.id);
  }

  private closeOrReturnRevision(actor: LogActor, id: string, revisionVersion: number, action: LogActionName, status: 'changes_requested' | 'rejected', event: LogAction, note: string): MemberLog {
    const { record, revision } = this.loadRevision(actor, id, revisionVersion, action);
    this.db.transaction(() => {
      if (!repo.updateRevisionStatus(this.db, revision.id, revision.version, status)) throw conflict();
      repo.insertLogEvent(this.db, record.id, { ...eventActor(actor), action: event, note });
    })();
    return this.get(actor, record.id);
  }

  /** Deletes a log at `version`, with its history. */
  delete(actor: LogActor, id: string, version: number): MemberLogRecord {
    const record = this.loadFor(actor, id, version, 'delete');
    if (!repo.deleteLog(this.db, record.id, version)) throw conflict();
    return record;
  }
}

/** A review note: trimmed, at most 2,000 characters; required when changes are requested. */
function checkNote(note: string, required: boolean): string {
  const text = note.trim();
  if (required && !text) validation([fieldError('note', 'required', 'The note')]);
  if ([...text].length > MAX_NOTE_LENGTH) validation([fieldError('note', 'too_long', 'The note', { max: MAX_NOTE_LENGTH })]);
  return text;
}
