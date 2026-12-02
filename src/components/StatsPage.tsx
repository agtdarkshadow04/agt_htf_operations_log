import { useEffect, useRef, useState } from 'react';
import { apiRequest, isAbortError } from '../lib/client';
import { errorText } from '../lib/errors';
import { emptyFilters, feedHref } from '../lib/logSearch';
import type { LogFilters } from '../lib/logSearch';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import { inAppClick, labelOf } from './LogCard';

interface StatRow { key: string; count: number }
interface LogStats {
  total: number;
  years: StatRow[];
  eventTypes: StatRow[];
  significances: StatRow[];
  regions: { rows: StatRow[]; distinct: number };
  travellers: { rows: StatRow[]; distinct: number };
}

type StatsState = { kind: 'loading' } | { kind: 'error'; error: unknown } | { kind: 'ready'; stats: LogStats };

interface StatsPageProps {
  translations: Translations;
  /** Opens the feed with these filters: each row links to the logs it counts. */
  onSearch: (filters: LogFilters) => void;
}

/** One table: a value per row, linked to its logs, and its count, with a bar beside the number for a quick comparison. */
function StatTable({ id, heading, column, rows, label, filtersOf, note, t, onSearch }: {
  id: string;
  heading: string;
  column: string;
  rows: StatRow[];
  label: (key: string) => string;
  filtersOf: (key: string) => LogFilters;
  note?: string;
  t: Translations;
  onSearch: (filters: LogFilters) => void;
}) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <section className="stats-section" aria-labelledby={id}>
      <h2 id={id}>{heading}</h2>
      {note && <p className="field-help">{note}</p>}
      <table className="stats-table" aria-labelledby={id}>
        <thead>
          <tr><th scope="col">{column}</th><th scope="col">{t.statsLogs}</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">
                {row.count > 0 ? (
                  <a href={feedHref(filtersOf(row.key))} onClick={(event) => inAppClick(event, () => onSearch(filtersOf(row.key)))}>
                    {label(row.key)}
                  </a>
                ) : label(row.key)}
              </th>
              <td>
                <span className="stats-count">{row.count}</span>
                {/* The number is the data; the bar only helps compare rows at a glance. */}
                <span className="stats-bar" aria-hidden="true">
                  {row.count > 0 && <span style={{ width: `${(row.count / max) * 100}%` }} />}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * `?page=stats` (#18, docs/PLAN.md §6.2): published logs counted by year, event type, significance, region and
 * reporting traveller, as tables first; each row links to the logs it counts.
 */
export function StatsPage({ translations: t, onSearch }: StatsPageProps) {
  const [state, setState] = useState<StatsState>({ kind: 'loading' });
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
    const controller = new AbortController();
    apiRequest<LogStats>('/api/logs/stats', { signal: controller.signal })
      .then((stats) => setState({ kind: 'ready', stats }))
      .catch((error: unknown) => {
        if (!isAbortError(error)) setState({ kind: 'error', error });
      });
    return () => controller.abort();
  }, []);

  const filters = (overrides: Partial<LogFilters>): LogFilters => ({ ...emptyFilters(), ...overrides });
  const topNote = (shown: number, distinct: number) =>
    (distinct > shown ? formatTranslation(t.statsTopNote, { shown, count: distinct }) : undefined);

  return (
    <section className="stats-page" aria-labelledby="stats-heading">
      <section className="intro">
        <h1 id="stats-heading" ref={headingRef} tabIndex={-1}>{t.statistics}</h1>
        <p>{t.statsIntro}</p>
        {state.kind === 'ready' && <p className="stats-total">{formatTranslation(t.statsTotal, { count: state.stats.total })}</p>}
      </section>

      <div role="status" aria-live="polite">
        {state.kind === 'loading' && <p className="loading-note">{t.loadingStats}</p>}
        {state.kind === 'ready' && state.stats.total === 0 && <p className="empty-note">{t.noLogsYet}</p>}
      </div>
      {state.kind === 'error' && <p className="error-note" role="alert">{t.logsLoadError} {errorText(state.error, t)}</p>}

      {state.kind === 'ready' && state.stats.total > 0 && (
        <div className="stats-grid">
          <StatTable id="stats-years" heading={t.statsByYear} column={t.statsYear} rows={state.stats.years} t={t} onSearch={onSearch}
            label={(key) => key} filtersOf={(key) => filters({ from: `${key}-01-01`, to: `${key}-12-31` })} />
          <StatTable id="stats-significance" heading={t.statsBySignificance} column={t.fieldSignificance} rows={state.stats.significances}
            t={t} onSearch={onSearch} label={(key) => labelOf(t, 'significance', key)} filtersOf={(key) => filters({ significance: key })} />
          <StatTable id="stats-event-types" heading={t.statsByEventType} column={t.fieldEventType} rows={state.stats.eventTypes}
            t={t} onSearch={onSearch} label={(key) => labelOf(t, 'eventType', key)} filtersOf={(key) => filters({ eventType: key })} />
          <StatTable id="stats-regions" heading={t.statsByRegion} column={t.fieldRegion} rows={state.stats.regions.rows} t={t}
            onSearch={onSearch} note={topNote(state.stats.regions.rows.length, state.stats.regions.distinct)}
            label={(key) => key} filtersOf={(key) => filters({ region: key })} />
          <StatTable id="stats-travellers" heading={t.statsByTraveller} column={t.fieldReportingTraveller} rows={state.stats.travellers.rows} t={t}
            onSearch={onSearch} note={topNote(state.stats.travellers.rows.length, state.stats.travellers.distinct)}
            label={(key) => key} filtersOf={(key) => filters({ traveller: key })} />
        </div>
      )}
    </section>
  );
}
