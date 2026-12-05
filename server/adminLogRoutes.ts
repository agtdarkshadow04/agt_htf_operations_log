/**
 * The Admin's Logs tab (#9, docs/PLAN.md §6.1 item 10): every log but drafts, and the review actions, so the Admin can
 * run the archive without a member account. The Admin reviews like an Archivist (`src/lib/logRules.ts`). The paths are
 * `/api/admin/operations-logs*`: `/api/admin/logs*` are the server log and the audit log.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { setAudit } from './audit';
import type { AppContext } from './context';
import { LogService } from './memberLogs';
import type { LogActor, MemberLog } from './memberLogs';
import { SECURITY, errorResponses } from './openapi';
import { getAdmin } from './repository';
import {
  AdminLogListQuery, AdminLogPageSchema, LogDeleteQuery, LogNoteSchema, LogVersionSchema, MemberLogResultSchema, LogPublishSchema, PublishResultSchema,
  MemberLogSchema, NoContent,
} from './schemas';

const LogIdParams = Type.Object({ id: Type.String({ maxLength: 64 }) }, { additionalProperties: false });

const ACTIONS = [
  { path: 'publish', operationId: 'adminPublishLog', summary: 'Publishes a submitted or unpublished log.', note: false },
  { path: 'request-changes', operationId: 'adminRequestLogChanges', summary: 'Sends a submitted log back to its author with a note.', note: true },
  { path: 'reject', operationId: 'adminRejectLog', summary: 'Rejects a log, with an optional note.', note: true },
  { path: 'unpublish', operationId: 'adminUnpublishLog', summary: 'Takes a published log off the feed and the CSV, with an optional note.', note: true },
] as const;

export function registerAdminLogRoutes(fastify: FastifyInstance, context: AppContext): void {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const service = () => new LogService(context);
  // The history names the Admin by their username.
  const actorOf = (): LogActor & { kind: 'admin' } => ({ kind: 'admin', username: getAdmin(context.db)?.username ?? 'Admin' });
  const audited = (request: FastifyRequest, log: { id: string; status: string }, details: Record<string, unknown> = {}) =>
    setAudit(request, { targetType: 'log', targetId: log.id, details: { status: log.status, ...details } });

  app.get('/api/admin/operations-logs', {
    config: { writesData: false },
    schema: {
      operationId: 'adminListLogs', tags: ['writing'],
      summary: 'Lists every log but drafts, last changed first, with the number of logs per status.',
      security: SECURITY.adminRead,
      querystring: AdminLogListQuery,
      response: { 200: AdminLogPageSchema, ...errorResponses },
    },
  }, async (request) => service().listForAdmin(actorOf(), request.query.status ?? null, request.query));

  app.get('/api/admin/operations-logs/:id', {
    config: { writesData: false },
    schema: {
      operationId: 'adminGetLog', tags: ['writing'], summary: 'Returns a log with its history and the Admin\'s allowed actions.',
      security: SECURITY.adminRead,
      params: LogIdParams,
      response: { 200: MemberLogSchema, ...errorResponses },
    },
  }, async (request) => service().get(actorOf(), request.params.id));

  for (const action of ACTIONS) {
    app.post(`/api/admin/operations-logs/:id/${action.path}`, {
      config: { writesData: true },
      schema: {
        operationId: action.operationId, tags: ['writing'], summary: action.summary,
        security: SECURITY.adminWrite,
        params: LogIdParams,
        body: action.note ? LogNoteSchema : action.path === 'publish' ? LogPublishSchema : LogVersionSchema,
        response: { 200: action.path === 'publish' ? PublishResultSchema : MemberLogResultSchema, ...errorResponses },
      },
    }, async (request) => {
      const { version, note, notify } = request.body as { version: number; note?: string; notify?: boolean };
      const logs = service();
      const actor = actorOf();
      const { id } = request.params;
      let log: MemberLog;
      switch (action.path) {
        case 'publish': {
          const result = logs.publish(actor, id, version, notify ?? true);
          audited(request, result.log, { notify: notify ?? true, announcementQueued: result.announcementQueued });
          return { log: result.log, notices: [], announcementQueued: result.announcementQueued };
        }
        case 'request-changes': log = logs.requestChanges(actor, id, version, note ?? ''); break;
        case 'reject': log = logs.reject(actor, id, version, note ?? ''); break;
        case 'unpublish': log = logs.unpublish(actor, id, version, note ?? ''); break;
      }
      audited(request, log, action.note ? { noted: Boolean(note?.trim()) } : {});
      return { log, notices: [] };
    });
  }

  app.delete('/api/admin/operations-logs/:id', {
    config: { writesData: true },
    schema: {
      operationId: 'adminDeleteLog', tags: ['writing'], summary: 'Deletes a log (not a draft) at its version, with its history.',
      security: SECURITY.adminWrite,
      params: LogIdParams,
      querystring: LogDeleteQuery,
      response: { 204: NoContent, ...errorResponses },
    },
  }, async (request, reply) => {
    const log = service().delete(actorOf(), request.params.id, request.query.version);
    audited(request, log);
    return reply.status(204).send(null);
  });
}
