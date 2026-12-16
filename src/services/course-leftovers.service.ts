// Restanten van eerder verwijderde cursussen (server/courses/courseLeftovers.js), alleen voor beheerders.
import { authHeaders } from '../lib/authFetch';

export const LEFTOVER_KINDS = ['files', 'concepts', 'conversations', 'quizAttempts', 'settings'] as const;
export type LeftoverKind = typeof LEFTOVER_KINDS[number];

export interface CourseLeftovers extends Record<LeftoverKind, number> {
  folders: number;
  /** Alleen ter informatie: LEAP ruimt deze twee niet op. */
  journalEntries: number;
  sharedConcepts: number;
  folderNames: string[];
  conceptNames: string[];
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: await authHeaders() });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
  return body as T;
}

export const fetchCourseLeftovers = () => request<CourseLeftovers>('/api/admin/course-leftovers');

export const cleanCourseLeftovers = (kinds: LeftoverKind[]) =>
  request<{ ok: true }>('/api/admin/course-leftovers/clean', { method: 'POST', body: JSON.stringify({ kinds }) });
