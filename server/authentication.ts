/**
 * The one authentication hook (AUTH-9, MEM-5). A route's mode comes from its path:
 * - `/api/admin/*` (except the Admin's sign-in): the Admin's session cookie only;
 * - `/api/member/*` (except the two sign-in routes, which need only the CSRF header): the member cookie only.
 * One cookie never grants the other, and a request carrying both is judged by the route's mode alone. Every
 * state-changing request to these routes needs the CSRF header (SEC-5). Handlers read `request.member` and never
 * inspect cookies.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AdminMember } from '../src/lib/api';
import { setAudit } from './audit';
import type { AppContext } from './context';
import { HttpError } from './http';
import { MemberAuthService } from './members';
import { hasValidSession, memberTokenHash, requireCsrfHeader } from './session';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in member on member routes (MEM-5). */
    member?: AdminMember;
  }
}

/** Member routes that need only the CSRF header: the sign-ins (MEM-6, IAM-6). */
const MEMBER_SIGN_IN_ROUTES = new Set(['/api/member/login', '/api/member/iam/login']);

export type AuthMode = 'none' | 'csrf' | 'admin' | 'member' | 'viewer';

/** The authentication mode of a route path. */
export function authMode(route: string): AuthMode {
  if (route === '/api/admin/login' || MEMBER_SIGN_IN_ROUTES.has(route)) return 'csrf';
  if (route.startsWith('/api/admin/')) return 'admin';
  if (route.startsWith('/api/member/')) return 'member';
  // Uploaded images (#10): anyone may ask; who is signed in decides what they see (`request.uploadViewer`).
  if (route === '/uploads/:name') return 'viewer';
  return 'none';
}

const isWrite = (request: FastifyRequest) => request.method !== 'GET' && request.method !== 'HEAD';

export function registerAuthentication(app: FastifyInstance, context: AppContext): void {
  app.addHook('onRequest', async (request) => {
    const route = request.routeOptions.url ?? request.url.split('?')[0];
    const mode = authMode(route);
    // The Admin's sign-in checks its own CSRF header and credentials (AUTH-9).
    if (mode === 'none' || route === '/api/admin/login') return;
    if (mode === 'viewer') {
      // The route answers 503 during a restore, while the database is being replaced.
      if (context.operation.maintenance) return;
      // A read only: neither cookie is required, and each grants only its own view.
      request.uploadViewer = {
        admin: hasValidSession(context, request),
        member: new MemberAuthService(context).session(memberTokenHash(request)),
      };
      return;
    }
    if (isWrite(request)) requireCsrfHeader(request);
    if (mode === 'admin' && !hasValidSession(context, request)) {
      throw new HttpError(401, 'unauthorized', 'Sign in as the admin to continue.');
    }
    if (mode === 'member') {
      const member = new MemberAuthService(context).session(memberTokenHash(request));
      if (!member) throw new HttpError(401, 'unauthorized', 'Sign in to continue.');
      request.member = member;
      // LOG-10: member requests name the member.
      setAudit(request, { actorType: 'member', actor: member.username });
    }
  });
}
