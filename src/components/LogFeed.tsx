import { useCallback, useEffect, useState } from 'react';
import type { ApiLog, Page } from '../lib/api';
import { apiRequest, isAbortError } from '../lib/client';
import { errorText } from '../lib/errors';
import type { Translations } from '../translations';
import { LogCard } from './LogCard';

const PAGE_SIZE = 20;

interface LogFeedProps {
  locale: string;
  translations: Translations;
  onOpen: (id: string) => void;
}

/** The error is kept as it came, and translated when shown, so a language change needs no new request. */
type FeedState = { kind: 'loading' } | { kind: 'error'; error: unknown } | { kind: 'ready' };

/** The public feed of published logs, newest first, a page at a time (API-8). */
export function LogFeed({ locale, translations, onOpen }: LogFeedProps) {
  const [logs, setLogs] = useState<ApiLog[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<FeedState>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async (after: string | null, signal?: AbortSignal) => {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (after) query.set('cursor', after);
    const page = await apiRequest<Page<ApiLog>>(`/api/logs?${query.toString()}`, { signal });
    setLogs((current) => (after ? [...current, ...page.items] : page.items));
    setCursor(page.nextCursor);
  }, []);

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
      <div role="status" aria-live="polite" className="log-feed-status">
        {state.kind === 'loading' && <p className="loading-note">{translations.loadingLogs}</p>}
        {state.kind === 'ready' && logs.length === 0 && <p className="empty-note">{translations.noLogsYet}</p>}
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
            <li key={log.id}><LogCard log={log} locale={locale} translations={translations} onOpen={onOpen} /></li>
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
