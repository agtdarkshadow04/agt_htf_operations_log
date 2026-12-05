import { useCallback, useEffect, useState } from 'react';
import type { DiscordAdminStatus, IamStatus } from '../lib/api';
import { apiRequest } from '../lib/client';
import { formatTranslation } from '../translations';
import { errorMessage, useAdmin } from './context';

/** Where the operator sets what AGT sign-in is missing (IAM-1). */
const iamMissingName = (missing: IamStatus['missing'][number]) =>
  (missing === 'apiKey' ? 'AGT_HTF_OPERATIONS_LOG_IAM_API_KEY' : `iam.${missing}`);

/** Where the operator sets what Discord announcements are missing (#36). */
const discordMissingName = (missing: DiscordAdminStatus['missing'][number]) =>
  (missing === 'webhookUrl' ? 'AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL' : 'site.publicUrl');

interface SettingState {
  key: string;
  value: unknown;
  source: 'config' | 'dashboard' | 'default';
  locked: boolean;
  default: unknown;
  description: string;
}

/**
 * Dashboard settings. Keys defined in config.yaml are shown read-only; the
 * server also rejects changes to them (409), so this is only a convenience.
 */
export function SettingsPanel() {
  const admin = useAdmin();
  const { t } = admin;
  const [states, setStates] = useState<SettingState[]>([]);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [message, setMessage] = useState<{ error: boolean; text: string }>({ error: false, text: '' });
  const [iam, setIam] = useState<IamStatus | null>(null);
  const [discord, setDiscord] = useState<DiscordAdminStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ error: boolean; text: string }>({ error: false, text: '' });

  // IAM-1: AGT sign-in's status, next to its toggle; #36: Discord announcements' status, next to theirs.
  const loadIam = useCallback(async () => {
    try {
      setIam(await apiRequest<IamStatus>('/api/admin/iam'));
    } catch {
      setIam(null);
    }
    try {
      setDiscord(await apiRequest<DiscordAdminStatus>('/api/admin/discord'));
    } catch {
      setDiscord(null);
    }
  }, []);

  const sendTest = async () => {
    setTesting(true);
    setTestResult({ error: false, text: '' });
    try {
      const result = await apiRequest<{ sent: boolean; error: string }>('/api/admin/discord/test', { method: 'POST' });
      setTestResult(result.sent ? { error: false, text: t.discordTestSent } : { error: true, text: formatTranslation(t.discordTestFailed, { reason: result.error }) });
    } catch (error) {
      setTestResult({ error: true, text: errorMessage(error, admin) });
    } finally {
      setTesting(false);
    }
  };

  const load = useCallback(async () => {
    void loadIam();
    try {
      setStates(await apiRequest<SettingState[]>('/api/admin/settings'));
      setDraft({});
    } catch (error) {
      setMessage({ error: true, text: errorMessage(error, admin) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (values: Record<string, unknown>) => {
    try {
      setStates(await apiRequest<SettingState[]>('/api/admin/settings', { method: 'PUT', json: { values } }));
      setDraft({});
      void loadIam();
      setMessage({ error: false, text: t.saved });
    } catch (error) {
      setMessage({ error: true, text: errorMessage(error, admin) });
    }
  };

  const sourceLabel = (state: SettingState) =>
    state.source === 'config' ? t.setInConfig : state.source === 'dashboard' ? t.sourceDashboard : t.sourceDefault;

  return (
    <section className="admin-panel" aria-labelledby="settings-title">
      <h2 id="settings-title">{t.tabSettings}</h2>
      <p>{t.settingsIntro}</p>
      <div>
        {states.map((state) => {
          const value = state.key in draft ? draft[state.key] : state.value;
          const set = (next: unknown) => setDraft({ ...draft, [state.key]: next });
          return (
            <div key={state.key} className="setting-row">
              <div>
                <code>{state.key}</code>
                <p className="field-help">{state.description}</p>
                <p className="field-help">{sourceLabel(state)}</p>
                {state.key === 'iam.enabled' && iam && (
                  <p className={iam.enabled && !iam.available ? 'admin-notice danger' : 'admin-notice'} role="status">
                    {iam.available ? t.iamStatusAvailable : !iam.enabled ? t.iamStatusOff
                      : formatTranslation(t.iamStatusMissing, { missing: iam.missing.map(iamMissingName).join(', ') })}
                  </p>
                )}
                {state.key === 'discord.enabled' && discord && (
                  <>
                    <p className={discord.enabled && !discord.available ? 'admin-notice danger' : 'admin-notice'} role="status">
                      {discord.available ? t.discordStatusAvailable : !discord.enabled ? t.discordStatusOff
                        : formatTranslation(t.discordStatusMissing, { missing: discord.missing.map(discordMissingName).join(', ') })}
                    </p>
                    <p className="field-help">{formatTranslation(t.discordCounts, discord.announcements)}</p>
                    {discord.available && (
                      <div className="admin-toolbar">
                        <button className="button button-secondary" type="button" disabled={testing} onClick={() => void sendTest()}>{t.discordTest}</button>
                      </div>
                    )}
                    <div role="status">{testResult.text && !testResult.error && <p className="settings-import-status">{testResult.text}</p>}</div>
                    {testResult.text && testResult.error && <p className="error-note" role="alert">{testResult.text}</p>}
                  </>
                )}
              </div>
              <div className="admin-toolbar">
                {typeof state.default === 'boolean' ? (
                  <label className="admin-checkbox">
                    <input type="checkbox" checked={Boolean(value)} disabled={state.locked}
                      onChange={(change) => set(change.target.checked)} aria-label={state.key} />
                    {state.key}
                  </label>
                ) : (
                  <label className="field">
                    <span>{state.key}</span>
                    <input
                      type={typeof state.default === 'number' ? 'number' : 'text'}
                      value={String(value ?? '')}
                      readOnly={state.locked}
                      aria-readonly={state.locked}
                      onChange={(change) => set(typeof state.default === 'number' ? Number(change.target.value) : change.target.value)}
                    />
                  </label>
                )}
                {!state.locked && state.source === 'dashboard' && (
                  <button className="button button-secondary" type="button" onClick={() => void save({ [state.key]: null })}>
                    {t.resetDefault}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="admin-toolbar">
        <button className="button button-primary" type="button" disabled={Object.keys(draft).length === 0} onClick={() => void save(draft)}>
          {t.saveSettings}
        </button>
        {message.text && <p className={message.error ? 'error-note' : 'settings-import-status'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      </div>
    </section>
  );
}
