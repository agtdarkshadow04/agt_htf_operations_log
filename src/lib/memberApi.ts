/** The member UI's API calls (#6, MEM-6, IAM-6), all through `apiRequest()` (FE-2). */
import type { MemberSession } from './api';
import { ApiError, apiRequest } from './client';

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
