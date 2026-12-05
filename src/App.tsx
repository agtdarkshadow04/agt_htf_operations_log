import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemberLogCounts, MemberSession, PublicSettings } from './lib/api';
import { roleAtLeast } from './lib/api';
import { apiRequest } from './lib/client';
import { logHref, logIdFromSearch, pageFromSearch, pageHref, pageIdFromSearch } from './lib/logView';
import { emptyFilters, feedHref, filtersFromSearch, nameFilters, namePageOf } from './lib/logSearch';
import type { LogFilters, NamePage } from './lib/logSearch';
import { NameRecord } from './components/NameRecord';
import { TimelinePage } from './components/TimelinePage';
import { StatsPage } from './components/StatsPage';
import type { PageName } from './lib/logView';
import { getMemberLogCounts, getMemberSession } from './lib/memberApi';
import { loadSettings, resolveTimeZone, saveSettings } from './lib/settings';
import { safeHttpUrl } from './lib/validation';
import { formatTranslation, getTranslations } from './translations';
import { AccountDialog } from './components/AccountDialog';
import { BugIcon, ExternalLinkIcon, HistoryIcon, SettingsIcon, UserIcon } from './components/Icons';
import { inAppClick } from './components/LogCard';
import { LogFeed } from './components/LogFeed';
import { LogPage } from './components/LogPage';
import { MaintenanceNotice } from './components/MaintenanceNotice';
import { SettingsModal } from './components/SettingsModal';
import { ManagePage, MyLogsPage, ReviewPage } from './components/MemberLogPages';
import { SignInPage } from './components/SignInPage';
import { WritePage } from './components/WritePage';

/** Used until `GET /api/settings/public` answers, and if it fails: the defaults of `EDITABLE_SETTINGS`. */
/** The Atom feed of published logs (#15). */
const ATOM_FEED = '/api/published-logs.atom';

const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  siteTitle: 'HTF Operations Log',
  supportUrl: 'https://www.nms-agt.com/support',
  historyAppUrl: 'https://history.nms-agt.com',
  maintainerName: 'HTF Internal Records Division',
  maintainerUrl: 'https://www.nms-htf.com/about/divisions/internal-records',
  htfUrl: 'https://www.nms-htf.com',
  iam: { signIn: false },
  atomFeed: false,
  discord: { available: false },
  uploads: { enabled: false, maxImageBytes: 10 * 1024 * 1024 },
};

/** Links from the settings are shown only as absolute http(s) URLs (SEC-13). */
const linkOrNull = (value: string) => safeHttpUrl(value);

function App() {
  const [settings, setSettings] = useState(loadSettings);
  const [publicSettings, setPublicSettings] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [showSettings, setShowSettings] = useState(false);
  const [logId, setLogId] = useState(() => logIdFromSearch(window.location.search));
  const [page, setPage] = useState<PageName | null>(() => pageFromSearch(window.location.search));
  /** The signed-in member; undefined until `GET /api/member/session` answers (MEM-8). */
  const [member, setMember] = useState<MemberSession | null | undefined>(undefined);
  const [showAccount, setShowAccount] = useState(false);
  const [status, setStatus] = useState('');
  /** The log a page is about (`?page=write&id=`). */
  const [pageId, setPageId] = useState(() => pageIdFromSearch(window.location.search));
  /** The feed's search and filters, kept in the address bar (#13, FE-4). */
  const [filters, setFilters] = useState<LogFilters>(() => filtersFromSearch(window.location.search));
  /** A status message handed to the next page, e.g. "Submitted for review." on My logs. */
  const [pageMessage, setPageMessage] = useState('');
  /** The header badges (#9): logs waiting for the member, and for Archivists the review queue. */
  const [counts, setCounts] = useState<MemberLogCounts | null>(null);
  /** Counts navigations, so following a link to the page already shown loads it afresh. */
  const [visit, setVisit] = useState(0);
  const pageHeadingRef = useRef<HTMLHeadingElement>(null);
  const returnedToFeed = useRef(false);
  /** Counts returns to the feed, so its heading takes the focus even when the feed was already showing (#43). */
  const [feedVisit, setFeedVisit] = useState(0);
  const translations = getTranslations(settings.locale);
  /** The member pages, shown after sign-in (#9, #44). */
  const memberPage = page === 'write' || page === 'my-logs' || page === 'review' || page === 'manage';

  // No router (STACK-2): `?log=<id>` opens a log (FE-4); history navigation follows the URL.
  useEffect(() => {
    const follow = () => {
      setLogId(logIdFromSearch(window.location.search));
      setPage(pageFromSearch(window.location.search));
      setPageId(pageIdFromSearch(window.location.search));
      setFilters(filtersFromSearch(window.location.search));
      setPageMessage('');
    };
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, []);

  const openLog = useCallback((id: string) => {
    window.history.pushState(null, '', logHref(id));
    setLogId(id);
    setPage(null);
    window.scrollTo(0, 0);
  }, []);

  const showFeed = useCallback(() => {
    window.history.pushState(null, '', '/');
    returnedToFeed.current = true;
    setFeedVisit((visit) => visit + 1);
    setLogId(null);
    setPage(null);
    setFilters(emptyFilters());
  }, []);

  /** Searches the feed: a new address, so the search can be shared and Back returns to the previous one (#13). */
  const searchFeed = useCallback((next: LogFilters) => {
    window.history.pushState(null, '', feedHref(next));
    setFilters(next);
  }, []);

  /** Opens a traveller's or a civilization's page (#14): the feed of their logs under their record. */
  /** Opens the feed with these filters from any page: a search, or a name's page (#14), or a statistics row (#18). */
  const openSearch = useCallback((next: LogFilters) => {
    window.history.pushState(null, '', feedHref(next));
    setLogId(null);
    setPage(null);
    setFilters(next);
    window.scrollTo(0, 0);
  }, []);
  const openName = useCallback((name: NamePage) => openSearch(nameFilters(name)), [openSearch]);
  const namePage = namePageOf(filters);

  /** Opens one of the `?page=` pages (FE-4). */
  const openPage = useCallback((next: PageName, id?: string, message = '') => {
    window.history.pushState(null, '', pageHref(next, id || undefined));
    setLogId(null);
    setPage(next);
    setPageId(id || null);
    setPageMessage(message);
    setStatus('');
    setVisit((current) => current + 1);
    window.scrollTo(0, 0);
  }, []);
  const openSignIn = useCallback(() => openPage('login'), [openPage]);

  const refreshCounts = useCallback(() => {
    if (!member) { setCounts(null); return; }
    getMemberLogCounts().then(setCounts).catch(() => setCounts(null));
  }, [member]);
  useEffect(refreshCounts, [refreshCounts]);

  useEffect(() => {
    const controller = new AbortController();
    getMemberSession(controller.signal).then(setMember).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        console.error('Unable to load the member session', error);
        setMember(null);
      }
    });
    return () => controller.abort();
  }, []);

  // Back on the feed, focus moves to its heading (A11Y-3).
  useEffect(() => {
    if (logId === null && page === null && returnedToFeed.current) {
      returnedToFeed.current = false;
      pageHeadingRef.current?.focus();
    }
  }, [logId, page, feedVisit]);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<PublicSettings>('/api/settings/public', { signal: controller.signal })
      .then(setPublicSettings)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) console.error('Unable to load the public settings', error);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    try {
      saveSettings(settings);
    } catch (error: unknown) {
      console.error('Unable to save the display settings', error);
    }
  }, [settings]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.fontSize = `${Number.parseFloat(settings.fontScale) * 100}%`;
    root.lang = settings.locale;
    document.title = publicSettings.siteTitle || translations.productName;
  }, [settings.fontScale, settings.locale, translations.productName, publicSettings.siteTitle]);

  const offsetMinutes = resolveTimeZone(settings.timeZone).offsetMinutes;
  /** Follows an in-app link without reloading, unless the reader asked for a new tab or window. */
  const followLink = (event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; preventDefault: () => void }, open: () => void) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open();
  };
  // Feed readers find the Atom feed from the page itself (#15), while it is served.
  useEffect(() => {
    if (!publicSettings.atomFeed) return undefined;
    const link = document.createElement('link');
    link.rel = 'alternate';
    link.type = 'application/atom+xml';
    link.href = ATOM_FEED;
    link.title = publicSettings.siteTitle;
    document.head.append(link);
    return () => link.remove();
  }, [publicSettings.atomFeed, publicSettings.siteTitle]);

  const historyAppUrl = linkOrNull(publicSettings.historyAppUrl);
  const supportUrl = linkOrNull(publicSettings.supportUrl);
  const maintainerUrl = linkOrNull(publicSettings.maintainerUrl);
  const htfUrl = linkOrNull(publicSettings.htfUrl);
  const footerLinks = [
    { href: htfUrl, label: translations.htfWebsite },
    { href: supportUrl, label: translations.support },
    { href: historyAppUrl, label: translations.historyApp },
    { href: '/api/published-logs.csv', label: translations.publishedCsv },
    { href: publicSettings.atomFeed ? ATOM_FEED : null, label: translations.atomFeed },
  ].filter((link): link is { href: string; label: string } => link.href !== null);
  const maintainerName = publicSettings.maintainerName.trim();

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {translations.skipToContent}
      </a>

      <header className="site-header">
        <div className="header-content">
          {/* The brand leads home (#43): the unfiltered feed, opened in place unless the reader asks for a new tab. Its
              name is the visible lockup plus "home page", so the visible words stay in the name (WCAG 2.5.3). */}
          <a className="brand-lockup" href="/" onClick={(event) => inAppClick(event, showFeed)}>
            <img className="brand-emblem" src="/HtfLogo-256.webp" alt="" aria-hidden="true" />
            <span className="brand-text">
              <span className="brand-name">{translations.brandName}</span>
              <span className="product-name">{translations.productLockup}</span>
              <span className="sr-only">{translations.homeLink}</span>
            </span>
          </a>

          <div className="header-actions">
            {historyAppUrl && (
              <a
                className="icon-link"
                href={historyAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={translations.openHistoryApp}
                title={translations.openHistoryApp}
              >
                <HistoryIcon />
              </a>
            )}
            {supportUrl && (
              <a
                className="icon-link"
                href={supportUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={translations.contactSupport}
                title={translations.contactSupport}
              >
                <BugIcon />
              </a>
            )}
            {member ? (
              <button
                className="icon-link account-button"
                type="button"
                onClick={() => setShowAccount(true)}
                title={formatTranslation(translations.openAccount, { name: member.displayName, role: translations[`role.${member.role}`] })}
                aria-haspopup="dialog"
                aria-expanded={showAccount}
                aria-controls="account-dialog"
              >
                <UserIcon />
                {/* The accessible name is the visible text, after a hidden "Your account" (WCAG 2.5.3). */}
                <span className="sr-only">{translations.accountTitle}: </span>
                <span className="account-button-text">
                  <span className="account-button-name">{member.displayName}</span>
                  <span className="account-button-role">{translations[`role.${member.role}`]}</span>
                </span>
              </button>
            ) : member === null && page !== 'login' && (
              <a
                className="icon-link"
                href={pageHref('login')}
                onClick={(event) => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  openSignIn();
                }}
                aria-label={translations.signIn}
                title={translations.signIn}
              >
                <UserIcon />
              </a>
            )}
            <button
              className="icon-link"
              type="button"
              onClick={() => setShowSettings(true)}
              aria-label={translations.openSettings}
              aria-haspopup="dialog"
              aria-expanded={showSettings}
              aria-controls="settings-dialog"
              title={translations.settings}
            >
              <SettingsIcon />
            </button>
          </div>
        </div>
        <div className="header-divider" />
      </header>

      <MaintenanceNotice className="maintenance-notice" text={translations.maintenanceNotice} />

      <main id="main-content" className="main-content">
        {member && (
          <nav className="member-nav" aria-label={translations.memberNav}>
            <a href={pageHref('write')} aria-current={page === 'write' ? 'page' : undefined} onClick={(event) => followLink(event, () => openPage('write'))}>
              {translations.newLog}
            </a>
            <a href={pageHref('my-logs')} aria-current={page === 'my-logs' ? 'page' : undefined} onClick={(event) => followLink(event, () => openPage('my-logs'))}>
              {translations.myLogs}
              {counts !== null && counts.changesRequested > 0 && (
                <span className="nav-badge" aria-label={formatTranslation(translations.myLogsBadge, { count: counts.changesRequested })}>{counts.changesRequested}</span>
              )}
            </a>
            {roleAtLeast(member.role, 'Archivist') && (
              <a href={pageHref('review')} aria-current={page === 'review' ? 'page' : undefined} onClick={(event) => followLink(event, () => openPage('review'))}>
                {translations.review}
                {counts?.review ? (
                  <span className="nav-badge" aria-label={formatTranslation(translations.reviewBadge, { count: counts.review })}>{counts.review}</span>
                ) : null}
              </a>
            )}
            {roleAtLeast(member.role, 'Manager') && (
              <a href={pageHref('manage')} aria-current={page === 'manage' ? 'page' : undefined} onClick={(event) => followLink(event, () => openPage('manage'))}>
                {translations.manage}
              </a>
            )}
          </nav>
        )}
        <div role="status" className="member-status">{status && <p className="success-note">{status}</p>}</div>
        {page === 'stats' ? (
          <StatsPage translations={translations} onSearch={openSearch} />
        ) : page === 'timeline' ? (
          <TimelinePage locale={settings.locale} translations={translations} historyAppUrl={historyAppUrl} onOpen={openLog} />
        ) : memberPage && member === undefined ? (
          <p className="loading-note" role="status">{translations.loadingLogs}</p>
        ) : memberPage && member ? (
          page === 'write' ? (
            <WritePage key={`${pageId ?? 'new'}-${visit}`} id={pageId} member={member} translations={translations} locale={settings.locale}
              offsetMinutes={offsetMinutes} uploads={publicSettings.uploads}
              onCreated={(id) => window.history.replaceState(null, '', pageHref('write', id))}
              onDone={(message) => { refreshCounts(); openPage('my-logs', undefined, message); }} />
          ) : page === 'my-logs' ? (
            <MyLogsPage key={`mine-${visit}`} discordAvailable={publicSettings.discord.available} translations={translations} locale={settings.locale} offsetMinutes={offsetMinutes}
              onEdit={(id) => openPage('write', id)} onChanged={refreshCounts} initialMessage={pageMessage} />
          ) : page === 'manage' ? (
            roleAtLeast(member.role, 'Manager') ? (
              <ManagePage key={`manage-${visit}`} discordAvailable={publicSettings.discord.available} translations={translations} locale={settings.locale} offsetMinutes={offsetMinutes}
                onEdit={(id) => openPage('write', id)} onChanged={refreshCounts} initialMessage={pageMessage} />
            ) : <p className="error-note" role="alert">{translations['error.forbidden']}</p>
          ) : (
            <ReviewPage key={`queue-${visit}`} discordAvailable={publicSettings.discord.available} translations={translations} locale={settings.locale} offsetMinutes={offsetMinutes}
              onEdit={(id) => openPage('write', id)} onChanged={refreshCounts} initialMessage={pageMessage} />
          )
        ) : page === 'login' || memberPage ? (
          <SignInPage
            translations={translations}
            agtSignIn={publicSettings.iam.signIn}
            onSignedIn={(signedIn) => {
              setMember(signedIn);
              // From a member page, stay on it; from the sign-in page, back to the feed.
              if (page === 'login') showFeed();
              setStatus(formatTranslation(translations.signedInAs, { name: signedIn.displayName }));
            }}
          />
        ) : logId !== null ? (
          <LogPage id={logId} locale={settings.locale} translations={translations} historyAppUrl={historyAppUrl} onBack={showFeed}
            member={member ?? null} offsetMinutes={offsetMinutes} onChanged={refreshCounts} onName={openName}
            onEdit={(id) => openPage('write', id)} />
        ) : (
          <>
            {namePage ? (
              <NameRecord page={namePage} locale={settings.locale} translations={translations} onBack={showFeed} />
            ) : (
              <section className="intro" aria-labelledby="page-heading">
                <h1 id="page-heading" ref={pageHeadingRef} tabIndex={-1}>{translations.pageHeading}</h1>
                <p>{translations.pageIntro}</p>
                <p className="intro-links">
                  <a className="button button-secondary" href={pageHref('timeline')} onClick={(event) => followLink(event, () => openPage('timeline'))}>
                    {translations.openTimeline}
                  </a>
                  <a className="button button-secondary" href={pageHref('stats')} onClick={(event) => followLink(event, () => openPage('stats'))}>
                    {translations.statistics}
                  </a>
                </p>
              </section>
            )}

            {historyAppUrl && (
              <section className="history-app-panel" aria-labelledby="history-app-heading">
                <h2 id="history-app-heading">{translations.historyAppHeading}</h2>
                <p>{translations.historyAppText}</p>
                <a className="button button-primary" href={historyAppUrl} target="_blank" rel="noopener noreferrer">
                  <span>{translations.openHistoryApp}</span>
                  <ExternalLinkIcon />
                </a>
              </section>
            )}

            <LogFeed locale={settings.locale} translations={translations} onOpen={openLog} filters={filters} onSearch={searchFeed} onName={openName} />
          </>
        )}
      </main>

      <footer className="site-footer">
        <div className="footer-content">
          <nav className="footer-links" aria-label={translations.footerLinks}>
            {footerLinks.map((link, index) => (
              <span key={link.href} className="footer-link">
                {index > 0 && <span className="footer-separator" aria-hidden="true">|</span>}
                <a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a>
              </span>
            ))}
          </nav>
          <p className="footer-subgroup">{translations.agtSubgroup}</p>
          {maintainerName && (
            <p className="footer-maintainer">
              {maintainerUrl ? (
                <a href={maintainerUrl} target="_blank" rel="noopener noreferrer">
                  {formatTranslation(translations.maintainedBy, { name: maintainerName })}
                </a>
              ) : formatTranslation(translations.maintainedBy, { name: maintainerName })}
            </p>
          )}
        </div>
      </footer>

      {showAccount && member && (
        <AccountDialog
          member={member}
          translations={translations}
          onClose={() => setShowAccount(false)}
          onChanged={setMember}
          onSignedOut={() => {
            setShowAccount(false);
            setMember(null);
            setStatus(translations.signedOut);
          }}
        />
      )}

      {showSettings && (
        <SettingsModal settings={settings} onChange={setSettings} onClose={() => setShowSettings(false)} />
      )}
    </div>
  );
}

export default App;
