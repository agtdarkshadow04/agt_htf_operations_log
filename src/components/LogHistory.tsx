import type { LogEventView } from '../lib/api';
import { formatTimestamp } from '../lib/logView';
import type { Translations } from '../translations';

/** A log's history (#9, `log_events`), oldest first, for its author and Archivists. */
export function LogHistory({ events, translations: t, locale, offsetMinutes }: {
  events: LogEventView[];
  translations: Translations;
  locale: string;
  offsetMinutes: number;
}) {
  if (events.length === 0) return null;
  return (
    <section className="log-history" aria-labelledby="log-history-title">
      <h2 id="log-history-title">{t.history}</h2>
      <ol>
        {events.map((event) => (
          <li key={event.id}>
            <p>
              <strong>{(t as Record<string, string>)[`event.${event.action}`] ?? event.action}</strong>
              {' · '}{event.actorName}
              {' · '}<time dateTime={event.createdAt}>{formatTimestamp(event.createdAt, locale, offsetMinutes)}</time>
            </p>
            {event.note && <p className="log-history-note">{event.note}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The latest review note on a log, for the author's list. */
export function latestNote(events: LogEventView[]): LogEventView | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (['changes_requested', 'rejected', 'unpublished', 'revision_changes_requested', 'revision_rejected'].includes(event.action) && event.note) return event;
    if (['submitted', 'resubmitted', 'published', 'revision_submitted', 'revision_accepted', 'revision_withdrawn'].includes(event.action)) return null;
  }
  return null;
}
