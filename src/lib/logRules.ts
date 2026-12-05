/**
 * Who may do what with an operations log (#9, docs/PLAN.md §3). The server enforces these rules; the UI uses them only
 * to offer the allowed actions (hiding a control is never access control, MEM-1).
 */
import type { MemberRole } from './api';
import { roleAtLeast } from './api';

export const LOG_STATUSES = ['draft', 'submitted', 'changes_requested', 'published', 'rejected', 'unpublished'] as const;
export type LogStatus = (typeof LOG_STATUSES)[number];

export const LOG_ACTIONS = [
  'edit', 'submit', 'withdraw', 'publish', 'requestChanges', 'reject', 'unpublish', 'delete',
  // Revisions of a published log (#9).
  'revise', 'withdrawRevision', 'acceptRevision', 'requestRevisionChanges', 'rejectRevision',
] as const;
export type LogActionName = (typeof LOG_ACTIONS)[number];

/** Who is looking: a member with their role, or the installation Admin (who reviews like an Archivist). */
export type LogViewer = { kind: 'member'; id: string; role: MemberRole } | { kind: 'admin' };

/** A revision's status: open while `submitted` or `changes_requested`. */
export type RevisionStatus = 'submitted' | 'changes_requested' | 'accepted' | 'rejected';

/** The open revision of a published log, as far as the rules need it. */
export interface RevisionRef { status: RevisionStatus; authorType: 'member' | 'admin'; authorId: string | null }

const isOpen = (revision: RevisionRef | null | undefined): revision is RevisionRef =>
  revision !== null && revision !== undefined && (revision.status === 'submitted' || revision.status === 'changes_requested');

const isRevisionAuthor = (viewer: LogViewer, revision: RevisionRef) =>
  (viewer.kind === 'admin' ? revision.authorType === 'admin' : revision.authorType === 'member' && revision.authorId === viewer.id);

/** Statuses an author still works on: not yet published. */
const AUTHOR_OPEN: readonly LogStatus[] = ['draft', 'submitted', 'changes_requested', 'rejected'];

/** Managers (#44): Archivists who also edit any log directly, published logs included. Never the Admin. */
export const isManager = (viewer: LogViewer) => viewer.kind === 'member' && roleAtLeast(viewer.role, 'Manager');

/** Archivists, Managers and the Admin. */
export const isReviewer = (viewer: LogViewer) => viewer.kind === 'admin' || roleAtLeast(viewer.role, 'Archivist');
const isAuthor = (viewer: LogViewer, log: { authorId: string | null }) => viewer.kind === 'member' && log.authorId === viewer.id;

/** A log's author sees it in every status; Archivists and the Admin see every log except other members' drafts. */
export function canSeeLog(viewer: LogViewer, log: { status: LogStatus; authorId: string | null }): boolean {
  return isAuthor(viewer, log) || (isReviewer(viewer) && log.status !== 'draft');
}

/**
 * The actions a viewer may take on a log in its current status:
 * - its author edits, submits, withdraws and deletes it until it is published, and resubmits it after changes were
 *   requested or it was rejected;
 * - Archivists and the Admin edit it while it is reviewed or unpublished, publish it (their own logs too), request
 *   changes, reject, unpublish and delete it.
 * A published log is changed through a revision (`revise` and the revision actions), except by a Manager (#44), who
 * edits it in place once its open revision, if any, is accepted, rejected or withdrawn.
 */
export function allowedLogActions(viewer: LogViewer, log: { status: LogStatus; authorId: string | null }, revision: RevisionRef | null = null): LogActionName[] {
  if (!canSeeLog(viewer, log)) return [];
  const author = isAuthor(viewer, log);
  const reviewer = isReviewer(viewer);
  const { status } = log;
  const allowed = new Set<LogActionName>();
  if (author && AUTHOR_OPEN.includes(status)) allowed.add('edit').add('delete');
  if (author && (status === 'draft' || status === 'changes_requested' || status === 'rejected')) allowed.add('submit');
  if (author && status === 'submitted') allowed.add('withdraw');
  if (reviewer && (status === 'submitted' || status === 'changes_requested' || status === 'rejected' || status === 'unpublished')) allowed.add('edit');
  if (isManager(viewer) && status === 'published' && !isOpen(revision)) allowed.add('edit');
  if (reviewer && (status === 'submitted' || status === 'unpublished')) allowed.add('publish');
  if (reviewer && status === 'submitted') allowed.add('requestChanges');
  if (reviewer && (status === 'submitted' || status === 'changes_requested')) allowed.add('reject');
  if (reviewer && status === 'published') allowed.add('unpublish');
  if (reviewer && status !== 'draft') allowed.add('delete');
  // A published log changes through one open revision at a time: its author and Archivists propose it; the author of
  // the revision withdraws it; Archivists (their own revisions too) accept it, request changes or reject it.
  if (status === 'published' && (author || reviewer)) {
    const open = isOpen(revision) ? revision : null;
    if (!open || isRevisionAuthor(viewer, open) || reviewer) allowed.add('revise');
    if (open && isRevisionAuthor(viewer, open)) allowed.add('withdrawRevision');
    if (open && reviewer && open.status === 'submitted') allowed.add('acceptRevision').add('requestRevisionChanges');
    if (open && reviewer) allowed.add('rejectRevision');
  }
  return LOG_ACTIONS.filter((action) => allowed.has(action));
}

/** Whether the viewer may set any Reporting Traveller: Archivists and the Admin. A Traveller's logs carry their own name. */
export const canSetReportingTraveller = (viewer: LogViewer): boolean => isReviewer(viewer);

/** The longest review note, in code points. */
export const MAX_NOTE_LENGTH = 2000;
