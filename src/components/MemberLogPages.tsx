import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemberLog } from '../lib/api';
import { ApiError } from '../lib/client';
import { errorText, fieldErrorText } from '../lib/errors';
import { LOG_STATUSES, MAX_NOTE_LENGTH } from '../lib/logRules';
import type { LogStatus } from '../lib/logRules';
import { emptyFilters } from '../lib/logSearch';
import type { LogFilters } from '../lib/logSearch';
import { formatLogDate, formatTimestamp, pageHref } from '../lib/logView';
import { deleteLog, listManagedLogs, listMemberLogs, publishLog, reviewRevision, transitionLog, withdrawRevision } from '../lib/memberApi';
import type { LogTransition, RevisionAction } from '../lib/memberApi';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import { ConfirmDialog } from './ConfirmDialog';
import { inAppClick, labelOf } from './LogCard';
import { LogHistory, latestNote } from './LogHistory';
import { LogSearch } from './LogSearch';
import { RevisionDiff } from './RevisionDiff';

interface PageProps {
  translations: Translations;
  locale: string;
  offsetMinutes: number;
  /** Opens the write page for a log. */
  onEdit: (id: string) => void;
  /** Something changed that the header badges count. */
  onChanged: () => void;
  /** A status message from the page that sent the reader here, e.g. after a submission. */
  initialMessage?: string;
  /** Discord announcements are available (#36): a first publication offers **Notify Discord**. */
  discordAvailable?: boolean;
}

/** What an action does: a status change, a deletion, or a step of a revision (#9). */
type ListAction = LogTransition | 'delete' | `revision-${RevisionAction}` | 'revision-withdraw';

/** An action waiting for its confirmation: the destructive and noted ones ask first. */
type Pending = { log: MemberLog; action: ListAction };

const isRevisionAction = (action: ListAction): action is `revision-${RevisionAction}` | 'revision-withdraw' => action.startsWith('revision-');

const REVISION_ACTIONS: Record<string, ListAction> = {
  acceptRevision: 'revision-accept', requestRevisionChanges: 'revision-request-changes', rejectRevision: 'revision-reject', withdrawRevision: 'revision-withdraw',
};

/** The actions a log offers in a list, in the order of `LOG_ACTIONS`, mapped to their API paths. */
const TRANSITIONS: Record<string, LogTransition> = {
  submit: 'submit', withdraw: 'withdraw', publish: 'publish', requestChanges: 'request-changes', reject: 'reject', unpublish: 'unpublish',
};

/**
 * `?page=my-logs` and `?page=review` (#9), and the Managers' `?page=manage` (#44): the same list, with the member's own
 * logs, the review queue, or every log but other members' drafts, searched like the feed and filtered by status.
 */
function LogList({ scope, translations: t, locale, offsetMinutes, onEdit, onChanged, initialMessage = '', discordAvailable = false }: PageProps & { scope: 'mine' | 'queue' | 'manage' }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [logs, setLogs] = useState<MemberLog[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState(initialMessage);
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  const [filters, setFilters] = useState<LogFilters>(emptyFilters);
  const [statusFilter, setStatusFilter] = useState<LogStatus | ''>('');
  const [total, setTotal] = useState<number | null>(null);
  /** The logs whose **Notify Discord** box is unticked (#36); ticked by default. */
  const [quiet, setQuiet] = useState<ReadonlySet<string>>(new Set());
  /** Counts the list's requests, so an answer to an older search or status filter is dropped. */
  const requestRef = useRef(0);
  const status = (log: MemberLog) => (t as Record<string, string>)[`status.${log.status}`] ?? log.status;

  const load = useCallback(async (cursor: string | null) => {
    const request = ++requestRef.current;
    try {
      const page = scope === 'manage' ? await listManagedLogs(statusFilter, filters, cursor) : { ...await listMemberLogs(scope, cursor), total: null };
      if (request !== requestRef.current) return;
      setLogs((current) => (cursor ? [...current, ...page.items] : page.items));
      setNextCursor(page.nextCursor);
      setTotal(page.total);
    } catch (error) {
      if (request === requestRef.current) setProblem(errorText(error, t));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [scope, t, statusFilter, filters]);

  /**
   * Puts a log's new state in the list, or drops it when the list no longer shows it: the queue keeps only logs
   * waiting for review, and a Manage list filtered by status only logs with that status (#44).
   */
  const replace = (updated: MemberLog, keep: boolean) => {
    const drop = !keep || (scope === 'manage' && statusFilter !== '' && updated.status !== statusFilter);
    setLogs((current) => (drop ? current.filter((item) => item.id !== updated.id) : current.map((item) => (item.id === updated.id ? updated : item))));
    if (drop) setTotal((count) => (count === null ? null : Math.max(0, count - 1)));
  };

  useEffect(() => {
    void load(null);
  }, [load]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const run = async (log: MemberLog, action: ListAction, text?: string) => {
    setProblem('');
    setMessage('');
    try {
      if (action === 'delete') {
        await deleteLog(log);
        setLogs((current) => current.filter((item) => item.id !== log.id));
        setTotal((count) => (count === null ? null : Math.max(0, count - 1)));
        setMessage(t.logDeleted);
      } else if (isRevisionAction(action)) {
        const result = action === 'revision-withdraw'
          ? await withdrawRevision(log)
          : await reviewRevision(log, action.slice('revision-'.length) as RevisionAction, action === 'revision-accept' ? undefined : text);
        const waiting = result.log.status === 'submitted' || result.log.revision?.status === 'submitted';
        replace(result.log, scope !== 'queue' || waiting);
        setMessage(({
          'revision-accept': t.revisionAccepted, 'revision-request-changes': t.revisionReturned, 'revision-reject': t.revisionRejected,
          'revision-withdraw': t.revisionWithdrawn,
        } as Record<string, string>)[action]);
      } else if (action === 'publish') {
        const result = await publishLog(log, offersNotify(log) && !quiet.has(log.id));
        replace(result.log, scope !== 'queue');
        setMessage(result.announcementQueued ? t.logPublishedAnnounced : t.logPublished);
      } else {
        const result = await transitionLog(log, action, text);
        // The queue keeps only submitted logs; My logs keeps them all, Manage those its status filter shows.
        replace(result.log, scope !== 'queue' || result.log.status === 'submitted');
        setMessage(({
          submit: t.logSubmitted, withdraw: t.logWithdrawn, publish: t.logPublished, 'request-changes': t.changesRequestedDone,
          reject: t.logRejected, unpublish: t.logUnpublished,
        } satisfies Record<LogTransition, string>)[action]);
      }
      setPending(null);
      onChanged();
    } catch (error) {
      if (error instanceof ApiError && error.fields?.some((field) => field.field === 'note')) {
        setNoteError(fieldErrorText(error.fields.find((field) => field.field === 'note')!, t.reviewNote, t));
        return;
      }
      setPending(null);
      setProblem(errorText(error, t));
    }
  };

  /** A first publication, while Discord announcements are available, can be announced (#36). */
  const offersNotify = (log: MemberLog) => discordAvailable && log.firstPublishedAt === null && log.actions.includes('publish');

  const ask = (log: MemberLog, action: ListAction) => {
    setNote('');
    setNoteError('');
    if (['delete', 'request-changes', 'reject', 'unpublish', 'revision-request-changes', 'revision-reject'].includes(action)) setPending({ log, action });
    else void run(log, action);
  };

  const confirmText = (pendingAction: Pending) => {
    const title = pendingAction.log.title || t.untitled;
    switch (pendingAction.action) {
      case 'delete': return { title: t.confirmDeleteLogTitle, text: formatTranslation(t.confirmDeleteLog, { title }), label: t.deleteLog };
      case 'request-changes': return { title: t.requestChanges, text: formatTranslation(t.requestChangesText, { title }), label: t.requestChanges };
      case 'reject': return { title: t.reject, text: formatTranslation(t.rejectText, { title }), label: t.reject };
      case 'revision-request-changes': return { title: t.requestChanges, text: formatTranslation(t.requestRevisionChangesText, { title }), label: t.requestChanges };
      case 'revision-reject': return { title: t.rejectRevision, text: formatTranslation(t.rejectRevisionText, { title }), label: t.rejectRevision };
      default: return { title: t.unpublish, text: formatTranslation(t.unpublishText, { title }), label: t.unpublish };
    }
  };

  const confirmNote = () => {
    if (!pending) return;
    if ((pending.action === 'request-changes' || pending.action === 'revision-request-changes') && !note.trim()) {
      setNoteError(fieldErrorText({ code: 'required', message: '' }, t.reviewNote, t));
      return;
    }
    void run(pending.log, pending.action, pending.action === 'delete' ? undefined : note);
  };

  const mine = scope === 'mine';
  const manage = scope === 'manage';
  return (
    <section className="member-logs" aria-labelledby="member-logs-title">
      <h1 id="member-logs-title" ref={headingRef} tabIndex={-1}>{mine ? t.myLogs : manage ? t.manageHeading : t.reviewQueue}</h1>
      <p>{mine ? t.myLogsIntro : manage ? t.manageIntro : t.reviewIntro}</p>
      {mine && (
        <p><a className="button button-primary" href={pageHref('write')} onClick={(event) => inAppClick(event, () => onEdit(''))}>{t.newLog}</a></p>
      )}
      {manage && (
        <div className="manage-filters">
          <LogSearch filters={filters} translations={t} facetsPath="/api/member/logs/manage/facets" onSearch={(next) => { setLoading(true); setFilters(next); }} />
          <label className="field manage-status">
            <span>{t.manageStatus}</span>
            <select value={statusFilter} onChange={(change) => { setLoading(true); setStatusFilter(change.target.value as LogStatus | ''); }}>
              <option value="">{t.manageAllStatuses}</option>
              {LOG_STATUSES.map((value) => <option key={value} value={value}>{(t as Record<string, string>)[`status.${value}`] ?? value}</option>)}
            </select>
          </label>
          {total !== null && !loading && <p className="field-help" role="status">{formatTranslation(t.searchResults, { count: total })}</p>}
        </div>
      )}
      <div role="status">{message && <p className="success-note">{message}</p>}</div>
      {problem && <p className="error-note" role="alert">{problem}</p>}
      {loading ? <p className="loading-note">{t.loadingLogs}</p> : logs.length === 0 ? (
        <p className="empty-note">{mine ? t.noMyLogs : manage ? t.manageEmpty : t.queueEmpty}</p>
      ) : (
        <ul className="member-log-list">
          {logs.map((log) => {
            const lastNote = latestNote(log.events);
            const headingId = `member-log-${log.id}`;
            return (
              <li key={log.id}>
                <article className="member-log" aria-labelledby={headingId}>
                  <p className="log-badges">
                    <span className={`status-pill status-${log.status}`}>{status(log)}</span>
                    {log.revision && (
                      <span className={`status-pill status-${log.revision.status}`}>
                        {log.revision.status === 'submitted' ? t.revisionWaiting : t.revisionChangesRequested}
                      </span>
                    )}
                    {log.significance && <span className="log-badge">{labelOf(t, 'significance', log.significance)}</span>}
                    {log.imported && <span className="log-badge">{t.importedLog}</span>}
                  </p>
                  <h2 id={headingId}>{log.title || t.untitled}</h2>
                  <p className="log-date">
                    <time dateTime={log.startDate}>{formatLogDate(log.startDate, locale)}</time>
                    {' · '}{formatTranslation(t.reportedBy, { name: log.reportingTraveller || '—' })}
                  </p>
                  {log.revision && (
                    <p className="field-help">
                      {formatTranslation(t.revisionBy, { name: log.revision.authorName, date: formatTimestamp(log.revision.submittedAt, locale, offsetMinutes) })}
                    </p>
                  )}
                  <p className="field-help">
                    {scope !== 'queue' || !log.submittedAt
                      ? formatTranslation(t.lastChanged, { date: formatTimestamp(log.updatedAt, locale, offsetMinutes) })
                      : formatTranslation(t.submittedBy, { name: log.authorName ?? log.reportingTraveller, date: formatTimestamp(log.submittedAt, locale, offsetMinutes) })}
                  </p>
                  {lastNote && (
                    <p className="review-note"><strong>{formatTranslation(t.noteFrom, { name: lastNote.actorName })}</strong> {lastNote.note}</p>
                  )}
                  {scope === 'queue' && !log.revision && <p className="member-log-body">{log.body}</p>}
                  {log.revision && <RevisionDiff published={log} proposed={log.revision.content} translations={t} />}
                  <details>
                    <summary>{t.history}</summary>
                    <LogHistory events={log.events} translations={t} locale={locale} offsetMinutes={offsetMinutes} />
                  </details>
                  <div className="form-actions">
                    {log.actions.includes('edit') && (
                      <a className="button button-secondary" href={pageHref('write', log.id)} onClick={(event) => inAppClick(event, () => onEdit(log.id))}>
                        {t.edit}
                      </a>
                    )}
                    {offersNotify(log) && (
                      <label className="notify-discord">
                        <input type="checkbox" checked={!quiet.has(log.id)} onChange={(change) => setQuiet((current) => {
                          const next = new Set(current);
                          if (change.target.checked) next.delete(log.id); else next.add(log.id);
                          return next;
                        })} />
                        {t.notifyDiscord}
                      </label>
                    )}
                    {log.actions.filter((action) => action in TRANSITIONS).map((action) => (
                      <button key={action} className={action === 'publish' || action === 'submit' ? 'button button-primary' : 'button button-secondary'}
                        type="button" onClick={() => ask(log, TRANSITIONS[action])}>
                        {({ submit: log.status === 'draft' ? t.submitForReview : t.resubmit, withdraw: t.withdraw, publish: t.publish,
                          requestChanges: t.requestChanges, reject: t.reject, unpublish: t.unpublish } as Record<string, string>)[action]}
                      </button>
                    ))}
                    {log.actions.includes('revise') && (
                      <a className="button button-secondary" href={pageHref('write', log.id)} onClick={(event) => inAppClick(event, () => onEdit(log.id))}>
                        {log.revision ? t.editRevision : t.proposeChange}
                      </a>
                    )}
                    {log.actions.filter((action) => action in REVISION_ACTIONS).map((action) => (
                      <button key={action} className={action === 'acceptRevision' ? 'button button-primary' : action === 'rejectRevision' ? 'button danger' : 'button button-secondary'}
                        type="button" onClick={() => ask(log, REVISION_ACTIONS[action])}>
                        {({ acceptRevision: t.acceptRevision, requestRevisionChanges: t.requestChanges, rejectRevision: t.rejectRevision,
                          withdrawRevision: t.withdrawRevision } as Record<string, string>)[action]}
                      </button>
                    ))}
                    {log.actions.includes('delete') && (
                      <button className="button danger" type="button" onClick={() => ask(log, 'delete')}>{t.deleteLog}</button>
                    )}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
      {nextCursor && (
        <p><button className="button button-secondary" type="button" onClick={() => void load(nextCursor)}>{t.loadMore}</button></p>
      )}
      {pending && (() => {
        const text = confirmText(pending);
        return (
          <ConfirmDialog title={text.title} text={text.text} confirmLabel={text.label} cancelLabel={t.cancel}
            tone={pending.action === 'delete' || pending.action === 'reject' || pending.action === 'revision-reject' ? 'danger' : 'primary'}
            onConfirm={confirmNote} onCancel={() => setPending(null)}>
            {pending.action !== 'delete' && (
              <div className="text-field">
                <label className="field">
                  <span>{pending.action === 'request-changes' || pending.action === 'revision-request-changes' ? t.reviewNote : t.reviewNoteOptional}</span>
                  <textarea rows={4} value={note} maxLength={MAX_NOTE_LENGTH} aria-invalid={noteError ? true : undefined}
                    onChange={(change) => setNote(change.target.value)} />
                </label>
                {noteError && <small className="field-error">{noteError}</small>}
              </div>
            )}
          </ConfirmDialog>
        );
      })()}
    </section>
  );
}

export const MyLogsPage = (props: PageProps) => <LogList scope="mine" {...props} />;
export const ReviewPage = (props: PageProps) => <LogList scope="queue" {...props} />;
export const ManagePage = (props: PageProps) => <LogList scope="manage" {...props} />;
