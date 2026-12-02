import type { MouseEvent } from 'react';
import type { ApiLog } from '../lib/api';
import { agtStardate } from '../lib/logFields';
import { formatLogDate, logExcerpt, logHref, logPlaces } from '../lib/logView';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import type { NamePage } from '../lib/logSearch';
import { ExternalImage } from './ExternalImage';
import { NameLink, withName } from './NameLink';

/** The translated label of a stored English value (significance, event type), or the value itself. */
export function labelOf(translations: Translations, prefix: 'significance' | 'eventType', value: string): string {
  return (translations as Record<string, string>)[`${prefix}.${value}`] ?? value;
}

/** Follows an in-app link without reloading, unless the reader asked for a new tab or window. */
export function inAppClick(event: MouseEvent<HTMLAnchorElement>, open: () => void): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  open();
}

interface LogCardProps {
  log: ApiLog;
  locale: string;
  translations: Translations;
  onOpen: (id: string) => void;
  /** A preview of a log being written (#9): the title is not a link. */
  preview?: boolean;
  /** Opens a traveller's page (#14); without it the reporter's name is plain text. */
  onName?: (page: NamePage) => void;
}

/** One log in the feed. */
export function LogCard({ log, locale, translations, onOpen, preview = false, onName }: LogCardProps) {
  const image = log.images[0];
  const headingId = `log-card-${log.id}`;
  const stardate = agtStardate(log.startDate);
  return (
    <article className="log-card" aria-labelledby={headingId}>
      {image && (
        <ExternalImage className="log-card-image" src={image.url} alt={image.caption} fallback={translations.imageUnavailable} />
      )}
      <div className="log-card-body">
        <p className="log-badges">
          <span className={`log-badge significance-${log.significance.toLowerCase().replace(/\s+/g, '-')}`}>
            {labelOf(translations, 'significance', log.significance)}
          </span>
          <span className="log-badge">{labelOf(translations, 'eventType', log.eventType)}</span>
        </p>
        <h3 id={headingId}>
          {preview ? log.title : <a href={logHref(log.id)} onClick={(event) => inAppClick(event, () => onOpen(log.id))}>{log.title}</a>}
        </h3>
        <p className="log-date">
          <time dateTime={log.startDate}>{formatLogDate(log.startDate, locale)}</time>
          {stardate && <span> · {formatTranslation(translations.stardate, { stardate })}</span>}
        </p>
        {logPlaces(log).length > 0 && <p className="log-places">{logPlaces(log).join(' › ')}</p>}
        <p className="log-excerpt">{logExcerpt(log.body)}</p>
        <p className="log-reporter">
          {onName && log.reportingTraveller
            ? withName(translations.reportedBy, <NameLink page={{ kind: 'traveller', name: log.reportingTraveller }} onOpen={onName} />)
            : formatTranslation(translations.reportedBy, { name: log.reportingTraveller })}
        </p>
      </div>
    </article>
  );
}
