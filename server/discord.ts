/**
 * Discord announcements of first-published logs (#36), a permanent deviation from Principle 1 and SEC-14 like AGT
 * sign-in. A log's first publication queues a row in `log_announcements` in its own transaction; the sender job posts
 * it later through `DiscordClient`, the only code besides `IamClient` that makes an outbound request. The webhook URL
 * is a secret (`AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL`): never logged, stored, backed up or returned.
 */
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { ApiLog, DiscordStatus } from '../src/lib/api';
import { agtStardate } from '../src/lib/logFields';
import { logExcerpt, logPlaces } from '../src/lib/logView';
import type { AppContext } from './context';
import { setting } from './context';
import type { Db } from './db';
import * as repo from './repository';

export const DISCORD_WEBHOOK_VARIABLE = 'AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL';

/** The most of Discord's answer that is read. */
export const DISCORD_MAX_RESPONSE_BYTES = 64 * 1024;
/** Attempts before an announcement is given up (`failed`). */
export const DISCORD_MAX_ATTEMPTS = 5;
/** How often the sender looks for due announcements. */
export const DISCORD_SEND_INTERVAL_MS = 15_000;
/** Announcements sent per run, so a backlog never floods the channel at once. */
const BATCH = 5;

export const DISCORD_SENDER_JOB = { name: 'discordSender', writesData: false } as const;

const WEBHOOK_PATH = /^\/api\/webhooks\/\d{1,30}\/[A-Za-z0-9_-]{1,200}$/;
const DISCORD_HOSTS = new Set(['discord.com', 'discordapp.com']);

/** True for `localhost`, `127.0.0.0/8` and `::1`. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * The webhook URL the app accepts: `https://discord.com/api/webhooks/<id>/<token>` (or `discordapp.com`), no
 * credentials, port, query or fragment. As for `iam.baseUrl` (IAM-2), `http://` to a loopback host is accepted too,
 * so the tests can use a fake Discord.
 */
export function checkDiscordWebhookUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const discord = url.protocol === 'https:' && DISCORD_HOSTS.has(url.hostname.toLowerCase()) && url.port === '';
  const loopback = url.protocol === 'http:' && isLoopbackHost(url.hostname);
  return (discord || loopback) && !url.username && !url.password && !url.search && !url.hash
    && !value.includes('?') && !value.includes('#') && WEBHOOK_PATH.test(url.pathname);
}

/** Whether announcements are on and can work: `discord.enabled`, the webhook URL and `site.publicUrl`. */
export function discordStatus(context: Pick<AppContext, 'config' | 'discordWebhookUrl' | 'db'>): DiscordStatus {
  const missing: DiscordStatus['missing'] = [];
  if (!context.discordWebhookUrl) missing.push('webhookUrl');
  if (!context.config.publicUrl) missing.push('publicUrl');
  const enabled = setting(context as AppContext, 'discord.enabled');
  return { enabled, available: enabled && missing.length === 0, missing };
}

/** Where the operator sets a missing item. */
export const discordMissingName = (missing: DiscordStatus['missing'][number]): string =>
  missing === 'webhookUrl' ? DISCORD_WEBHOOK_VARIABLE : 'site.publicUrl';

const cut = (text: string, max: number) => {
  const characters = [...text];
  return characters.length <= max ? text : `${characters.slice(0, max - 1).join('')}…`;
};

/**
 * Discord Markdown made literal: a backslash before every character it could read as formatting, and before the dot
 * of a leading `1.` (an ordered list), so the log's text never adds bold, links, headings or lists of its own, and
 * the **Read full log** link stays the only link.
 */
export const escapeDiscordMarkdown = (text: string): string => text
  .replace(/[\\*_~`|>[\]()#<:-]/g, (character) => `\\${character}`)
  .replace(/^(\s*\d+)\./gm, '$1\\.');

/**
 * A link target Discord Markdown reads whole: its parentheses percent-encoded, so a `)` in `site.publicUrl` never ends
 * the link early (the URL check already encodes spaces).
 */
const markdownLinkTarget = (url: string): string => url.replace(/\(/g, '%28').replace(/\)/g, '%29');

/**
 * Escaped text cut to at most `max` characters, never inside an escape sequence: a `\\` and the character it escapes
 * stay together, and a cut text ends with `…`.
 */
const cutEscaped = (escaped: string, max: number): string => {
  const units = escaped.match(/\\[\s\S]|[\s\S]/gu) ?? [];
  if (units.reduce((length, unit) => length + [...unit].length, 0) <= max) return escaped;
  let length = 0;
  let text = '';
  for (const unit of units) {
    const size = [...unit].length;
    if (length + size > max - 1) break;
    text += unit;
    length += size;
  }
  return `${text}…`;
};

/** The link text under a log's excerpt. Announcements are in English, like the log content they quote. */
export const READ_FULL_LOG = 'Read full log';

/**
 * The webhook body of a published log: one embed of public fields, and no mentions, ever (`allowed_mentions`). The
 * title is plain text (Discord shows it bold); the excerpt ends with a **Read full log** link to the log's page, which
 * says plainly where the rest of a cut-off text is.
 */
export function announcementPayload(log: ApiLog, publicUrl: string, siteTitle: string): Record<string, unknown> {
  const stardate = agtStardate(log.startDate);
  const date = log.endDate && log.endDate !== log.startDate ? `${log.startDate} – ${log.endDate}` : log.startDate;
  const fields = [
    { name: 'Date', value: stardate ? `${date} (stardate ${stardate})` : date },
    { name: 'Place', value: logPlaces(log).join(' · ') },
    { name: 'Significance', value: log.significance },
    { name: 'Event type', value: log.eventType },
    { name: 'Reporting traveller', value: log.reportingTraveller },
  ].filter((field) => field.value.trim() !== '').map((field) => ({ name: field.name, value: cut(field.value, 1024), inline: field.name !== 'Place' }));
  // Discord refuses a description over 4096 characters: the excerpt gives way, the link stays whole.
  const link = `\n\n[${READ_FULL_LOG}](${markdownLinkTarget(`${publicUrl}/?log=${encodeURIComponent(log.id)}`)})`;
  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: cut(log.title, 256),
      description: `${cutEscaped(escapeDiscordMarkdown(logExcerpt(log.body, 400)), Math.max(1, 4096 - [...link].length))}${link}`,
      fields,
      footer: { text: cut(siteTitle, 2048) },
    }],
  };
}

/** The test message of the Settings tab. */
export function testPayload(publicUrl: string, siteTitle: string): Record<string, unknown> {
  return {
    allowed_mentions: { parse: [] },
    embeds: [{ title: cut(`${siteTitle}: test message`, 256), url: publicUrl, description: 'Discord announcements of first-published logs work.' }],
  };
}

/** What a send did: `ok`, or a reason code (never a response body or the URL) with Discord's wait on `429`. */
export type SendResult = { ok: true } | { ok: false; reason: string; retryAfterSeconds?: number };

class TooLarge extends Error {}

async function readText(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > DISCORD_MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new TooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Discord's wait on `429`, in seconds (1–3600): `retry_after` in the body, else `Retry-After`, else 60. */
function retryAfter(text: string, header: string | null): number {
  let seconds = Number.NaN;
  try {
    const body = JSON.parse(text) as { retry_after?: unknown };
    if (typeof body.retry_after === 'number') seconds = body.retry_after;
  } catch { /* not JSON */ }
  if (!Number.isFinite(seconds) && header && /^\d+(\.\d+)?$/.test(header.trim())) seconds = Number(header.trim());
  if (!Number.isFinite(seconds)) seconds = 60;
  return Math.min(3600, Math.max(1, Math.ceil(seconds)));
}

const isTimeout = (error: unknown) => error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');

/** Posts to the webhook: no redirects, a timeout, a 64 KiB answer limit, no retries (the sender retries). */
export class DiscordClient {
  constructor(
    private readonly webhookUrl: string,
    private readonly timeoutSeconds: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(payload: Record<string, unknown>): Promise<SendResult> {
    if (!checkDiscordWebhookUrl(this.webhookUrl)) return { ok: false, reason: 'invalid_webhook' };
    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(this.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutSeconds * 1000),
      });
      text = await readText(response);
    } catch (error) {
      if (isTimeout(error)) return { ok: false, reason: 'timeout' };
      if (error instanceof TooLarge) return { ok: false, reason: 'response_too_large' };
      return { ok: false, reason: 'unreachable' };
    }
    if (response.status >= 200 && response.status < 300) return { ok: true };
    if (response.status === 429) return { ok: false, reason: 'rate_limited', retryAfterSeconds: retryAfter(text, response.headers.get('retry-after')) };
    return { ok: false, reason: `http_${response.status}` };
  }
}

/** Seconds before the next attempt after `attempts` failed ones: 1, 2, 4, 8 minutes … at most an hour. */
export const backoffSeconds = (attempts: number): number => Math.min(3600, 60 * 2 ** Math.max(0, attempts - 1));

/** Queues the announcement of a first publication, inside the publication's transaction, when it should be sent. */
export function queueAnnouncement(context: Pick<AppContext, 'config' | 'discordWebhookUrl' | 'db'>, db: Db, logId: string, notify: boolean): boolean {
  if (!notify || !discordStatus(context).available) return false;
  repo.insertAnnouncement(db, logId);
  return true;
}

export interface SenderLog {
  warn(details: Record<string, unknown>, message: string): void;
}

/**
 * Sends the due announcements, a few at a time. A log no longer published is dropped, never sent. Discord is called
 * outside any data write; each result is recorded in its own short one (BAK-8). Returns how many were sent.
 */
export async function sendDueAnnouncements(context: AppContext, log: SenderLog, client?: DiscordClient, at = new Date()): Promise<number> {
  const status = discordStatus(context);
  if (!status.available || !context.discordWebhookUrl || !context.config.publicUrl) return 0;
  const sender = client ?? new DiscordClient(context.discordWebhookUrl, context.config.discord.timeoutSeconds);
  const lock = context.operation;
  let sent = 0;
  for (const announcement of repo.dueAnnouncements(context.db, at.toISOString(), BATCH)) {
    const published = repo.getPublishedLog(context.db, announcement.logId);
    if (!published) {
      await lock.withDataWrite(() => repo.deleteAnnouncement(context.db, announcement.id));
      continue;
    }
    const result = await sender.send(announcementPayload(published, context.config.publicUrl, setting(context, 'site.title')));
    const attempts = announcement.attempts + 1;
    await lock.withDataWrite(() => {
      if (result.ok) {
        repo.recordAnnouncementAttempt(context.db, announcement.id, { status: 'sent', error: '' });
        return;
      }
      if (attempts >= DISCORD_MAX_ATTEMPTS) {
        repo.recordAnnouncementAttempt(context.db, announcement.id, { status: 'failed', error: result.reason });
        log.warn({ source: 'discord', logId: announcement.logId, error: result.reason, attempts },
          `The Discord announcement of log ${announcement.logId} failed ${attempts} times (${result.reason}) and was given up.`);
        return;
      }
      const wait = result.retryAfterSeconds ?? backoffSeconds(attempts);
      repo.recordAnnouncementAttempt(context.db, announcement.id, {
        status: 'pending', error: result.reason, nextAttemptAt: new Date(Date.now() + wait * 1000).toISOString(),
      });
    });
    if (result.ok) sent += 1;
    // Discord asks the app to wait: the rest waits for the next run.
    if (!result.ok && result.reason === 'rate_limited') break;
  }
  return sent;
}

/** Runs the sender every `DISCORD_SEND_INTERVAL_MS` while the app runs; a run is skipped during a restore. */
export function scheduleDiscordSender(app: FastifyInstance, context: AppContext): void {
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  const logger: FastifyBaseLogger = app.log;
  const run = () => {
    if (running) return;
    running = true;
    void context.operation.runJob(DISCORD_SENDER_JOB, () => sendDueAnnouncements(context, logger))
      .catch((error: unknown) => logger.error({ source: 'discord', err: error }, 'The Discord sender failed.'))
      .finally(() => { running = false; });
  };
  app.addHook('onReady', async () => {
    timer = setInterval(run, DISCORD_SEND_INTERVAL_MS);
    timer.unref();
  });
  app.addHook('onClose', async () => {
    if (timer) clearInterval(timer);
  });
}
