import { useEffect, useState } from 'react';
import type { MemberLog } from '../lib/api';
import { errorText } from '../lib/errors';
import { MAX_NOTE_LENGTH } from '../lib/logRules';
import { deleteLog, getMemberLog, transitionLog } from '../lib/memberApi';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import { ConfirmDialog } from './ConfirmDialog';
import { LogHistory } from './LogHistory';

/**
 * On a published log's page (#9, docs/PLAN.md §6.1 item 2): for its author and Archivists, its status and history, and
 * for Archivists **Unpublish** and **Delete**. Other members see nothing here (the server answers `404`).
 */
export function LogReviewPanel({ id, translations: t, locale, offsetMinutes, onGone, onChanged }: {
  id: string;
  translations: Translations;
  locale: string;
  offsetMinutes: number;
  /** The log left the feed (unpublished or deleted). */
  onGone: () => void;
  onChanged?: () => void;
}) {
  const [log, setLog] = useState<MemberLog | null>(null);
  const [pending, setPending] = useState<'unpublish' | 'delete' | null>(null);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    getMemberLog(id, controller.signal).then(setLog).catch(() => setLog(null));
    return () => controller.abort();
  }, [id]);

  if (!log) return null;
  const confirm = async () => {
    try {
      if (pending === 'delete') await deleteLog(log);
      else await transitionLog(log, 'unpublish', note);
      setPending(null);
      onChanged?.();
      onGone();
    } catch (error) {
      setPending(null);
      setProblem(errorText(error, t));
    }
  };

  return (
    <section className="log-review" aria-labelledby="log-review-title">
      <h2 id="log-review-title">{t.logStatus}</h2>
      <p className="log-badges">
        <span className={`status-pill status-${log.status}`}>{(t as Record<string, string>)[`status.${log.status}`] ?? log.status}</span>
        {log.revision && (
          <span className={`status-pill status-${log.revision.status}`}>
            {log.revision.status === 'submitted' ? t.revisionWaiting : t.revisionChangesRequested}
          </span>
        )}
      </p>
      {problem && <p className="error-note" role="alert">{problem}</p>}
      <details>
        <summary>{t.history}</summary>
        <LogHistory events={log.events} translations={t} locale={locale} offsetMinutes={offsetMinutes} />
      </details>
      {(log.actions.includes('unpublish') || log.actions.includes('delete')) && (
        <div className="form-actions">
          {log.actions.includes('unpublish') && (
            <button className="button button-secondary" type="button" onClick={() => { setNote(''); setPending('unpublish'); }}>{t.unpublish}</button>
          )}
          {log.actions.includes('delete') && (
            <button className="button danger" type="button" onClick={() => setPending('delete')}>{t.deleteLog}</button>
          )}
        </div>
      )}
      {pending && (
        <ConfirmDialog
          title={pending === 'delete' ? t.confirmDeleteLogTitle : t.unpublish}
          text={formatTranslation(pending === 'delete' ? t.confirmDeleteLog : t.unpublishText, { title: log.title })}
          confirmLabel={pending === 'delete' ? t.deleteLog : t.unpublish}
          cancelLabel={t.cancel}
          tone={pending === 'delete' ? 'danger' : 'primary'}
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        >
          {pending === 'unpublish' && (
            <label className="field">
              <span>{t.reviewNoteOptional}</span>
              <textarea rows={3} value={note} maxLength={MAX_NOTE_LENGTH} onChange={(change) => setNote(change.target.value)} />
            </label>
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}
