import { useEffect, useRef, useState } from 'react';
import type { ApiLog, MemberSession } from '../lib/api';
import { roleAtLeast } from '../lib/api';
import { ApiError, apiRequest, isAbortError } from '../lib/client';
import { errorText } from '../lib/errors';
import { agtStardate, portalCode } from '../lib/logFields';
import { formatLogDate, logPlaces } from '../lib/logView';
import { safeHttpUrl } from '../lib/validation';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import { ExternalImage } from './ExternalImage';
import { ChevronLeftIcon, ExternalLinkIcon } from './Icons';
import { inAppClick, labelOf } from './LogCard';
import { LogReviewPanel } from './LogReviewPanel';
import type { NamePage } from '../lib/logSearch';
import { NameLink, NameList, withName } from './NameLink';

interface LogPageProps {
  id: string;
  locale: string;
  translations: Translations;
  historyAppUrl: string | null;
  onBack: () => void;
  /** The signed-in member: a log's author and Archivists also see its status and history (#9). */
  member?: MemberSession | null;
  offsetMinutes?: number;
  /** A review action changed something the header badges count. */
  onChanged?: () => void;
  /** Opens a traveller's or a civilization's page (#14). */
  onName?: (page: NamePage) => void;
  /** Opens the write page: a Manager's direct edit, or a proposed change (#44). */
  onEdit?: (id: string) => void;
}

type PageState = { kind: 'loading' } | { kind: 'missing' } | { kind: 'error'; error: unknown } | { kind: 'ready'; log: ApiLog };

/** One published log (`?log=<id>`, FE-4), with everything the sheet records about it. */
export function LogPage({ id, locale, translations, historyAppUrl, onBack, member = null, offsetMinutes = 0, onChanged, onName, onEdit }: LogPageProps) {
  const [state, setState] = useState<PageState>({ kind: 'loading' });
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: 'loading' });
    apiRequest<ApiLog>(`/api/logs/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((log) => setState({ kind: 'ready', log }))
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setState(error instanceof ApiError && error.status === 404 ? { kind: 'missing' } : { kind: 'error', error });
      });
    return () => controller.abort();
  }, [id]);

  // A new view moves focus to its heading, so screen readers announce it (A11Y-3).
  useEffect(() => {
    if (state.kind !== 'loading') headingRef.current?.focus();
  }, [state.kind]);

  const back = (
    <a className="log-back" href="/" onClick={(event) => inAppClick(event, onBack)}>
      <ChevronLeftIcon /> <span>{translations.backToLogs}</span>
    </a>
  );

  if (state.kind === 'loading') {
    return <section className="log-page">{back}<p className="loading-note" role="status">{translations.loadingLog}</p></section>;
  }
  if (state.kind !== 'ready') {
    return (
      <section className="log-page" aria-labelledby="log-title">
        {back}
        <h1 id="log-title" ref={headingRef} tabIndex={-1}>{translations.logNotFoundHeading}</h1>
        <p className={state.kind === 'error' ? 'error-note' : 'empty-note'} role={state.kind === 'error' ? 'alert' : undefined}>
          {state.kind === 'error' ? `${translations.logsLoadError} ${errorText(state.error, translations)}` : translations.logNotFound}
        </p>
      </section>
    );
  }

  const { log } = state;
  const stardate = agtStardate(log.startDate);
  const endStardate = agtStardate(log.endDate);
  const places = logPlaces(log);
  const portal = portalCode(log.coordinates, log.planetIndex);
  const links = log.links.map((link) => safeHttpUrl(link)).filter((link): link is string => link !== null);
  return (
    <article className="log-page" aria-labelledby="log-title">
      {back}
      <p className="log-badges">
        <span className={`log-badge significance-${log.significance.toLowerCase().replace(/\s+/g, '-')}`}>
          {labelOf(translations, 'significance', log.significance)}
        </span>
        <span className="log-badge">{labelOf(translations, 'eventType', log.eventType)}</span>
      </p>
      <h1 id="log-title" ref={headingRef} tabIndex={-1}>{log.title}</h1>
      <p className="log-date">
        <time dateTime={log.startDate}>{formatLogDate(log.startDate, locale)}</time>
        {log.endDate && <> – <time dateTime={log.endDate}>{formatLogDate(log.endDate, locale)}</time></>}
        {stardate && (
          <span> · {formatTranslation(translations.stardate, { stardate: endStardate ? `${stardate} – ${endStardate}` : stardate })}</span>
        )}
      </p>
      <p className="log-reporter">
        {onName && log.reportingTraveller
          ? withName(translations.reportedBy, <NameLink page={{ kind: 'traveller', name: log.reportingTraveller }} onOpen={onName} />)
          : formatTranslation(translations.reportedBy, { name: log.reportingTraveller })}
      </p>

      <div className="log-body">
        {log.body.split(/\n\s*\n/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      </div>

      {log.images.length > 0 && (
        <div className="log-images">
          {log.images.map((image, index) => (
            <figure key={index} className="log-figure">
              <ExternalImage className="log-image" src={image.url} alt={image.caption} fallback={translations.imageUnavailable} />
              {(image.caption || image.credit) && (
                <figcaption>
                  {image.caption}
                  {image.credit && <span className="log-credit">{formatTranslation(translations.imageCredit, { credit: image.credit })}</span>}
                </figcaption>
              )}
            </figure>
          ))}
        </div>
      )}

      <dl className="log-details">
        {places.length > 0 && <><dt>{translations.location}</dt><dd>{places.join(' › ')}</dd></>}
        {log.coordinates && <><dt>{translations.galacticCoordinates}</dt><dd className="log-mono">{log.coordinates}</dd></>}
        {portal && (
          <>
            <dt>{translations.portalAddress}</dt>
            <dd className="log-portal">
              {/* UI-14: the glyphs for the eye, the hex code for screen readers, translation tools and copying. */}
              <span className="log-portal-glyphs"><span className="portal-glyphs" aria-hidden="true" translate="no">{portal}</span></span>
              <span className="portal-code-value">{portal}</span>
              {log.planetIndex === null && <small className="field-help">{translations.portalNoPlanet}</small>}
            </dd>
          </>
        )}
        {log.mentionedTravellers.length > 0 && <><dt>{translations.mentionedTravellers}</dt><dd><NameList names={log.mentionedTravellers} kind="traveller" onOpen={onName} /></dd></>}
        {log.mentionedCivilizations.length > 0 && <><dt>{translations.mentionedCivilizations}</dt><dd><NameList names={log.mentionedCivilizations} kind="civilization" onOpen={onName} /></dd></>}
      </dl>

      {links.length > 0 && (
        <section className="log-links" aria-labelledby="log-links-heading">
          <h2 id="log-links-heading">{translations.links}</h2>
          <ul>
            {links.map((link) => <li key={link}><a href={link} target="_blank" rel="noopener noreferrer">{link}</a></li>)}
          </ul>
        </section>
      )}

      {member && <LogReviewPanel id={log.id} translations={translations} locale={locale} offsetMinutes={offsetMinutes}
        manager={roleAtLeast(member.role, 'Manager')} onGone={onBack} onChanged={onChanged} onEdit={onEdit} />}

      {historyAppUrl && (
        <a className="button button-primary log-history-link" href={historyAppUrl} target="_blank" rel="noopener noreferrer">
          <span>{translations.openInHistoryApp}</span>
          <ExternalLinkIcon />
        </a>
      )}
    </article>
  );
}
