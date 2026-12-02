/**
 * The public reads of operations logs: the feed and one log (#7), and the published CSV (#8). Published logs only,
 * public fields only (API-3).
 */
import type { FastifyInstance } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { EVENT_TYPES, SIGNIFICANCES, STARDATE_OFFSET, isIsoDate } from '../src/lib/logFields';
import { isUuidV4 } from '../src/lib/validation';
import type { AppContext } from './context';
import { HttpError } from './http';
import { SECURITY, errorResponses } from './openapi';
import { processedLogsCsv } from '../src/lib/processedLogsCsv';
import { parseUploadUrl } from '../src/lib/uploads';
import { getPublishedLog, listCsvLogs, listPublishedLogs, listRecentlyPublishedLogs, listTimeline, nameRecord, publishedLogFacets, publishedLogStats } from './repository';
import type { TimelineEntry } from './repository';
import { ATOM_ENTRIES, atomFeed } from './atomFeed';
import { setting } from './context';
import { SEARCH_LIMITS, validateLogFilters } from '../src/lib/logSearch';
import type { LogFeedPosition } from './repository';
import { ApiLogSchema, LogFacetsSchema, LogListQuery, LogPageSchema, LogStatsSchema, NameRecordSchema, TimelineSchema, binaryResponse } from './schemas';

/** The statistics list the most frequent regions and travellers, this many each (#18). */
const STATS_TOP = 25;

/** The timeline lists every published log; this only bounds a response no archive comes near. */
const TIMELINE_LIMIT = 20_000;

/** Feed cursors are opaque to clients (API-8): base64url of the last log's start date and ID. */
export function encodeLogCursor(position: LogFeedPosition): string {
  return Buffer.from(JSON.stringify([position.startDate, position.id])).toString('base64url');
}

export function decodeLogCursor(cursor: string): LogFeedPosition | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [startDate, id] = value as unknown[];
    if (typeof startDate !== 'string' || typeof id !== 'string' || !isIsoDate(startDate) || !isUuidV4(id)) return null;
    return { startDate, id };
  } catch {
    return null;
  }
}

export function registerPublicLogRoutes(fastify: FastifyInstance, context: AppContext): void {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  app.get('/api/logs', {
    config: { writesData: false },
    schema: {
      operationId: 'listLogs', tags: ['public'],
      summary: 'Lists published operations logs, newest start date first, a page at a time; search and filters narrow them (#13).',
      security: SECURITY.public,
      querystring: LogListQuery,
      response: { 200: LogPageSchema, ...errorResponses },
    },
  }, async (request) => {
    const after = request.query.cursor === undefined ? null : decodeLogCursor(request.query.cursor);
    if (request.query.cursor !== undefined && after === null) throw new HttpError(400, 'invalid_request', 'The cursor is invalid.');
    const { limit, cursor: _cursor, ...raw } = request.query;
    const filters = validateLogFilters(raw);
    if (!filters.ok) throw new HttpError(400, 'validation_failed', filters.errors[0].message, filters.errors);
    const page = listPublishedLogs(context.db, { limit: limit ?? 50, after, filters: filters.value });
    return { items: page.items, nextCursor: page.next ? encodeLogCursor(page.next) : null, total: page.total };
  });

  // A traveller's or a civilization's service record (#14); the logs themselves come from `GET /api/logs?traveller=`.
  for (const kind of ['traveller', 'civilization'] as const) {
    app.get(`/api/${kind === 'traveller' ? 'travellers' : 'civilizations'}/:name`, {
      config: { writesData: false },
      schema: {
        operationId: kind === 'traveller' ? 'getTraveller' : 'getCivilization', tags: ['public'],
        summary: kind === 'traveller'
          ? 'Returns a traveller\'s record: the published logs they reported or are mentioned in, and their dates.'
          : 'Returns a civilization\'s record: the published logs that mention it, and their dates.',
        security: SECURITY.public,
        params: Type.Object({ name: Type.String({ minLength: 1, maxLength: SEARCH_LIMITS.name }) }, { additionalProperties: false }),
        response: { 200: NameRecordSchema, ...errorResponses },
      },
    }, async (request) => {
      const record = request.params.name.trim() ? nameRecord(context.db, kind, request.params.name) : null;
      if (!record) throw new HttpError(404, 'not_found', 'No published log names them.');
      return record;
    });
  }

  // The timeline (#16): every published log by year, compact; the AGT History App has the full timeline.
  app.get('/api/logs/timeline', {
    config: { writesData: false },
    schema: {
      operationId: 'getLogTimeline', tags: ['public'],
      summary: 'Lists every published log by year of its start date, newest first, with the AGT stardate year.',
      security: SECURITY.public,
      response: { 200: TimelineSchema, ...errorResponses },
    },
  }, async () => {
    const years: { year: number; stardateYear: number; logs: TimelineEntry[] }[] = [];
    for (const entry of listTimeline(context.db, TIMELINE_LIMIT)) {
      const year = Number(entry.startDate.slice(0, 4));
      if (years.at(-1)?.year !== year) years.push({ year, stardateYear: year + STARDATE_OFFSET, logs: [] });
      years.at(-1)!.logs.push(entry);
    }
    return { years };
  });

  // Statistics (#18): published logs counted by year, event type, significance, region and reporting traveller.
  app.get('/api/logs/stats', {
    config: { writesData: false },
    schema: {
      operationId: 'getLogStats', tags: ['public'],
      summary: 'Counts published logs by year, event type, significance, region and reporting traveller.',
      security: SECURITY.public,
      response: { 200: LogStatsSchema, ...errorResponses },
    },
  }, async () => {
    const stats = publishedLogStats(context.db, STATS_TOP);
    // Every listed value, in its list's order, so a type without logs shows 0 (stored values outside the lists last).
    const complete = (order: readonly string[], counted: { key: string; count: number }[]) => [
      ...order.map((key) => ({ key, count: counted.find((row) => row.key === key)?.count ?? 0 })),
      ...counted.filter((row) => !order.includes(row.key)),
    ];
    return {
      ...stats, eventTypes: complete(EVENT_TYPES, stats.eventTypes), significances: complete(SIGNIFICANCES, stats.significances),
    };
  });

  app.get('/api/logs/facets', {
    config: { writesData: false },
    schema: {
      operationId: 'getLogFacets', tags: ['public'],
      summary: 'Lists the regions, systems, travellers and civilizations the published logs name, for the search form.',
      security: SECURITY.public,
      response: { 200: LogFacetsSchema, ...errorResponses },
    },
  }, async () => publishedLogFacets(context.db));

  app.get('/api/logs/:id', {
    config: { writesData: false },
    schema: {
      operationId: 'getLog', tags: ['public'], summary: 'Returns a published operations log.',
      security: SECURITY.public,
      params: Type.Object({ id: Type.String({ maxLength: 64 }) }, { additionalProperties: false }),
      response: { 200: ApiLogSchema, ...errorResponses },
    },
  }, async (request) => {
    const log = isUuidV4(request.params.id) ? getPublishedLog(context.db, request.params.id.toLowerCase()) : null;
    if (!log) throw new HttpError(404, 'not_found', 'Log not found.');
    return log;
  });

  // The sheet's published CSV, byte for byte (docs/PLAN.md §5), built from the published logs on every request. Its
  // URL replaces the sheet's in whatever reads it, the AGT History App included. Never cached (SEC-3, the default).
  // The Atom feed (#15): absolute links need the app's public address, so without `site.publicUrl` there is none.
  app.get('/api/published-logs.atom', {
    config: { writesData: false },
    schema: {
      operationId: 'getPublishedLogsAtom', tags: ['public'],
      summary: `Returns an Atom feed of the ${ATOM_ENTRIES} most recently published logs, newest first, linked on site.publicUrl (404 while it is not set).`,
      security: SECURITY.public,
      response: { 200: binaryResponse('An Atom 1.0 feed (RFC 4287) in UTF-8.', ['application/atom+xml']), ...errorResponses },
    },
  }, async (_request, reply) => {
    const publicUrl = context.config.publicUrl;
    if (!publicUrl) throw new HttpError(404, 'not_found', 'The Atom feed needs site.publicUrl in config.yaml.');
    const xml = atomFeed({
      title: setting(context, 'site.title'), publicUrl, logs: listRecentlyPublishedLogs(context.db, ATOM_ENTRIES), now: new Date().toISOString(),
    });
    reply.header('Content-Type', 'application/atom+xml; charset=utf-8');
    return reply.send(Buffer.from(xml, 'utf8') as unknown as string);
  });

  app.get('/api/published-logs.csv', {
    config: { writesData: false },
    schema: {
      operationId: 'getPublishedLogsCsv', tags: ['public'],
      summary: 'Returns every published log as CSV, in exactly the format of the HTF sheet\'s published ProcessedLogs CSV.',
      security: SECURITY.public,
      response: { 200: binaryResponse('UTF-8 CSV without a byte order mark: a banner row, the header row, then one row per published log in submission order; CRLF between rows, no final line break.', ['text/csv']), ...errorResponses },
    },
  }, async (_request, reply) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    // A buffer is sent as is; the response schema only documents it.
    // An uploaded image's path becomes an absolute link on `site.publicUrl` (#10), as the History App needs.
    const publicUrl = context.config.publicUrl;
    const logs = listCsvLogs(context.db).map((log) => ({
      ...log,
      images: log.images.map((image) => (publicUrl && parseUploadUrl(image.url) ? { ...image, url: `${publicUrl}${image.url}` } : image)),
    }));
    return reply.send(Buffer.from(processedLogsCsv(logs), 'utf8') as unknown as string);
  });
}
