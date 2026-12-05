import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { ConfigError, parseConfigText } from '../config';
import { DISCORD_MAX_ATTEMPTS, DiscordClient, announcementPayload, backoffSeconds, checkDiscordWebhookUrl, sendDueAnnouncements } from '../discord';
import { logStartup } from '../startup';
import { CSRF, createMember, createTestServer, memberCookie, multipart, seedLog, setupAdmin } from './helpers';
import type { TestServer } from './helpers';

// Discord announcements (#36) against a fake Discord on a loopback port. Never the real Discord.

const WEBHOOK_PATH = '/api/webhooks/123456789012345678/fake-token_ABC';

interface Call { body: Record<string, unknown>; headers: http.IncomingHttpHeaders; url: string }
let calls: Call[] = [];
/** A canned answer for the next calls, instead of `204 No Content`. */
let canned: ((response: http.ServerResponse) => void) | null = null;

const discord = http.createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    calls.push({ body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>, headers: request.headers, url: request.url ?? '' });
    if (canned) { canned(response); return; }
    response.writeHead(204).end();
  });
});

let webhookUrl = '';
before(async () => {
  await new Promise<void>((resolve) => discord.listen(0, '127.0.0.1', resolve));
  webhookUrl = `http://127.0.0.1:${(discord.address() as AddressInfo).port}${WEBHOOK_PATH}`;
});
after(async () => {
  discord.closeAllConnections();
  await new Promise((resolve) => discord.close(resolve));
});
beforeEach(() => {
  calls = [];
  canned = null;
});

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });

const ON = 'site:\n  publicUrl: https://logs.example.org\ndiscord:\n  enabled: true\n';

async function server(options: { config?: string; url?: string | null } = {}) {
  const test = await createTestServer({ config: options.config ?? ON, discordWebhookUrl: options.url === undefined ? webhookUrl : options.url });
  servers.push(test);
  const admin = await setupAdmin(test);
  const asAdmin = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, headers: Record<string, string> = CSRF) =>
    test.app.inject({ method, url, headers: { ...headers, cookie: admin }, ...(payload ? { payload } : {}) });
  return { test, admin, asAdmin };
}

const silent = { warn: () => {} };
const announcements = (test: TestServer) =>
  test.context.db.prepare('SELECT * FROM log_announcements ORDER BY created_at').all() as { log_id: string; status: string; attempts: number; last_error: string; next_attempt_at: string }[];
const submitted = (test: TestServer, overrides = {}) =>
  seedLog(test, { status: 'submitted', publishedAt: null, sortKey: null, ...overrides });
const auditDump = (test: TestServer) => JSON.stringify((test.context.logs.db.prepare('SELECT details FROM audit_log').all() as { details: string }[])
  .map((row) => JSON.parse(row.details) as unknown));

describe('the webhook URL', () => {
  it('accepts Discord webhooks over https, and http to a loopback host for tests', () => {
    for (const url of [
      'https://discord.com/api/webhooks/123/abc_DEF-9',
      'https://discordapp.com/api/webhooks/123/abc',
      'http://127.0.0.1:4183/api/webhooks/1/x',
      'http://localhost/api/webhooks/1/x',
    ]) assert.equal(checkDiscordWebhookUrl(url), true, url);
  });

  it('refuses other hosts, schemes, ports, credentials, queries, fragments and paths', () => {
    for (const url of [
      'not a url',
      'http://discord.com/api/webhooks/123/abc',
      'https://discord.com:8443/api/webhooks/123/abc',
      'https://evil.example/api/webhooks/123/abc',
      'https://discord.com.evil.example/api/webhooks/123/abc',
      'https://user:pass@discord.com/api/webhooks/123/abc',
      'https://discord.com/api/webhooks/123/abc?wait=true',
      'https://discord.com/api/webhooks/123/abc#x',
      'https://discord.com/api/webhooks/123/abc/slack',
      'https://discord.com/api/webhooks/abc/abc',
      'http://10.0.0.1/api/webhooks/1/x',
    ]) assert.equal(checkDiscordWebhookUrl(url), false, url);
  });
});

describe('the configuration', () => {
  it('limits discord.timeoutSeconds to 1–60 and refuses unknown keys', () => {
    assert.doesNotThrow(() => parseConfigText('discord:\n  timeoutSeconds: 60\n'));
    assert.throws(() => parseConfigText('discord:\n  timeoutSeconds: 0\n'), ConfigError);
    assert.throws(() => parseConfigText('discord:\n  timeoutSeconds: 61\n'), ConfigError);
    assert.throws(() => parseConfigText('discord:\n  webhookUrl: https://discord.com/api/webhooks/1/x\n'), ConfigError);
  });

  it('is off by default: no announcement is available', async () => {
    const { test, asAdmin } = await server({ config: 'site:\n  publicUrl: https://logs.example.org\n' });
    assert.deepEqual((await test.app.inject({ method: 'GET', url: '/api/settings/public' })).json().discord, { available: false });
    const status = (await asAdmin('GET', '/api/admin/discord')).json();
    assert.deepEqual(status, { enabled: false, available: false, missing: [], announcements: { pending: 0, sent: 0, failed: 0 } });
  });

  it('names what is missing, in the status and the startup warning, never the webhook URL', async () => {
    const { test, asAdmin } = await server({ config: 'discord:\n  enabled: true\n', url: null });
    const status = (await asAdmin('GET', '/api/admin/discord')).json();
    assert.deepEqual(status.missing, ['webhookUrl', 'publicUrl']);
    assert.equal(status.available, false);
    const warnings: { data: Record<string, unknown>; message: string }[] = [];
    const log = { info: () => {}, warn: (data: Record<string, unknown>, message: string) => warnings.push({ data, message }) };
    logStartup(log as never, test.context, { migrations: [], logMigrations: [], address: 'http://127.0.0.1:8083' });
    const warning = warnings.find((entry) => entry.message.startsWith('Discord'))!;
    assert.equal(warning.message, 'Discord announcements are on but not available: set AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL, site.publicUrl.');
  });

  it('is available with discord.enabled, the webhook URL and site.publicUrl, and the status never shows the URL', async () => {
    const { test, asAdmin } = await server();
    assert.deepEqual((await test.app.inject({ method: 'GET', url: '/api/settings/public' })).json().discord, { available: true });
    const response = await asAdmin('GET', '/api/admin/discord');
    assert.equal(response.json().available, true);
    assert.equal(response.body.includes('fake-token'), false);
    const settings = await asAdmin('GET', '/api/admin/settings');
    assert.equal(settings.body.includes('fake-token'), false);
  });
});

describe('queueing on first publication', () => {
  it('queues one announcement when the Admin publishes a log for the first time, and audits notify', async () => {
    const { test, asAdmin } = await server();
    const id = submitted(test);
    const published = await asAdmin('POST', `/api/admin/operations-logs/${id}/publish`, { version: 1 });
    assert.equal(published.statusCode, 200, published.body);
    assert.equal(published.json().announcementQueued, true);
    assert.equal(published.json().log.status, 'published');
    assert.deepEqual(announcements(test).map((row) => [row.log_id, row.status, row.attempts]), [[id, 'pending', 0]]);
    assert.match(auditDump(test), /"notify":true/);
    assert.match(auditDump(test), /"announcementQueued":true/);

    // Unpublished and published again: never a second announcement.
    let log = published.json().log as { version: number };
    log = (await asAdmin('POST', `/api/admin/operations-logs/${id}/unpublish`, { version: log.version, note: 'Wrong date.' })).json().log;
    const again = await asAdmin('POST', `/api/admin/operations-logs/${id}/publish`, { version: log.version });
    assert.equal(again.json().announcementQueued, false);
    assert.equal(announcements(test).length, 1);
  });

  it('queues nothing with notify false, while announcements are off, or for a log published before', async () => {
    const { test, asAdmin } = await server();
    const quiet = submitted(test);
    const response = await asAdmin('POST', `/api/admin/operations-logs/${quiet}/publish`, { version: 1, notify: false });
    assert.equal(response.json().announcementQueued, false);
    assert.match(auditDump(test), /"notify":false/);
    // A log the backfill (or an earlier publication) marked as published once.
    const old = seedLog(test, { status: 'unpublished', publishedAt: '2026-01-01T00:00:00.000Z' });
    assert.equal((await asAdmin('POST', `/api/admin/operations-logs/${old}/publish`, { version: 1 })).json().announcementQueued, false);
    assert.equal(announcements(test).length, 0);

    const off = await server({ config: 'site:\n  publicUrl: https://logs.example.org\n' });
    const id = submitted(off.test);
    assert.equal((await off.asAdmin('POST', `/api/admin/operations-logs/${id}/publish`, { version: 1 })).json().announcementQueued, false);
    assert.equal(announcements(off.test).length, 0);
  });

  it('queues from the member review queue too, with notify ticked by default', async () => {
    const { test } = await server();
    await createMember(test, { username: 'archie', displayName: 'Archie Vist', role: 'Archivist' });
    const cookie = await memberCookie(test, 'archie');
    const id = submitted(test);
    const response = await test.app.inject({ method: 'POST', url: `/api/member/logs/${id}/publish`, headers: { ...CSRF, cookie }, payload: { version: 1 } });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().announcementQueued, true);
    assert.equal(announcements(test).length, 1);
    const invalid = await test.app.inject({ method: 'POST', url: `/api/member/logs/${id}/publish`, headers: { ...CSRF, cookie }, payload: { version: 2, notify: 'yes' } });
    assert.equal(invalid.statusCode, 400);
  });

  it('announces imported published logs only when the Admin asks', async () => {
    const csv = readFileSync('tests/fixtures/sheet/ProcessingLogs.csv');
    const { test, admin } = await server();
    const upload = (fields: Record<string, string>) => {
      const form = multipart({ action: 'import', ...fields }, [{ name: 'file', fileName: 'logs.csv', contentType: 'text/csv', data: csv }]);
      return test.app.inject({ method: 'POST', url: '/api/admin/import', payload: form.payload, headers: { ...form.headers, ...CSRF, cookie: admin } });
    };
    assert.equal((await upload({ notify: 'maybe' })).statusCode, 400);
    const quiet = await upload({});
    assert.equal(quiet.statusCode, 200, quiet.body);
    assert.equal(quiet.json().announced, 0);
    assert.equal(announcements(test).length, 0);
    assert.match(auditDump(test), /"notify":false,"announced":0/);

    const other = await server();
    const form = multipart({ action: 'import', notify: 'true' }, [{ name: 'file', fileName: 'logs.csv', contentType: 'text/csv', data: csv }]);
    const loud = await other.test.app.inject({ method: 'POST', url: '/api/admin/import', payload: form.payload, headers: { ...form.headers, ...CSRF, cookie: other.admin } });
    assert.equal(loud.json().announced, 16);
    assert.equal(announcements(other.test).length, 16);
  });
});

describe('the sender', () => {
  async function queued() {
    const world = await server();
    const id = submitted(world.test);
    await world.asAdmin('POST', `/api/admin/operations-logs/${id}/publish`, { version: 1 });
    return { ...world, id };
  }
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

  it('posts one embed of public fields with no mentions, and marks the announcement sent', async () => {
    const { test, id } = await queued();
    assert.equal(await sendDueAnnouncements(test.context, silent), 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, WEBHOOK_PATH);
    assert.equal(calls[0].headers['content-type'], 'application/json');
    const body = calls[0].body as { allowed_mentions: unknown; embeds: { title: string; url?: string; description: string; fields: { name: string; value: string }[]; footer: { text: string } }[] };
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.equal(body.embeds.length, 1);
    const [embed] = body.embeds;
    assert.equal(embed.title, 'HTF Alba Research Academy');
    // The title is plain (Discord shows it bold); the excerpt ends with the one link, to the log's page.
    assert.equal(embed.url, undefined);
    assert.equal(embed.description, `HTF Exploration Division IGravemind establishes the HTF Alba Research Academy.\n\n[Read full log](https://logs.example.org/?log=${id})`);
    assert.deepEqual(embed.fields.map((field) => field.name), ['Date', 'Place', 'Significance', 'Event type', 'Reporting traveller']);
    assert.equal(embed.fields[0].value, '2026-06-20 – 2026-06-24 (stardate 3742.20.06)');
    assert.equal(embed.fields[1].value, 'Hyades · Oimudumu · AGT Momusthandi HTF · Isma O29');
    assert.equal(embed.footer.text, 'HTF Operations Log');
    // Public fields only: never coordinates' notes, author IDs or the like.
    assert.equal(JSON.stringify(body).includes('authorId'), false);
    assert.deepEqual(announcements(test).map((row) => row.status), ['sent']);
    // Sent once: a second run sends nothing.
    assert.equal(await sendDueAnnouncements(test.context, silent, undefined, later(600)), 0);
    assert.equal(calls.length, 1);
  });

  it('cuts long text to Discord\'s limits', () => {
    const payload = announcementPayload({
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 'T'.repeat(300), body: 'word '.repeat(2000), startDate: '2026-01-02', endDate: '',
      significance: 'Major', eventType: 'Lore', galaxy: 'Euclid', region: '', system: '', planet: '', reportingTraveller: 'R'.repeat(2000),
    } as never, 'https://logs.example.org', 'S'.repeat(3000)) as { embeds: { title: string; description: string; fields: { value: string }[]; footer: { text: string } }[] };
    const [embed] = payload.embeds;
    assert.equal([...embed.title].length, 256);
    assert.match(embed.description, /\n\n\[Read full log\]\(https:\/\/logs\.example\.org\/\?log=7c9e6679-7425-40de-944b-e07fc1f90ae7\)$/);
    assert.ok([...embed.description].length <= 4096);
    assert.ok(embed.fields.every((field) => [...field.value].length <= 1024));
    assert.equal([...embed.footer.text].length, 2048);
  });

  it('keeps the log text literal, so the Read full log link is the only link and nothing is formatted', () => {
    const payload = announcementPayload({
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 'T', body: '# Big [Click](https://evil.example) **bold** `code` <https://x.example> :smile:',
      startDate: '2026-01-02', endDate: '', significance: 'Low', eventType: 'Lore', galaxy: 'Euclid', region: '', system: '', planet: '', reportingTraveller: 'R',
    } as never, 'https://logs.example.org', 'S') as { embeds: { description: string }[] };
    const [text, link] = payload.embeds[0].description.split('\n\n');
    assert.equal(text, '\\# Big \\[Click\\]\\(https\\://evil.example\\) \\*\\*bold\\*\\* \\`code\\` \\<https\\://x.example\\> \\:smile\\:');
    assert.equal(link, '[Read full log](https://logs.example.org/?log=7c9e6679-7425-40de-944b-e07fc1f90ae7)');
  });

  it('keeps a leading number literal, so the excerpt never becomes an ordered list', () => {
    const payload = announcementPayload({
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 'T', body: '1. Scouts reached Isma O29 on day 2. Then 3. more',
      startDate: '2026-01-02', endDate: '', significance: 'Low', eventType: 'Lore', galaxy: 'Euclid', region: '', system: '', planet: '', reportingTraveller: 'R',
    } as never, 'https://logs.example.org', 'S') as { embeds: { description: string }[] };
    assert.equal(payload.embeds[0].description.split('\n\n')[0], '1\\. Scouts reached Isma O29 on day 2. Then 3. more');
  });

  it('percent-encodes parentheses in the link, so a site.publicUrl with them keeps the whole link', () => {
    const payload = announcementPayload({
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 'T', body: 'Text',
      startDate: '2026-01-02', endDate: '', significance: 'Low', eventType: 'Lore', galaxy: 'Euclid', region: '', system: '', planet: '', reportingTraveller: 'R',
    } as never, 'https://example.org/htf_(logs)', 'S') as { embeds: { description: string }[] };
    assert.equal(payload.embeds[0].description, 'Text\n\n[Read full log](https://example.org/htf_%28logs%29/?log=7c9e6679-7425-40de-944b-e07fc1f90ae7)');
  });

  it('cuts the escaped excerpt to fit 4096 characters with the whole link, never inside an escape', () => {
    const publicUrl = `https://logs.example.org/${'p'.repeat(3900)}`;
    const payload = announcementPayload({
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', title: 'T', body: '*'.repeat(400),
      startDate: '2026-01-02', endDate: '', significance: 'Low', eventType: 'Lore', galaxy: 'Euclid', region: '', system: '', planet: '', reportingTraveller: 'R',
    } as never, publicUrl, 'S') as { embeds: { description: string }[] };
    const { description } = payload.embeds[0];
    const link = `\n\n[Read full log](${publicUrl}/?log=7c9e6679-7425-40de-944b-e07fc1f90ae7)`;
    assert.ok(description.endsWith(link));
    assert.ok([...description].length <= 4096);
    const excerpt = description.slice(0, -link.length);
    // Whole \* pairs only, then the ellipsis: no backslash is left escaping the ellipsis.
    assert.match(excerpt, /^(\\\*)+…$/);
    assert.ok([...excerpt].length >= 4096 - [...link].length - 1);
  });

  it('drops the announcement of a log no longer published, without sending it', async () => {
    const { test, asAdmin, id } = await queued();
    const log = (await asAdmin('GET', `/api/admin/operations-logs/${id}`)).json() as { version: number };
    await asAdmin('POST', `/api/admin/operations-logs/${id}/unpublish`, { version: log.version, note: 'Too early.' });
    assert.equal(await sendDueAnnouncements(test.context, silent), 0);
    assert.equal(calls.length, 0);
    assert.equal(announcements(test).length, 0);
  });

  it('leaves pending announcements waiting while announcements are off', async () => {
    // A dashboard setting here (not in the config file), so the Admin can turn it on and off.
    const world = await server({ config: 'site:\n  publicUrl: https://logs.example.org\n' });
    assert.equal((await world.asAdmin('PUT', '/api/admin/settings', { values: { 'discord.enabled': true } })).statusCode, 200);
    const id = submitted(world.test);
    assert.equal((await world.asAdmin('POST', `/api/admin/operations-logs/${id}/publish`, { version: 1 })).json().announcementQueued, true);
    assert.equal((await world.asAdmin('PUT', '/api/admin/settings', { values: { 'discord.enabled': false } })).statusCode, 200);
    assert.equal(await sendDueAnnouncements(world.test.context, silent), 0);
    assert.equal(calls.length, 0);
    assert.deepEqual(announcements(world.test).map((row) => row.status), ['pending']);
  });

  it('retries with backoff, then gives up after the last attempt with a warning that never holds the URL', async () => {
    const { test } = await queued();
    canned = (response) => response.writeHead(500, { 'content-type': 'application/json' }).end('{"message":"secret detail"}');
    const warnings: { data: Record<string, unknown>; message: string }[] = [];
    const log = { warn: (data: Record<string, unknown>, message: string) => warnings.push({ data, message }) };
    const before = Date.now();
    await sendDueAnnouncements(test.context, log);
    let [row] = announcements(test);
    assert.equal(row.status, 'pending');
    assert.equal(row.attempts, 1);
    assert.equal(row.last_error, 'http_500');
    const wait = Date.parse(row.next_attempt_at) - before;
    assert.ok(wait >= 59_000 && wait <= 62_000, String(wait));
    // Not due yet: nothing is sent.
    await sendDueAnnouncements(test.context, log);
    assert.equal(calls.length, 1);
    for (let attempt = 2; attempt <= DISCORD_MAX_ATTEMPTS; attempt += 1) await sendDueAnnouncements(test.context, log, undefined, later(24 * 60));
    [row] = announcements(test);
    assert.equal(row.status, 'failed');
    assert.equal(row.attempts, DISCORD_MAX_ATTEMPTS);
    assert.equal(calls.length, DISCORD_MAX_ATTEMPTS);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].data.source, 'discord');
    const text = JSON.stringify(warnings);
    assert.equal(text.includes('fake-token') || text.includes('secret detail') || text.includes('127.0.0.1'), false);
    assert.deepEqual([1, 2, 3, 4, 10].map(backoffSeconds), [60, 120, 240, 480, 3600]);
    // Nothing more is tried.
    await sendDueAnnouncements(test.context, log, undefined, later(24 * 60));
    assert.equal(calls.length, DISCORD_MAX_ATTEMPTS);
  });

  it('honours Discord\'s retry_after on 429 and stops the batch', async () => {
    const { test, asAdmin } = await queued();
    const second = submitted(test, { title: 'Another academy log' });
    await asAdmin('POST', `/api/admin/operations-logs/${second}/publish`, { version: 1 });
    canned = (response) => response.writeHead(429, { 'content-type': 'application/json' }).end('{"message":"You are being rate limited.","retry_after":42.5,"global":false}');
    const before = Date.now();
    await sendDueAnnouncements(test.context, silent);
    assert.equal(calls.length, 1);
    const rows = announcements(test);
    assert.equal(rows[0].last_error, 'rate_limited');
    const wait = Date.parse(rows[0].next_attempt_at) - before;
    assert.ok(wait >= 42_000 && wait <= 45_000, String(wait));
    assert.equal(rows[1].attempts, 0);
  });

  it('maps timeouts, redirects, large answers and unreachable hosts to codes, following no redirect', async () => {
    const client = (timeout = 5, url = webhookUrl) => new DiscordClient(url, timeout);
    canned = (response) => { setTimeout(() => response.writeHead(204).end(), 1500); };
    assert.deepEqual(await client(1).send({}), { ok: false, reason: 'timeout' });
    canned = (response) => response.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' }).end();
    calls = [];
    assert.deepEqual(await client().send({}), { ok: false, reason: 'unreachable' });
    assert.equal(calls.length, 1);
    canned = (response) => response.writeHead(200, { 'content-type': 'application/json' }).end('x'.repeat(70 * 1024));
    assert.deepEqual(await client().send({}), { ok: false, reason: 'response_too_large' });
    assert.deepEqual(await client(5, 'http://127.0.0.1:1/api/webhooks/1/x').send({}), { ok: false, reason: 'unreachable' });
    assert.deepEqual(await client(5, 'https://example.org/api/webhooks/1/x').send({}), { ok: false, reason: 'invalid_webhook' });
    canned = null;
    assert.deepEqual(await client().send({}), { ok: true });
  });
});

describe('the test message', () => {
  it('needs the Admin and the CSRF header, and announcements to be available', async () => {
    const { test, asAdmin } = await server({ config: 'site:\n  publicUrl: https://logs.example.org\n' });
    assert.equal((await test.app.inject({ method: 'POST', url: '/api/admin/discord/test', headers: CSRF })).statusCode, 401);
    assert.equal((await asAdmin('POST', '/api/admin/discord/test', undefined, {})).statusCode, 403);
    const off = await asAdmin('POST', '/api/admin/discord/test');
    assert.equal(off.statusCode, 409);
    assert.equal(off.json().error, 'discord_unavailable');
    assert.equal(calls.length, 0);
  });

  it('sends one message and reports the result, never the URL', async () => {
    const { test, asAdmin } = await server();
    const sent = await asAdmin('POST', '/api/admin/discord/test');
    assert.equal(sent.statusCode, 200, sent.body);
    assert.deepEqual(sent.json(), { sent: true, error: '' });
    assert.equal(calls.length, 1);
    assert.deepEqual((calls[0].body as { allowed_mentions: unknown }).allowed_mentions, { parse: [] });
    canned = (response) => response.writeHead(404).end();
    assert.deepEqual((await asAdmin('POST', '/api/admin/discord/test')).json(), { sent: false, error: 'http_404' });
    assert.equal(auditDump(test).includes('fake-token'), false);
    assert.equal(announcements(test).length, 0);
  });
});

describe('a restore', () => {
  it('marks pending announcements failed with restored, so a backup never announces old news', async () => {
    const { test, admin, asAdmin } = await server();
    const id = submitted(test);
    await asAdmin('POST', `/api/admin/operations-logs/${id}/publish`, { version: 1 });
    const backup = await asAdmin('GET', '/api/admin/backup');
    assert.equal(backup.statusCode, 200);
    const form = multipart({ action: 'restore' }, [{ name: 'backup', fileName: 'backup.zip', contentType: 'application/zip', data: backup.rawPayload }]);
    const restored = await test.app.inject({ method: 'POST', url: '/api/admin/restore', payload: form.payload, headers: { ...form.headers, ...CSRF, cookie: admin } });
    assert.equal(restored.statusCode, 200, restored.body);
    assert.deepEqual(announcements(test).map((row) => [row.status, row.last_error]), [['failed', 'restored']]);
    assert.equal(await sendDueAnnouncements(test.context, silent), 0);
    assert.equal(calls.length, 0);
  });
});
