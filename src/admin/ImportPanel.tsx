import { useEffect, useState } from 'react';
import type { DiscordStatus } from '../lib/api';
import { apiRequest } from '../lib/client';
import { formatLogDate } from '../lib/logView';
import type { ImportProblem } from '../lib/sheetImport';
import { formatTranslation } from '../translations';
import { errorMessage, useAdmin } from './context';
import type { AdminTranslations } from './i18n';

type ImportStatus = 'published' | 'rejected' | 'submitted';

/** POST /api/admin/import's answer (server/sheetImport.ts). */
interface ImportReport {
  action: 'preview' | 'import';
  imported: boolean;
  rows: number;
  counts: Record<ImportStatus, number>;
  alreadyImported: number;
  /** Published logs whose Discord announcement the import queued (#36). */
  announced: number;
  problemCount: number;
  problems: ImportProblem[];
  ignoredColumns: string[];
  logs: { row: number; status: ImportStatus; outcome: 'new' | 'already_imported'; startDate: string; title: string; reportingTraveller: string }[];
}

const STATUS_LABELS: Record<ImportStatus, keyof AdminTranslations> = {
  published: 'importStatusPublished',
  rejected: 'importStatusRejected',
  submitted: 'importStatusSubmitted',
};

/** The sheet import (#11): preview a CSV download of the HTF Google Sheet, then import its new rows. */
export function ImportPanel() {
  const admin = useAdmin();
  const { t, locale } = admin;
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [message, setMessage] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  /** Discord announcements are available (#36): the import offers **Notify Discord**, unticked. */
  const [discordAvailable, setDiscordAvailable] = useState(false);
  const [notify, setNotify] = useState(false);

  useEffect(() => {
    apiRequest<DiscordStatus>('/api/admin/discord').then((discord) => setDiscordAvailable(discord.available)).catch(() => setDiscordAvailable(false));
  }, []);

  const send = async (action: 'preview' | 'import') => {
    if (!file) return;
    const body = new FormData();
    body.set('action', action);
    if (action === 'import') body.set('notify', String(discordAvailable && notify));
    body.set('file', file, file.name);
    setBusy(true);
    setMessage('');
    setDone('');
    try {
      const result = await apiRequest<ImportReport>('/api/admin/import', { method: 'POST', body });
      setReport(result);
      if (action === 'import') {
        const imported = result.counts.published + result.counts.rejected + result.counts.submitted;
        setDone([
          formatTranslation(t.importDone, { count: imported }),
          ...(result.announced > 0 ? [formatTranslation(t.importAnnounced, { count: result.announced })] : []),
        ].join(' '));
        // The same file again: every row is now already imported.
        setReport({ ...result, counts: { published: 0, rejected: 0, submitted: 0 }, alreadyImported: result.alreadyImported + imported,
          logs: result.logs.map((log) => ({ ...log, outcome: 'already_imported' })) });
      }
    } catch (error) {
      setReport(null);
      setMessage(errorMessage(error, admin));
    } finally {
      setBusy(false);
    }
  };

  const newLogs = report ? report.counts.published + report.counts.rejected + report.counts.submitted : 0;
  const problemText = (problem: ImportProblem) => t[`importProblem.${problem.code}` as keyof AdminTranslations] ?? problem.code;

  return (
    <div className="admin-stack">
      <section className="admin-panel" aria-labelledby="import-title">
        <h2 id="import-title">{t.importTitle}</h2>
        <p>{t.importIntro}</p>
        <p>{t.importRules}</p>
        <div className="admin-toolbar">
          <label className="field">
            <span>{t.importFile}</span>
            <input type="file" accept=".csv,text/csv"
              onChange={(change) => { setFile(change.target.files?.[0] ?? null); setReport(null); setMessage(''); setDone(''); }} />
          </label>
          <button className="button button-secondary" type="button" disabled={!file || busy} onClick={() => void send('preview')}>{t.preview}</button>
        </div>
        {busy && <p className="loading-note" role="status">{t.loading}</p>}
        {message && <p className="error-note" role="alert">{message}</p>}
        {done && <p className="success-note" role="status">{done}</p>}
        {report && (
          <>
            <div className="admin-stats">
              <div><strong>{report.rows}</strong><span>{t.importRows}</span></div>
              <div><strong>{report.counts.published}</strong><span>{t.importNewPublished}</span></div>
              <div><strong>{report.counts.rejected}</strong><span>{t.importNewRejected}</span></div>
              <div><strong>{report.counts.submitted}</strong><span>{t.importNewSubmitted}</span></div>
              <div><strong>{report.alreadyImported}</strong><span>{t.importAlready}</span></div>
            </div>
            {report.ignoredColumns.length > 0 && (
              <p>{formatTranslation(t.importIgnoredColumns, { columns: report.ignoredColumns.join(', ') })}</p>
            )}
            {report.problemCount > 0 ? (
              <>
                <h3>{formatTranslation(t.importProblemsHeading, { count: report.problemCount })}</h3>
                <p className="admin-notice danger">{t.importProblemsNote}</p>
                {report.problems.length < report.problemCount && (
                  <p>{formatTranslation(t.importProblemsMore, { shown: report.problems.length, count: report.problemCount })}</p>
                )}
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead><tr><th scope="col">{t.importRow}</th><th scope="col">{t.importColumn}</th><th scope="col">{t.importProblem}</th></tr></thead>
                    <tbody>
                      {report.problems.map((problem, index) => (
                        <tr key={index}><td>{problem.row}</td><td>{problem.column}</td><td>{problemText(problem)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : newLogs === 0 ? (
              <p className="admin-notice">{t.importNothingNew}</p>
            ) : (
              <div className="admin-toolbar">
                {discordAvailable && report.counts.published > 0 && (
                  <label className="admin-checkbox">
                    <input type="checkbox" checked={notify} onChange={(change) => setNotify(change.target.checked)} />
                    {formatTranslation(t.importNotifyDiscord, { count: report.counts.published })}
                  </label>
                )}
                <button className="button button-primary" type="button" disabled={busy} onClick={() => void send('import')}>
                  {formatTranslation(t.importButton, { count: newLogs })}
                </button>
              </div>
            )}
            {report.logs.length > 0 && (
              <details>
                <summary>{t.importRowsHeading}</summary>
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th scope="col">{t.importRow}</th>
                        <th scope="col">{t.importStartDate}</th>
                        <th scope="col">{t.importTitleColumn}</th>
                        <th scope="col">{t.importReportingTraveller}</th>
                        <th scope="col">{t.importStatus}</th>
                        <th scope="col">{t.importOutcome}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.logs.map((log) => (
                        <tr key={log.row}>
                          <td>{log.row}</td>
                          <td>{formatLogDate(log.startDate, locale)}</td>
                          <td>{log.title}</td>
                          <td>{log.reportingTraveller}</td>
                          <td>{t[STATUS_LABELS[log.status]]}</td>
                          <td>{log.outcome === 'new' ? t.importOutcomeNew : t.importOutcomeAlready}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </>
        )}
      </section>
    </div>
  );
}
