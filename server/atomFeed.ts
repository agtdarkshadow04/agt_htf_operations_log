/**
 * The Atom feed of published logs (#15, RFC 4287): newest published first, every link absolute on `site.publicUrl`.
 * Readers and Discord bots poll it; the server never sends anything anywhere (SEC-14).
 */
import type { ApiLog } from '../src/lib/api';
import { logPlaces } from '../src/lib/logView';

/** How many entries the feed carries: the most recently published logs. */
export const ATOM_ENTRIES = 50;

export interface AtomLog extends ApiLog { updatedAt: string }

/** Text as XML character data: the five special characters escaped, and characters XML 1.0 forbids dropped. */
export function xmlText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** The feed's XML. `publicUrl` has no trailing slash (`checkPublicUrl()`). */
export function atomFeed(options: { title: string; publicUrl: string; logs: AtomLog[]; now: string }): string {
  const { title, publicUrl, logs } = options;
  const home = `${publicUrl}/`;
  const updated = logs.reduce((latest, log) => (log.updatedAt > latest ? log.updatedAt : latest), logs.length > 0 ? '' : options.now);
  const entries = logs.map((log) => {
    const link = `${publicUrl}/?log=${log.id}`;
    const places = logPlaces(log).join(' › ');
    const content = [
      `${log.startDate}${log.endDate ? ` – ${log.endDate}` : ''}${places ? ` · ${places}` : ''}`,
      log.body,
    ].join('\n\n');
    return [
      '  <entry>',
      `    <id>urn:uuid:${log.id}</id>`,
      `    <title type="text">${xmlText(log.title)}</title>`,
      `    <link rel="alternate" type="text/html" href="${xmlText(link)}"/>`,
      `    <published>${xmlText(log.publishedAt || log.updatedAt)}</published>`,
      `    <updated>${xmlText(log.updatedAt)}</updated>`,
      `    <author><name>${xmlText(log.reportingTraveller || title)}</name></author>`,
      `    <category term="${xmlText(log.eventType)}"/>`,
      `    <category term="${xmlText(log.significance)}"/>`,
      `    <content type="text">${xmlText(content)}</content>`,
      '  </entry>',
    ].join('\n');
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">',
    `  <id>${xmlText(home)}</id>`,
    `  <title type="text">${xmlText(title)}</title>`,
    `  <updated>${xmlText(updated)}</updated>`,
    `  <link rel="alternate" type="text/html" href="${xmlText(home)}"/>`,
    `  <link rel="self" type="application/atom+xml" href="${xmlText(`${publicUrl}/api/published-logs.atom`)}"/>`,
    '  <generator>HTF Operations Log</generator>',
    ...entries,
    '</feed>',
    '',
  ].join('\n');
}
