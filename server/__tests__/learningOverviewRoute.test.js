// POST /api/journal/overview: alleen met toegang tot de cursus en als leerdagboek
// én leeroverzicht aan staan; leest alleen de eigen aantekeningen; schrijft niets;
// en zonder aantekeningen geen aanroep van het taalmodel.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const COURSE = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ access: true, features: {}, rows: [], queries: [], writes: [], llmCalls: 0, llmText: '' }));

vi.mock('../lib/auth.js', () => ({
  requireAuthUser: async () => ({ user: { id: 'me' }, profile: { role: 'student' } }),
  userHasCourseAccess: async () => h.access,
}));
vi.mock('../lib/courseFeatureGate.js', () => ({
  courseFeatureOnFor: async (_u, _p, _c, feature) => h.features[feature] !== false,
}));
vi.mock('../lib/supabase.js', () => {
  const from = (table) => {
    const q = { table, filters: [] };
    h.queries.push(q);
    const b = {
      select: () => b,
      eq: (col, val) => { q.filters.push([col, val]); return b; },
      order: () => b,
      limit: () => b,
      insert: () => { h.writes.push(table); return b; },
      update: () => { h.writes.push(table); return b; },
      delete: () => { h.writes.push(table); return b; },
      upsert: () => { h.writes.push(table); return b; },
      maybeSingle: async () => ({ data: table === 'courses' ? { id: COURSE, name: 'E&B1', features: { overviewQuestions: ['Wat vond je lastig?'] } } : null, error: null }),
      then: (resolve) => resolve({ data: table === 'learning_journal_entries' ? h.rows : [{ name: 'Elasticiteit' }], error: null }),
    };
    return b;
  };
  return { supabaseAdmin: { from } };
});
vi.mock('../lib/azureOpenai.js', () => ({ AZURE_CHAT_READY: true, OPENAI_MODEL: 'm', chatModelParams: () => ({}), openaiChatCompletion: async () => ({}) }));

const { registerLearningOverviewRoutes } = await import('../journal/learningOverviewRoutes.js');
const routes = {};
let allow = true;
registerLearningOverviewRoutes({ post: (p, fn) => { routes[p] = fn; } }, {
  limiter: () => allow,
  complete: async () => {
    h.llmCalls += 1;
    return { ok: true, json: async () => ({ choices: [{ message: { content: h.llmText }, finish_reason: 'stop' }] }) };
  },
});

function call(body) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); return this; } };
    routes['/api/journal/overview']({ body, headers: {} }, res);
  });
}

beforeEach(() => {
  Object.assign(h, { access: true, features: {}, rows: [], queries: [], writes: [], llmCalls: 0, llmText: '' });
  allow = true;
});

describe('POST /api/journal/overview', () => {
  it('zonder toegang tot de cursus: 403', async () => {
    h.access = false;
    expect((await call({ courseId: COURSE })).status).toBe(403);
    expect(h.queries).toEqual([]);
  });

  it('leeroverzicht of leerdagboek uit: 403', async () => {
    h.features = { learningOverview: false };
    expect((await call({ courseId: COURSE })).body.code).toBe('feature_disabled');
    h.features = { journal: false };
    expect((await call({ courseId: COURSE })).body.code).toBe('feature_disabled');
  });

  it('leest alleen de eigen aantekeningen van deze cursus, ook als er een ander id wordt meegestuurd', async () => {
    await call({ courseId: COURSE, userId: 'iemand-anders' });
    const q = h.queries.find(x => x.table === 'learning_journal_entries');
    expect(q.filters).toEqual(expect.arrayContaining([['user_id', 'me'], ['course_id', COURSE]]));
    expect(q.filters.some(([, v]) => v === 'iemand-anders')).toBe(false);
  });

  it('zonder aantekeningen: leeg overzicht met de vragen, geen taalmodel', async () => {
    const r = await call({ courseId: COURSE });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ entries: [], topics: [], questions: ['Wat vond je lastig?'], course: { name: 'E&B1' } });
    expect(h.llmCalls).toBe(0);
  });

  it('maakt het overzicht en schrijft niets weg', async () => {
    h.rows = [
      { title: 'Uitleg: elasticiteit', activity_type: 'explanation_reflection', created_at: '2026-11-02T09:00:00Z', content: 'x', learning_level: 5 },
      { title: 'Quiz: elasticiteit', activity_type: 'quiz_reflection', created_at: '2026-11-09T09:00:00Z', content: 'y' },
    ];
    h.llmText = '### TOPIC: Elasticiteit\nENTRIES: 1, 2\nWENT_WELL:\n- Je legde het helder uit [1]\n### PATTERNS\n- Je oefende na het uitleggen [1, 2]';
    const r = await call({ courseId: COURSE, lang: 'en' });
    expect(r.status).toBe(200);
    expect(r.body.entries).toEqual([
      { n: 1, date: '2026-11-02', activity: 'explain', title: 'Uitleg: elasticiteit' },
      { n: 2, date: '2026-11-09', activity: 'quiz', title: 'Quiz: elasticiteit' },
    ]);
    expect(r.body.topics[0]).toMatchObject({ name: 'Elasticiteit', entries: [1, 2], wentWell: [{ text: 'Je legde het helder uit', refs: [1] }] });
    expect(r.body.index[0].counts).toMatchObject({ explain: 1, quiz: 1 });
    expect(JSON.stringify(r.body)).not.toContain('learning_level');
    expect(h.writes).toEqual([]);
  });

  it('rem: 429 na te veel overzichten', async () => {
    h.rows = [{ title: 'A', activity_type: 'chat_reflection', created_at: '2026-11-02T09:00:00Z', content: 'x' }];
    allow = false;
    expect((await call({ courseId: COURSE })).body.code).toBe('rateLimited');
    expect(h.llmCalls).toBe(0);
  });

  it('te veel aantekeningen: 400 met het aantal', async () => {
    h.rows = Array.from({ length: 151 }, (_, i) => ({ title: `A${i}`, activity_type: 'chat_reflection', created_at: '2026-11-02T09:00:00Z', content: 'x' }));
    const r = await call({ courseId: COURSE });
    expect(r.body).toMatchObject({ code: 'tooMany', count: 151, max: 150 });
    expect(h.llmCalls).toBe(0);
  });
});
