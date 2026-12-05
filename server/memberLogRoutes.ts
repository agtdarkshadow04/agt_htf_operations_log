/** The member routes of writing and review (#9): `/api/member/logs*`. The authentication hook requires a member session. */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { validateLogFilters } from '../src/lib/logSearch';
import { setAudit } from './audit';
import type { AppContext } from './context';
import { HttpError } from './http';
import { LogService } from './memberLogs';
import type { LogActor, MemberLog } from './memberLogs';
import { SECURITY, errorResponses } from './openapi';
import {
  LogCreateSchema, LogDeleteQuery, LogFacetsSchema, LogNoteSchema, LogUpdateSchema, LogVersionSchema, ManagedLogListQuery, ManagedLogPageSchema,
  MemberLogCountsSchema, MemberLogListQuery,
  MemberLogPageSchema, MemberLogResultSchema, LogPublishSchema, PublishResultSchema, MemberLogSchema, NoContent, RevisionActionSchema, RevisionUpdateSchema,
  RevisionWithdrawQuery,
} from './schemas';

const LogIdParams = Type.Object({ id: Type.String({ maxLength: 64 }) }, { additionalProperties: false });

const actorOf = (request: FastifyRequest): LogActor & { kind: 'member' } => ({ kind: 'member', member: request.member! });

/** LOG-14: the log's ID and status, never its text or the note. */
const audited = (request: FastifyRequest, log: { id: string; status: string }, details: Record<string, unknown> = {}) =>
  setAudit(request, { targetType: 'log', targetId: log.id, details: { status: log.status, ...details } });

/** The status-changing actions, all `POST /api/member/logs/{id}/<action>` at a `version`. */
const TRANSITIONS = [
  { path: 'submit', operationId: 'submitLog', summary: 'Submits a log for review (its author).', note: false },
  { path: 'withdraw', operationId: 'withdrawLog', summary: 'Withdraws a submitted log back to a draft (its author).', note: false },
  { path: 'publish', operationId: 'publishLog', summary: 'Publishes a submitted or unpublished log (Archivists).', note: false },
  { path: 'request-changes', operationId: 'requestLogChanges', summary: 'Sends a submitted log back to its author with a note (Archivists).', note: true },
  { path: 'reject', operationId: 'rejectLog', summary: 'Rejects a log, with an optional note (Archivists).', note: true },
  { path: 'unpublish', operationId: 'unpublishLog', summary: 'Takes a published log off the feed and the CSV, with an optional note (Archivists).', note: true },
] as const;

export function registerMemberLogRoutes(fastify: FastifyInstance, context: AppContext): void {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const service = () => new LogService(context);

  app.get('/api/member/logs', {
    config: { writesData: false },
    schema: {
      operationId: 'listMemberLogs', tags: ['writing'],
      summary: 'Lists the caller\'s own logs, or, for Archivists, the review queue (`scope=queue`).',
      security: SECURITY.memberRead,
      querystring: MemberLogListQuery,
      response: { 200: MemberLogPageSchema, ...errorResponses },
    },
  }, async (request) => service().list(actorOf(request), request.query.scope ?? 'mine', request.query));

  app.get('/api/member/logs/manage', {
    config: { writesData: false },
    schema: {
      operationId: 'listManagedLogs', tags: ['writing'],
      summary: 'Lists every log but other members\' drafts, filtered like the feed and by status, last changed first (Managers, #44).',
      security: SECURITY.memberRead,
      querystring: ManagedLogListQuery,
      response: { 200: ManagedLogPageSchema, ...errorResponses },
    },
  }, async (request) => {
    const { limit, cursor, status, ...raw } = request.query;
    const filters = validateLogFilters(raw);
    if (!filters.ok) throw new HttpError(400, 'validation_failed', filters.errors[0].message, filters.errors);
    return service().listManaged(actorOf(request), status ?? null, filters.value, { limit, cursor });
  });

  app.get('/api/member/logs/manage/facets', {
    config: { writesData: false },
    schema: {
      operationId: 'getManagedLogFacets', tags: ['writing'],
      summary: 'Lists the regions, systems, travellers and civilizations the Manage page\'s logs name, for its search form (Managers, #44).',
      security: SECURITY.memberRead,
      response: { 200: LogFacetsSchema, ...errorResponses },
    },
  }, async (request) => service().managedFacets(actorOf(request)));

  app.get('/api/member/logs/counts', {
    config: { writesData: false },
    schema: {
      operationId: 'getMemberLogCounts', tags: ['writing'],
      summary: 'Counts the caller\'s logs waiting for them and, for Archivists, the logs waiting for review.',
      security: SECURITY.memberRead,
      response: { 200: MemberLogCountsSchema, ...errorResponses },
    },
  }, async (request) => service().counts(request.member!));

  app.post('/api/member/logs', {
    config: { writesData: true },
    schema: {
      operationId: 'createLog', tags: ['writing'], summary: 'Creates a draft log of the caller\'s own.',
      security: SECURITY.memberWrite,
      body: LogCreateSchema,
      response: { 201: MemberLogResultSchema, ...errorResponses },
    },
  }, async (request, reply) => {
    const result = service().create(actorOf(request), request.body);
    audited(request, result.log);
    return reply.status(201).send(result);
  });

  app.get('/api/member/logs/:id', {
    config: { writesData: false },
    schema: {
      operationId: 'getMemberLog', tags: ['writing'],
      summary: 'Returns a log its author or an Archivist may see, with its history and the caller\'s allowed actions.',
      security: SECURITY.memberRead,
      params: LogIdParams,
      response: { 200: MemberLogSchema, ...errorResponses },
    },
  }, async (request) => service().get(actorOf(request), request.params.id));

  app.put('/api/member/logs/:id', {
    config: { writesData: true },
    schema: {
      operationId: 'replaceLog', tags: ['writing'],
      summary: 'Replaces a log\'s content at its version: the author until publication, Archivists while it is reviewed or unpublished.',
      security: SECURITY.memberWrite,
      params: LogIdParams,
      body: LogUpdateSchema,
      response: { 200: MemberLogResultSchema, ...errorResponses },
    },
  }, async (request) => {
    const { version, ...content } = request.body;
    const { changed, ...result } = service().update(actorOf(request), request.params.id, version, content);
    audited(request, result.log, { changed });
    return result;
  });

  for (const transition of TRANSITIONS) {
    app.post(`/api/member/logs/:id/${transition.path}`, {
      config: { writesData: true },
      schema: {
        operationId: transition.operationId, tags: ['writing'], summary: transition.summary,
        security: SECURITY.memberWrite,
        params: LogIdParams,
        body: transition.note ? LogNoteSchema : transition.path === 'publish' ? LogPublishSchema : LogVersionSchema,
        response: { 200: transition.path === 'publish' ? PublishResultSchema : MemberLogResultSchema, ...errorResponses },
      },
    }, async (request) => {
      const { version, note, notify } = request.body as { version: number; note?: string; notify?: boolean };
      const actor = actorOf(request);
      const { id } = request.params;
      const logs = service();
      let log: MemberLog;
      switch (transition.path) {
        case 'submit': log = logs.submit(actor, id, version); break;
        case 'withdraw': log = logs.withdraw(actor, id, version); break;
        case 'publish': {
          const result = logs.publish(actor, id, version, notify ?? true);
          audited(request, result.log, { notify: notify ?? true, announcementQueued: result.announcementQueued });
          return { log: result.log, notices: [], announcementQueued: result.announcementQueued };
        }
        case 'request-changes': log = logs.requestChanges(actor, id, version, note ?? ''); break;
        case 'reject': log = logs.reject(actor, id, version, note ?? ''); break;
        case 'unpublish': log = logs.unpublish(actor, id, version, note ?? ''); break;
      }
      audited(request, log, transition.note ? { noted: Boolean(note?.trim()) } : {});
      return { log, notices: [] };
    });
  }

  // ------------------------------------------------------------- revisions of published logs

  app.put('/api/member/logs/:id/revision', {
    config: { writesData: true },
    schema: {
      operationId: 'reviseLog', tags: ['writing'],
      summary: 'Proposes a change to a published log, or replaces its open revision; the published text stays until an Archivist accepts it.',
      security: SECURITY.memberWrite,
      params: LogIdParams,
      body: RevisionUpdateSchema,
      response: { 200: MemberLogResultSchema, ...errorResponses },
    },
  }, async (request) => {
    const { version, revisionVersion, ...content } = request.body;
    const { changed, ...result } = service().revise(actorOf(request), request.params.id, version, revisionVersion, content);
    audited(request, result.log, { revision: result.log.revision?.status ?? null, changed });
    return result;
  });

  const REVISION_ACTIONS = [
    { path: 'accept', operationId: 'acceptLogRevision', summary: 'Applies a published log\'s open revision (Archivists).' },
    { path: 'request-changes', operationId: 'requestLogRevisionChanges', summary: 'Sends an open revision back to its author with a note (Archivists).' },
    { path: 'reject', operationId: 'rejectLogRevision', summary: 'Rejects an open revision, with an optional note (Archivists).' },
  ] as const;
  for (const action of REVISION_ACTIONS) {
    app.post(`/api/member/logs/:id/revision/${action.path}`, {
      config: { writesData: true },
      schema: {
        operationId: action.operationId, tags: ['writing'], summary: action.summary,
        security: SECURITY.memberWrite,
        params: LogIdParams,
        body: RevisionActionSchema,
        response: { 200: MemberLogResultSchema, ...errorResponses },
      },
    }, async (request) => {
      const { revisionVersion, note } = request.body;
      const logs = service();
      const actor = actorOf(request);
      const log = action.path === 'accept' ? logs.acceptRevision(actor, request.params.id, revisionVersion)
        : action.path === 'request-changes' ? logs.requestRevisionChanges(actor, request.params.id, revisionVersion, note ?? '')
          : logs.rejectRevision(actor, request.params.id, revisionVersion, note ?? '');
      audited(request, log, { revision: action.path, ...(action.path === 'accept' ? {} : { noted: Boolean(note?.trim()) }) });
      return { log, notices: [] };
    });
  }

  app.delete('/api/member/logs/:id/revision', {
    config: { writesData: true },
    schema: {
      operationId: 'withdrawLogRevision', tags: ['writing'], summary: 'Withdraws the caller\'s own open revision of a published log.',
      security: SECURITY.memberWrite,
      params: LogIdParams,
      querystring: RevisionWithdrawQuery,
      response: { 200: MemberLogResultSchema, ...errorResponses },
    },
  }, async (request) => {
    const log = service().withdrawRevision(actorOf(request), request.params.id, request.query.revisionVersion);
    audited(request, log, { revision: 'withdrawn' });
    return { log, notices: [] };
  });

  app.delete('/api/member/logs/:id', {
    config: { writesData: true },
    schema: {
      operationId: 'deleteLog', tags: ['writing'],
      summary: 'Deletes a log at its version: the author until publication, Archivists in any status but another member\'s draft.',
      security: SECURITY.memberWrite,
      params: LogIdParams,
      querystring: LogDeleteQuery,
      response: { 204: NoContent, ...errorResponses },
    },
  }, async (request, reply) => {
    const log = service().delete(actorOf(request), request.params.id, request.query.version);
    audited(request, log);
    return reply.status(204).send(null);
  });
}
