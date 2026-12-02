import { useEffect, useState } from 'react';
import type { PublicSettings } from './lib/api';
import { apiRequest } from './lib/client';
import { loadSettings, saveSettings } from './lib/settings';
import { safeHttpUrl } from './lib/validation';
import { formatTranslation, getTranslations } from './translations';
import { BugIcon, ExternalLinkIcon, HistoryIcon, SettingsIcon } from './components/Icons';
import { MaintenanceNotice } from './components/MaintenanceNotice';
import { SettingsModal } from './components/SettingsModal';

/** Used until `GET /api/settings/public` answers, and if it fails: the defaults of `EDITABLE_SETTINGS`. */
const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  siteTitle: 'HTF Operations Log',
  supportUrl: 'https://www.nms-agt.com/support',
  historyAppUrl: 'https://history.nms-agt.com',
  maintainerName: 'HTF Internal Records Division',
  maintainerUrl: 'https://www.nms-htf.com/about/divisions/internal-records',
  htfUrl: 'https://www.nms-htf.com',
};

/** Links from the settings are shown only as absolute http(s) URLs (SEC-13). */
const linkOrNull = (value: string) => safeHttpUrl(value);

function App() {
  const [settings, setSettings] = useState(loadSettings);
  const [publicSettings, setPublicSettings] = useState<PublicSettings>(DEFAULT_PUBLIC_SETTINGS);
  const [showSettings, setShowSettings] = useState(false);
  const translations = getTranslations(settings.locale);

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

  const historyAppUrl = linkOrNull(publicSettings.historyAppUrl);
  const supportUrl = linkOrNull(publicSettings.supportUrl);
  const maintainerUrl = linkOrNull(publicSettings.maintainerUrl);
  const htfUrl = linkOrNull(publicSettings.htfUrl);
  const footerLinks = [
    { href: htfUrl, label: translations.htfWebsite },
    { href: supportUrl, label: translations.support },
    { href: historyAppUrl, label: translations.historyApp },
  ].filter((link): link is { href: string; label: string } => link.href !== null);
  const maintainerName = publicSettings.maintainerName.trim();

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {translations.skipToContent}
      </a>

      <header className="site-header">
        <div className="header-content">
          <div className="brand-lockup">
            <img className="brand-emblem" src="/HtfLogo-256.webp" alt="" aria-hidden="true" />
            <div>
              <p className="brand-name">{translations.brandName}</p>
              <p className="product-name">{translations.productLockup}</p>
            </div>
          </div>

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
        <section className="intro" aria-labelledby="page-heading">
          <h1 id="page-heading">{translations.pageHeading}</h1>
          <p>{translations.pageIntro}</p>
        </section>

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

        <section className="state-panel" aria-labelledby="archive-heading">
          <h2 id="archive-heading">{translations.archiveHeading}</h2>
          <p>{translations.archiveComingSoon}</p>
        </section>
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

      {showSettings && (
        <SettingsModal settings={settings} onChange={setSettings} onClose={() => setShowSettings(false)} />
      )}
    </div>
  );
}

export default App;
