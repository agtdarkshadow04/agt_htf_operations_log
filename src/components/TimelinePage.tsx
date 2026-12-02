import { useEffect, useRef, useState } from 'react';
import { apiRequest, isAbortError } from '../lib/client';
import { errorText } from '../lib/errors';
import { agtStardate } from '../lib/logFields';
import { formatLogDate, logHref } from '../lib/logView';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import { ExternalLinkIcon } from './Icons';
import { inAppClick, labelOf } from './LogCard';

interface TimelineEntry { id: string; title: string; startDate: string; endDate: string; significance: string; eventType: string }
interface TimelineYear { year: number; stardateYear: number; logs: TimelineEntry[] }

type TimelineState = { kind: 'loading' } | { kind: 'error'; error: unknown } | { kind: 'ready'; years: TimelineYear[] };

interface TimelinePageProps {
  locale: string;
  translations: Translations;
  historyAppUrl: string | null;
  onOpen: (id: string) => void;
}

/**
 * `?page=timeline` (#16, docs/PLAN.md §6.2): every published log by year, with its AGT stardate, each linking to its
 * page. A quick overview; the AGT History App stays the full timeline, and the page says so.
 */
export function TimelinePage({ locale, translations: t, historyAppUrl, onOpen }: TimelinePageProps) {
  const [state, setState] = useState<TimelineState>({ kind: 'loading' });
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
    const controller = new AbortController();
    apiRequest<{ years: TimelineYear[] }>('/api/logs/timeline', { signal: controller.signal })
      .then(({ years }) => setState({ kind: 'ready', years }))
      .catch((error: unknown) => {
        if (!isAbortError(error)) setState({ kind: 'error', error });
      });
    return () => controller.abort();
  }, []);

  const yearHeading = (year: TimelineYear) => formatTranslation(t.timelineYear, { year: String(year.year), stardate: String(year.stardateYear) });

  return (
    <section className="timeline-page" aria-labelledby="timeline-heading">
      <section className="intro">
        <h1 id="timeline-heading" ref={headingRef} tabIndex={-1}>{t.timeline}</h1>
        <p>{t.timelineIntro}</p>
        {historyAppUrl && (
          <p className="timeline-history-app">
            {t.timelineHistoryApp}{' '}
            <a href={historyAppUrl} target="_blank" rel="noopener noreferrer">
              <span>{t.openHistoryApp}</span>
              <ExternalLinkIcon />
            </a>
          </p>
        )}
      </section>

      <div role="status" aria-live="polite">
        {state.kind === 'loading' && <p className="loading-note">{t.loadingTimeline}</p>}
        {state.kind === 'ready' && state.years.length === 0 && <p className="empty-note">{t.noLogsYet}</p>}
      </div>
      {state.kind === 'error' && <p className="error-note" role="alert">{t.logsLoadError} {errorText(state.error, t)}</p>}

      {state.kind === 'ready' && state.years.length > 0 && (
        <>
          <nav className="timeline-years" aria-label={t.timelineYears}>
            {state.years.map((year) => (
              <a key={year.year} href={`#year-${year.year}`}>{year.year}</a>
            ))}
          </nav>
          {state.years.map((year) => (
            <section key={year.year} className="timeline-year" aria-labelledby={`year-${year.year}`}>
              <h2 id={`year-${year.year}`} tabIndex={-1}>
                {yearHeading(year)}
                <span className="timeline-count"> · {formatTranslation(t.timelineCount, { count: year.logs.length })}</span>
              </h2>
              <ol className="timeline-list">
                {year.logs.map((log) => {
                  const stardate = agtStardate(log.startDate);
                  return (
                    <li key={log.id} className="timeline-entry">
                      <p className="timeline-date">
                        <time dateTime={log.startDate}>{formatLogDate(log.startDate, locale)}</time>
                        {stardate && <span> · {formatTranslation(t.stardate, { stardate })}</span>}
                      </p>
                      <p className="timeline-title">
                        <a href={logHref(log.id)} onClick={(event) => inAppClick(event, () => onOpen(log.id))}>{log.title}</a>
                      </p>
                      <p className="log-badges">
                        <span className={`log-badge significance-${log.significance.toLowerCase().replace(/\s+/g, '-')}`}>
                          {labelOf(t, 'significance', log.significance)}
                        </span>
                        <span className="log-badge">{labelOf(t, 'eventType', log.eventType)}</span>
                      </p>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </>
      )}
    </section>
  );
}
