/** The member UI's API calls (#6, MEM-6, IAM-6), all through `apiRequest()` (FE-2). */
import type { MemberLog, MemberLogCounts, MemberSession, Page } from './api';
import type { FieldError } from './errors';
import { ApiError, apiRequest } from './client';
import { filterParams } from './logSearch';
import type { LogFilters } from './logSearch';
import type { LogStatus } from './logRules';

/** The signed-in member, or null when no member session is valid. */
export async function getMemberSession(signal?: AbortSignal): Promise<MemberSession | null> {
  try {
    return await apiRequest<MemberSession>('/api/member/session', { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export const memberSignIn = (username: string, password: string) =>
  apiRequest<MemberSession>('/api/member/login', { method: 'POST', json: { username, password } });

/** The Traveller Name and password go to AGT IAM unchanged (IAM-6): never trimmed. */
export const memberIamSignIn = (travellerName: string, password: string) =>
  apiRequest<MemberSession>('/api/member/iam/login', { method: 'POST', json: { travellerName, password } });

export const memberSignOut = () => apiRequest<null>('/api/member/logout', { method: 'POST' });

export const changeMemberPassword = (currentPassword: string, password: string) =>
  apiRequest<MemberSession>('/api/member/password', { method: 'POST', json: { currentPassword, password } });

// ------------------------------------------------------------------ writing and review (#9)


export type LogWriteResult = { log: MemberLog; notices: FieldError[] };

export const getMemberLogCounts = () => apiRequest<MemberLogCounts>('/api/member/logs/counts');

export function listMemberLogs(scope: 'mine' | 'queue', cursor?: string | null) {
  const params = new URLSearchParams({ scope, limit: '50' });
  if (cursor) params.set('cursor', cursor);
  return apiRequest<Page<MemberLog>>(`/api/member/logs?${params.toString()}`);
}

/** The Manage page (#44): every log but other members' drafts, with the feed's filters and a status. */
export function listManagedLogs(status: LogStatus | '', filters: LogFilters, cursor?: string | null) {
  const params = filterParams(filters);
  params.set('limit', '50');
  if (status) params.set('status', status);
  if (cursor) params.set('cursor', cursor);
  return apiRequest<Page<MemberLog> & { total: number }>(`/api/member/logs/manage?${params.toString()}`);
}

export const getMemberLog = (id: string, signal?: AbortSignal) => apiRequest<MemberLog>(`/api/member/logs/${encodeURIComponent(id)}`, { signal });

export const createLog = (content: Record<string, unknown>) => apiRequest<LogWriteResult>('/api/member/logs', { method: 'POST', json: content });

export const updateLog = (id: string, version: number, content: Record<string, unknown>) =>
  apiRequest<LogWriteResult>(`/api/member/logs/${encodeURIComponent(id)}`, { method: 'PUT', json: { version, ...content } });

/** The status-changing actions, by their API path. */
export type LogTransition = 'submit' | 'withdraw' | 'publish' | 'request-changes' | 'reject' | 'unpublish';

export const transitionLog = (log: { id: string; version: number }, action: LogTransition, note?: string) =>
  apiRequest<LogWriteResult>(`/api/member/logs/${encodeURIComponent(log.id)}/${action}`, {
    method: 'POST', json: note === undefined ? { version: log.version } : { version: log.version, note },
  });

/** Publishes a log; its first publication is announced on Discord when `notify` is on and announcements are available (#36). */
export const publishLog = (log: { id: string; version: number }, notify: boolean) =>
  apiRequest<LogWriteResult & { announcementQueued: boolean }>(`/api/member/logs/${encodeURIComponent(log.id)}/publish`, {
    method: 'POST', json: { version: log.version, notify },
  });

export const deleteLog = (log: { id: string; version: number }) =>
  apiRequest<null>(`/api/member/logs/${encodeURIComponent(log.id)}?version=${log.version}`, { method: 'DELETE' });

// ------------------------------------------------------------------ revisions of published logs (#9)

export const reviseLog = (log: { id: string; version: number; revision: { version: number } | null }, content: Record<string, unknown>) =>
  apiRequest<LogWriteResult>(`/api/member/logs/${encodeURIComponent(log.id)}/revision`, {
    method: 'PUT', json: { version: log.version, ...(log.revision ? { revisionVersion: log.revision.version } : {}), ...content },
  });

export type RevisionAction = 'accept' | 'request-changes' | 'reject';

export const reviewRevision = (log: { id: string; revision: { version: number } | null }, action: RevisionAction, note?: string) =>
  apiRequest<LogWriteResult>(`/api/member/logs/${encodeURIComponent(log.id)}/revision/${action}`, {
    method: 'POST', json: { revisionVersion: log.revision?.version ?? 0, ...(note === undefined ? {} : { note }) },
  });

export const withdrawRevision = (log: { id: string; revision: { version: number } | null }) =>
  apiRequest<LogWriteResult>(`/api/member/logs/${encodeURIComponent(log.id)}/revision?revisionVersion=${log.revision?.version ?? 0}`, { method: 'DELETE' });

// ------------------------------------------------------------------ image uploads (#10)

/** A stored image; its `url` goes into a log image's `url`. */
export interface UploadedImage { id: string; url: string; mimeType: string; size: number; width: number; height: number }

export function uploadImage(file: File): Promise<UploadedImage> {
  const body = new FormData();
  body.append('file', file);
  return apiRequest<UploadedImage>('/api/member/uploads', { method: 'POST', body });
}
