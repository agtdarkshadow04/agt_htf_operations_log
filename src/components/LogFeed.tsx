import { useCallback, useEffect, useState } from 'react';
import type { ApiLog, Page } from '../lib/api';
import { apiRequest, isAbortError } from '../lib/client';
import { errorText } from '../lib/errors';
import { filterParams, hasFilters } from '../lib/logSearch';
import type { LogFilters, NamePage } from '../lib/logSearch';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import { LogCard } from './LogCard';
import { LogSearch } from './LogSearch';

const PAGE_SIZE = 20;

interface LogFeedProps {
  locale: string;
  translations: Translations;
  onOpen: (id: string) => void;
  /** The search and filters from the address bar (#13). */
  filters: LogFilters;
  onSearch: (filters: LogFilters) => void;
  /** Opens a traveller's page from a card (#14). */
  onName?: (page: NamePage) => void;
}

/** The error is kept as it came, and translated when shown, so a language change needs no new request. */
type FeedState = { kind: 'loading' } | { kind: 'error'; error: unknown } | { kind: 'ready' };

/** The public feed of published logs, newest first, a page at a time (API-8), searched and filtered (#13). */
export function LogFeed({ locale, translations, onOpen, filters, onSearch, onName }: LogFeedProps) {
  const [logs, setLogs] = useState<ApiLog[]>([]);
  const [total, setTotal] = useState(0);
  const query = filterParams(filters).toString();
  const filtered = hasFilters(filters);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<FeedState>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async (after: string | null, signal?: AbortSignal) => {
    const params = new URLSearchParams(query);
    params.set('limit', String(PAGE_SIZE));
    if (after) params.set('cursor', after);
    const page = await apiRequest<Page<ApiLog> & { total: number }>(`/api/logs?${params.toString()}`, { signal });
    setLogs((current) => (after ? [...current, ...page.items] : page.items));
    setCursor(page.nextCursor);
    setTotal(page.total);
  }, [query]);

  const reload = useCallback((signal?: AbortSignal) => {
    setState({ kind: 'loading' });
    load(null, signal)
      .then(() => setState({ kind: 'ready' }))
      .catch((error: unknown) => {
        if (!isAbortError(error)) setState({ kind: 'error', error });
      });
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      await load(cursor);
    } catch (error: unknown) {
      setState({ kind: 'error', error });
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <section className="log-feed" aria-labelledby="archive-heading" aria-busy={state.kind === 'loading' || loadingMore}>
      <h2 id="archive-heading">{translations.archiveHeading}</h2>
      <LogSearch filters={filters} translations={translations} onSearch={onSearch} />
      <div role="status" aria-live="polite" className="log-feed-status">
        {state.kind === 'loading' && <p className="loading-note">{translations.loadingLogs}</p>}
        {state.kind === 'ready' && logs.length === 0 && <p className="empty-note">{filtered ? translations.noMatches : translations.noLogsYet}</p>}
        {state.kind === 'ready' && filtered && logs.length > 0 && <p className="log-feed-count">{formatTranslation(translations.searchResults, { count: total })}</p>}
      </div>
      {state.kind === 'error' && (
        <div className="log-feed-error">
          <p className="error-note" role="alert">{translations.logsLoadError} {errorText(state.error, translations)}</p>
          <button className="button button-secondary" type="button" onClick={() => reload()}>{translations.retry}</button>
        </div>
      )}
      {logs.length > 0 && (
        <ol className="log-list">
          {logs.map((log) => (
            <li key={log.id}><LogCard log={log} locale={locale} translations={translations} onOpen={onOpen} onName={onName} /></li>
          ))}
        </ol>
      )}
      {cursor && state.kind === 'ready' && (
        <button className="button button-secondary log-feed-more" type="button" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? translations.loadingLogs : translations.loadMore}
        </button>
      )}
    </section>
  );
}
