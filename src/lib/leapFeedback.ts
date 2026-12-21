// Mening over LEAP (server/feedback/leapFeedback.js): één smiley per maand op het
// Dashboard, desgewenst met een korte vragenlijst. Alleen de beheerder ziet het overzicht.
import { authHeaders } from './authFetch';

export const COMMENT_MAX = 2000; // gelijk aan COMMENT_MAX op de server en de CHECK in de migratie

export type FeedbackRole = 'student' | 'teacher';
export type Mood = 1 | 2 | 3;

// Gelijk aan QUESTIONS en FEATURES in server/feedback/leapFeedback.js.
export const QUESTIONS: Record<FeedbackRole, readonly string[]> = {
  student: ['understand', 'think', 'trust', 'recommend'],
  teacher: ['setup', 'grounding', 'time', 'recommend'],
};
export const FEATURES: Record<FeedbackRole, readonly string[]> = {
  student: ['chat', 'explain', 'quiz', 'projects', 'journal'],
  teacher: ['material', 'concepts', 'quiz', 'projects', 'analytics'],
};

export interface FeedbackStatus {
  available: boolean;
  role?: FeedbackRole;
  canVote?: boolean;
  current?: { id: string; mood: Mood; hasDetails: boolean } | null;
  nextVoteAt?: string | null;
}

export interface FeedbackDetails {
  answers: Record<string, number>;
  features: string[];
  comment: string;
  quoteOk: boolean;
}

export interface RoleSummary {
  votes: number;
  detailed: number;
  moods: Record<'1' | '2' | '3', number>;
  months: Array<{ period: string; '1': number; '2': number; '3': number }>;
  averages: Record<string, { avg: number | null; n: number }>;
  features: Record<string, number>;
}
export interface FeedbackSummary {
  student: RoleSummary;
  teacher: RoleSummary;
  comments: Array<{ period: string; role: FeedbackRole; mood: Mood; comment: string; quoteOk: boolean }>;
}

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, { ...init, headers: { ...(await authHeaders()), ...(init.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body?.error || `HTTP ${r.status}`), { code: body?.code, status: r.status });
  return body as T;
}

export const loadFeedbackStatus = () => call<FeedbackStatus>('/api/leap-feedback');
export const sendMood = (mood: Mood) => call<{ id: string; role: FeedbackRole }>('/api/leap-feedback', { method: 'POST', body: JSON.stringify({ mood }) });
export const sendDetails = (d: FeedbackDetails) => call<{ ok: true }>('/api/leap-feedback/details', { method: 'POST', body: JSON.stringify(d) });
export const loadFeedbackSummary = () => call<FeedbackSummary>('/api/admin/leap-feedback');
