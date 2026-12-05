import { useCallback, useEffect, useState } from 'react';
import type { DiscordStatus, MemberLog } from '../lib/api';
import { ApiError, apiDownload, apiRequest } from '../lib/client';
import { parseCsv } from '../lib/csv';
import { MAX_NOTE_LENGTH } from '../lib/logRules';
import { formatLogDate, formatTimestamp, logHref } from '../lib/logView';
import { PROCESSED_LOGS_HEADER } from '../lib/processedLogsCsv';
import { formatTranslation } from '../translations';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { errorMessage, fieldMessage, useAdmin } from './context';

type Status = MemberLog['status'];
type Action = 'publish' | 'request-changes' | 'reject' | 'unpublish' | 'delete';

interface AdminLogPage { items: MemberLog[]; nextCursor: string | null; counts: Record<Status, number> }

const FILTERS: (Exclude<Status, 'draft'> | '')[] = ['', 'submitted', 'changes_requested', 'published', 'rejected', 'unpublished'];
/** The log actions this tab offers, in `LOG_ACTIONS` order, by their API path. */
const ACTIONS: Record<string, Action> = { publish: 'publish', requestChanges: 'request-changes', reject: 'reject', unpublish: 'unpublish', delete: 'delete' };
/** Columns of the CSV preview: the ones that identify a row. */
const PREVIEW_COLUMNS = [' Start Date', ' Title (4-6 words)', ' Reporting Traveller', ' Significance ', ' Galaxy'];
const PREVIEW_ROWS = 10;

/**
 * The Admin's Logs tab (#9, docs/PLAN.md §6.1 item 10): every log but drafts, by status, with the review actions, and a
 * preview of the published CSV, so the archive runs without a member account.
 */
export function OperationsLogsPanel() {
  const admin = useAdmin();
  const { t, pt, locale, timeZoneOffset } = admin;
  const [status, setStatus] = useState<Exclude<Status, 'draft'> | ''>('');
  const [page, setPage] = useState<AdminLogPage | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string }>({ error: false, text: '' });
  const [pending, setPending] = useState<{ log: MemberLog; action: Action } | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  /** Discord announcements are available (#36): a first publication offers **Notify Discord**. */
  const [discordAvailable, setDiscordAvailable] = useState(false);
  /** The logs whose **Notify Discord** box is unticked; ticked by default. */
  const [quiet, setQuiet] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    apiRequest<DiscordStatus>('/api/admin/discord').then((discord) => setDiscordAvailable(discord.available)).catch(() => setDiscordAvailable(false));
  }, []);
  const offersNotify = (log: MemberLog) => discordAvailable && log.firstPublishedAt === null && log.actions.includes('publish');

  const load = useCallback(async (filter: string, cursor: string | null) => {
    const params = new URLSearchParams({ limit: '50' });
    if (filter) params.set('status', filter);
    if (cursor) params.set('cursor', cursor);
    try {
      const next = await apiRequest<AdminLogPage>(`/api/admin/operations-logs?${params.toString()}`);
      setPage((current) => (cursor && current ? { ...next, items: [...current.items, ...next.items] } : next));
    } catch (error) {
      setMessage({ error: true, text: errorMessage(error, admin) });
    }
  }, []);

  useEffect(() => {
    void load(status, null);
  }, [load, status]);

  const statusLabel = (value: Status) => (pt as Record<string, string>)[`status.${value}`] ?? value;
  const actionLabel = (action: Action) => ({
    publish: pt.publish, 'request-changes': pt.requestChanges, reject: pt.reject, unpublish: pt.unpublish, delete: pt.deleteLog,
  })[action];

  const run = async (log: MemberLog, action: Action, text?: string) => {
    setMessage({ error: false, text: '' });
    try {
      if (action === 'delete') {
        await apiRequest(`/api/admin/operations-logs/${log.id}?version=${log.version}`, { method: 'DELETE' });
        setMessage({ error: false, text: pt.logDeleted });
      } else if (action === 'publish') {
        const result = await apiRequest<{ announcementQueued: boolean }>(`/api/admin/operations-logs/${log.id}/publish`, {
          method: 'POST', json: { version: log.version, notify: offersNotify(log) && !quiet.has(log.id) },
        });
        setMessage({ error: false, text: result.announcementQueued ? pt.logPublishedAnnounced : pt.logPublished });
      } else {
        await apiRequest(`/api/admin/operations-logs/${log.id}/${action}`, {
          method: 'POST', json: text === undefined ? { version: log.version } : { version: log.version, note: text },
        });
        setMessage({ error: false, text: ({
          publish: pt.logPublished, 'request-changes': pt.changesRequestedDone, reject: pt.logRejected, unpublish: pt.logUnpublished,
        })[action] });
      }
      setPending(null);
      void load(status, null);
    } catch (error) {
      const field = error instanceof ApiError ? error.fields?.find((item) => item.field === 'note') : undefined;
      if (field) { setNoteError(fieldMessage(field, pt.reviewNote, admin)); return; }
      setPending(null);
      setMessage({ error: true, text: errorMessage(error, admin) });
    }
  };

  const ask = (log: MemberLog, action: Action) => {
    setNote('');
    setNoteError('');
    if (action === 'publish') void run(log, action);
    else setPending({ log, action });
  };

  const confirmText = (log: MemberLog, action: Action) => {
    const title = log.title || pt.untitled;
    switch (action) {
      case 'delete': return { title: pt.confirmDeleteLogTitle, text: formatTranslation(pt.confirmDeleteLog, { title }) };
      case 'request-changes': return { title: pt.requestChanges, text: formatTranslation(pt.requestChangesText, { title }) };
      case 'reject': return { title: pt.reject, text: formatTranslation(pt.rejectText, { title }) };
      default: return { title: pt.unpublish, text: formatTranslation(pt.unpublishText, { title }) };
    }
  };

  const confirm = () => {
    if (!pending) return;
    if (pending.action === 'request-changes' && !note.trim()) {
      setNoteError(fieldMessage({ field: 'note', code: 'required', message: '' }, pt.reviewNote, admin));
      return;
    }
    void run(pending.log, pending.action, pending.action === 'delete' ? undefined : note);
  };

  return (
    <div className="admin-stack">
      <section className="admin-panel" aria-labelledby="operations-logs-title">
        <h2 id="operations-logs-title">{t.tabLogs}</h2>
        <p>{t.logsIntro}</p>
        <div className="admin-toolbar">
          <label className="field">
            <span>{t.logsStatusFilter}</span>
            <select value={status} onChange={(change) => setStatus(change.target.value as typeof status)}>
              {FILTERS.map((value) => (
                <option key={value || 'all'} value={value}>
                  {value ? statusLabel(value) : t.allValues}
                  {page ? ` (${value ? page.counts[value] : Object.entries(page.counts).filter(([key]) => key !== 'draft').reduce((sum, [, count]) => sum + count, 0)})` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        {page && page.counts.draft > 0 && <p className="field-help">{formatTranslation(t.logsDraftsHidden, { count: page.counts.draft })}</p>}
        <div role="status">{!message.error && message.text && <p className="success-note">{message.text}</p>}</div>
        {message.error && <p className="error-note" role="alert">{message.text}</p>}
        {page && page.items.length === 0 && <p className="empty-note">{t.logsEmpty}</p>}
        {page && page.items.length > 0 && (
          <ul className="member-list">
            {page.items.map((log) => (
              <li key={log.id} className="member-row">
                <div className="member-summary">
                  <span>
                    <span className={`status-pill status-${log.status}`}>{statusLabel(log.status)}</span>
                    {log.revision && <> <span className={`status-pill status-${log.revision.status}`}>{pt.revisionWaiting}</span></>}
                  </span>
                  <strong>{log.title || pt.untitled}</strong>
                  <span className="member-meta">
                    {formatLogDate(log.startDate, locale)} · {formatTranslation(pt.reportedBy, { name: log.reportingTraveller || '—' })}
                    {' · '}{formatTranslation(t.logsAuthor, { name: log.authorName ?? (log.imported ? pt.importedLog : '—') })}
                  </span>
                  <span className="field-help">{formatTranslation(pt.lastChanged, { date: formatTimestamp(log.updatedAt, locale, timeZoneOffset) })}</span>
                </div>
                <div className="admin-toolbar">
                  {log.status === 'published' && (
                    <a className="button button-secondary" href={`/${logHref(log.id)}`} target="_blank" rel="noopener noreferrer">{t.logsView}</a>
                  )}
                  {offersNotify(log) && (
                    <label className="admin-checkbox">
                      <input type="checkbox" checked={!quiet.has(log.id)} onChange={(change) => setQuiet((current) => {
                        const next = new Set(current);
                        if (change.target.checked) next.delete(log.id); else next.add(log.id);
                        return next;
                      })} />
                      {pt.notifyDiscord}
                    </label>
                  )}
                  {log.actions.filter((action) => action in ACTIONS).map((action) => (
                    <button key={action} type="button"
                      className={ACTIONS[action] === 'publish' ? 'button button-primary' : ACTIONS[action] === 'delete' ? 'button danger' : 'button button-secondary'}
                      onClick={() => ask(log, ACTIONS[action])}>
                      {actionLabel(ACTIONS[action])}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
        {page?.nextCursor && (
          <div className="admin-toolbar">
            <button className="button button-secondary" type="button" onClick={() => void load(status, page.nextCursor)}>{pt.loadMore}</button>
          </div>
        )}
      </section>

      <CsvPreview />

      {pending && (() => {
        const text = confirmText(pending.log, pending.action);
        return (
          <ConfirmDialog title={text.title} text={text.text} confirmLabel={actionLabel(pending.action)} cancelLabel={t.cancel}
            tone={pending.action === 'delete' || pending.action === 'reject' ? 'danger' : 'primary'}
            onConfirm={confirm} onCancel={() => setPending(null)}>
            {pending.action !== 'delete' && (
              <div className="text-field">
                <label className="field">
                  <span>{pending.action === 'request-changes' ? pt.reviewNote : pt.reviewNoteOptional}</span>
                  <textarea rows={4} value={note} maxLength={MAX_NOTE_LENGTH} aria-invalid={noteError ? true : undefined}
                    onChange={(change) => setNote(change.target.value)} />
                </label>
                {noteError && <small className="field-error">{noteError}</small>}
              </div>
            )}
          </ConfirmDialog>
        );
      })()}
    </div>
  );
}

/** The published CSV as the AGT History App reads it (#8): its size, its first rows, and the file. */
function CsvPreview() {
  const admin = useAdmin();
  const { t } = admin;
  const [rows, setRows] = useState<string[][] | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    apiDownload('/api/published-logs.csv', 'published-logs.csv')
      .then(async ({ blob }) => setRows(parseCsv(await blob.text()).slice(2)))
      .catch((error: unknown) => setProblem(errorMessage(error, admin)));
  }, []);

  const columns = PREVIEW_COLUMNS.map((name) => PROCESSED_LOGS_HEADER.indexOf(name as (typeof PROCESSED_LOGS_HEADER)[number]));
  return (
    <section className="admin-panel" aria-labelledby="csv-preview-title">
      <h2 id="csv-preview-title">{t.csvPreview}</h2>
      <p>{t.csvPreviewIntro}</p>
      {problem && <p className="error-note" role="alert">{problem}</p>}
      {rows && <p>{formatTranslation(t.csvRows, { count: rows.length })}</p>}
      {rows && rows.length > 0 && (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <caption className="sr-only">{formatTranslation(t.csvFirstRows, { count: Math.min(rows.length, PREVIEW_ROWS) })}</caption>
            <thead><tr>{PREVIEW_COLUMNS.map((name) => <th key={name} scope="col">{name.trim()}</th>)}</tr></thead>
            <tbody>
              {rows.slice(0, PREVIEW_ROWS).map((row, index) => (
                <tr key={index}>{columns.map((column) => <td key={column}>{row[column]}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="admin-toolbar">
        <a className="button button-secondary" href="/api/published-logs.csv" target="_blank" rel="noopener noreferrer">{t.csvOpen}</a>
      </div>
    </section>
  );
}
