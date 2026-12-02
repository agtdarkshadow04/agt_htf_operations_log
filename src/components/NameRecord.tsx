import { useEffect, useRef, useState } from 'react';
import { ApiError, apiRequest, isAbortError } from '../lib/client';
import { errorText } from '../lib/errors';
import type { NamePage } from '../lib/logSearch';
import { formatLogDate } from '../lib/logView';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import { ChevronLeftIcon } from './Icons';
import { inAppClick } from './LogCard';

/** What `GET /api/travellers/{name}` and `GET /api/civilizations/{name}` return. */
interface NameRecordData { name: string; logs: number; reported: number; mentioned: number; firstDate: string; lastDate: string }

type RecordState = { kind: 'loading' } | { kind: 'missing' } | { kind: 'error'; error: unknown } | { kind: 'ready'; record: NameRecordData };

/**
 * The head of a traveller's or a civilization's page (#14, docs/PLAN.md §6.2): their name and service record. The feed
 * below lists their logs. The page's heading takes the focus when it opens (A11Y-3).
 */
export function NameRecord({ page, locale, translations: t, onBack }: { page: NamePage; locale: string; translations: Translations; onBack: () => void }) {
  const [state, setState] = useState<RecordState>({ kind: 'loading' });
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: 'loading' });
    const path = page.kind === 'traveller' ? 'travellers' : 'civilizations';
    apiRequest<NameRecordData>(`/api/${path}/${encodeURIComponent(page.name)}`, { signal: controller.signal })
      .then((record) => setState({ kind: 'ready', record }))
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setState(error instanceof ApiError && error.status === 404 ? { kind: 'missing' } : { kind: 'error', error });
      });
    headingRef.current?.focus();
    return () => controller.abort();
  }, [page.kind, page.name]);

  const name = state.kind === 'ready' ? state.record.name : page.name;
  return (
    <section className="intro name-record" aria-labelledby="name-record-heading">
      <a className="log-back" href="/" onClick={(event) => inAppClick(event, onBack)}>
        <ChevronLeftIcon /> <span>{t.backToLogs}</span>
      </a>
      <p className="eyebrow">{page.kind === 'traveller' ? t.recordTraveller : t.recordCivilization}</p>
      <h1 id="name-record-heading" ref={headingRef} tabIndex={-1}>{name}</h1>
      <div role="status" aria-live="polite">
        {state.kind === 'loading' && <p className="loading-note">{t.recordLoading}</p>}
        {state.kind === 'missing' && <p className="empty-note">{formatTranslation(t.recordNone, { name: page.name })}</p>}
      </div>
      {state.kind === 'error' && <p className="error-note" role="alert">{errorText(state.error, t)}</p>}
      {state.kind === 'ready' && (
        <dl className="name-record-stats">
          <div><dt>{t.recordLogs}</dt><dd>{state.record.logs}</dd></div>
          {page.kind === 'traveller' && <div><dt>{t.recordReported}</dt><dd>{state.record.reported}</dd></div>}
          <div><dt>{t.recordMentioned}</dt><dd>{state.record.mentioned}</dd></div>
          <div>
            <dt>{t.recordPeriod}</dt>
            <dd>
              {state.record.firstDate === state.record.lastDate
                ? <time dateTime={state.record.firstDate}>{formatLogDate(state.record.firstDate, locale)}</time>
                : <><time dateTime={state.record.firstDate}>{formatLogDate(state.record.firstDate, locale)}</time> – <time dateTime={state.record.lastDate}>{formatLogDate(state.record.lastDate, locale)}</time></>}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
