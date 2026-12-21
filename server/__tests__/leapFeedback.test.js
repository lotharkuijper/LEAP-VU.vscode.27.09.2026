// Mening over LEAP (server/feedback/leapFeedback.js, migratie 20261221120000):
// één smiley per maand, een korte vragenlijst, en een overzicht zonder namen dat
// alleen de beheerder ziet.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  FEATURES, QUESTIONS, feedbackRole, nextPeriodStart, parseDetails, parseMood, periodOf, registerLeapFeedbackRoutes, summarize,
} from '../feedback/leapFeedback.js';

const root = path.resolve(__dirname, '..', '..');

// Kleine nagebootste database: genoeg voor deze routes.
function fakeDb(tables) {
  const from = (name) => {
    const rows = tables[name] || (tables[name] = []);
    let filters = [];
    let op = 'select';
    let payload = null;
    let range = null;
    const match = () => rows.filter((r) => filters.every(([c, v]) => r[c] === v));
    const run = () => {
      if (op === 'insert') {
        if (name === 'leap_feedback' && rows.some((r) => r.user_id === payload.user_id && r.period === payload.period)) {
          return { data: null, error: { code: '23505', message: 'duplicate key' } };
        }
        const row = { id: `id${rows.length + 1}`, created_at: new Date().toISOString(), quote_ok: false, ...payload };
        rows.push(row);
        return { data: row, error: null };
      }
      if (op === 'update') { for (const r of match()) Object.assign(r, payload); return { data: null, error: null }; }
      let out = match();
      if (range) out = out.slice(range[0], range[1] + 1);
      return { data: out, error: null };
    };
    const q = {
      select: (cols) => { q.cols = cols; return q; },
      insert: (p) => { op = 'insert'; payload = p; return q; },
      update: (p) => { op = 'update'; payload = p; return q; },
      eq: (c, v) => { filters.push([c, v]); return q; },
      order: () => q,
      limit: () => q,
      range: (a, b) => { range = [a, b]; return q; },
      single: async () => run(),
      maybeSingle: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: r.error }; },
      then: (ok, bad) => Promise.resolve(run()).then(ok, bad),
    };
    return q;
  };
  return { from };
}

function setup({ teacherIn = [], admin = 'admin1' } = {}) {
  const tables = {
    leap_feedback: [],
    course_members: teacherIn.map((u) => ({ user_id: u, course_id: 'C', member_role: 'teacher' })),
  };
  const routes = {};
  const app = new Proxy({}, { get: (_t, method) => (p, h) => { routes[`${String(method)} ${p}`] = h; } });
  let user = 's1';
  registerLeapFeedbackRoutes(app, {
    supabaseAdmin: fakeDb(tables),
    requireAuthUser: async () => ({ user: { id: user }, profile: { role: user === admin ? 'admin' : 'student' } }),
    isLeapAdmin: (p) => p?.role === 'admin',
    now: () => new Date('2026-12-21T10:00:00Z'),
  });
  const call = async (key, body) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(x) { this.body = x; return this; } };
    await routes[key]({ headers: {}, body }, res);
    return res;
  };
  return { call, tables, as: (u) => { user = u; } };
}

describe('regels', () => {
  it('één stem per kalendermaand; daarna weer vanaf de eerste van de volgende maand', () => {
    expect(periodOf(new Date('2026-12-31T23:00:00Z'))).toBe('2026-12');
    expect(nextPeriodStart(new Date('2026-12-21T10:00:00Z'))).toBe('2027-01-01T00:00:00.000Z');
  });
  it('alleen drie smileys', () => {
    expect(parseMood({ mood: 3 })).toBe(3);
    expect(parseMood({ mood: 4 })).toBeNull();
    expect(parseMood({})).toBeNull();
  });
  it('docenten en beheerder krijgen de docentenvragen', () => {
    expect(feedbackRole({ isAdmin: true, isTeacher: false })).toBe('teacher');
    expect(feedbackRole({ isAdmin: false, isTeacher: true })).toBe('teacher');
    expect(feedbackRole({ isAdmin: false, isTeacher: false })).toBe('student');
  });
  it('antwoorden: alleen de eigen vragen, 1 t/m 5; citeren alleen met een opmerking', () => {
    const ok = parseDetails('student', { answers: { think: 5, trust: '' }, features: ['chat', 'chat'], comment: '  Fijn  ', quoteOk: true });
    expect(ok).toEqual({ ok: true, value: { answers: { think: 5 }, features: ['chat'], comment: 'Fijn', quote_ok: true } });
    expect(parseDetails('student', { answers: { setup: 3 } }).ok).toBe(false);
    expect(parseDetails('student', { answers: { think: 6 } }).ok).toBe(false);
    expect(parseDetails('student', { features: ['analytics'] }).ok).toBe(false);
    expect(parseDetails('teacher', { comment: 'x'.repeat(2001) }).ok).toBe(false);
    expect(parseDetails('teacher', { quoteOk: true }).value.quote_ok).toBe(false);
  });
  it('de vragen en onderdelen zijn gelijk aan die in de browser', () => {
    const src = fs.readFileSync(path.join(root, 'src/lib/leapFeedback.ts'), 'utf8');
    for (const role of ['student', 'teacher']) {
      for (const q of QUESTIONS[role]) expect(src).toContain(`'${q}'`);
      for (const f of FEATURES[role]) expect(src).toContain(`'${f}'`);
    }
  });
});

describe('stemmen', () => {
  it('een student stemt één keer per maand en vult daarna de eigen stem aan', async () => {
    const s = setup();
    expect((await s.call('get /api/leap-feedback')).body).toMatchObject({ available: true, role: 'student', canVote: true, current: null });
    expect((await s.call('post /api/leap-feedback', { mood: 3 })).code).toBe(201);
    expect((await s.call('post /api/leap-feedback', { mood: 1 })).body.code).toBe('alreadyVoted');
    expect((await s.call('post /api/leap-feedback/details', { answers: { think: 4 }, comment: 'Goed' })).code).toBe(200);
    const st = (await s.call('get /api/leap-feedback')).body;
    expect(st).toMatchObject({ canVote: false, current: { mood: 3, hasDetails: true }, nextVoteAt: '2027-01-01T00:00:00.000Z' });
    expect(s.tables.leap_feedback[0]).toMatchObject({ user_id: 's1', period: '2026-12', role: 'student', mood: 3, answers: { think: 4 } });
  });
  it('zonder stem geen vragenlijst; een docent krijgt de docentenvragen', async () => {
    const s = setup({ teacherIn: ['t1'] });
    s.as('t1');
    expect((await s.call('post /api/leap-feedback/details', { comment: 'x' })).code).toBe(404);
    expect((await s.call('post /api/leap-feedback', { mood: 2 })).body.role).toBe('teacher');
    expect((await s.call('post /api/leap-feedback/details', { answers: { think: 3 } })).code).toBe(400);
  });
  it('je kunt alleen je eigen stem aanvullen', async () => {
    const s = setup();
    await s.call('post /api/leap-feedback', { mood: 1 });
    s.as('s2');
    expect((await s.call('post /api/leap-feedback/details', { comment: 'niet van mij' })).code).toBe(404);
    expect(s.tables.leap_feedback[0].comment).toBeUndefined();
  });
});

describe('overzicht: alleen de beheerder, zonder namen', () => {
  it('een docent of student krijgt 403', async () => {
    const s = setup({ teacherIn: ['t1'] });
    s.as('t1');
    expect((await s.call('get /api/admin/leap-feedback')).code).toBe(403);
    s.as('s1');
    expect((await s.call('get /api/admin/leap-feedback')).code).toBe(403);
  });
  it('de beheerder ziet aantallen, gemiddelden en opmerkingen, nooit een gebruikers-id', async () => {
    const s = setup({ teacherIn: ['t1'] });
    s.as('s1'); await s.call('post /api/leap-feedback', { mood: 3 });
    await s.call('post /api/leap-feedback/details', { answers: { think: 5 }, features: ['quiz'], comment: 'Helpt echt', quoteOk: true });
    s.as('s2'); await s.call('post /api/leap-feedback', { mood: 1 });
    await s.call('post /api/leap-feedback/details', { answers: { think: 2 } });
    s.as('t1'); await s.call('post /api/leap-feedback', { mood: 2 });
    s.as('admin1');
    const res = await s.call('get /api/admin/leap-feedback');
    expect(res.code).toBe(200);
    expect(res.body.student).toMatchObject({ votes: 2, detailed: 2, moods: { 1: 1, 2: 0, 3: 1 }, features: { quiz: 1 } });
    expect(res.body.student.averages.think).toEqual({ avg: 3.5, n: 2 });
    expect(res.body.teacher.votes).toBe(1);
    expect(res.body.comments).toEqual([expect.objectContaining({ role: 'student', mood: 3, comment: 'Helpt echt', quoteOk: true })]);
    const text = JSON.stringify(res.body);
    for (const id of ['s1', 's2', 't1']) expect(text).not.toContain(`"${id}"`);
    expect(text).not.toContain('user_id');
    expect(text).not.toContain('created_at'); // geen tijdstip: alleen de maand
    expect(res.body.comments[0].period).toBe('2026-12');
  });
  it('summarize gebruikt alleen wat het krijgt', () => {
    const out = summarize([]);
    expect(out.student.votes).toBe(0);
    expect(out.comments).toEqual([]);
  });
});

describe('de tabel', () => {
  it('alleen de server leest en schrijft; weg met het account; terugdraaien kan', () => {
    const up = fs.readFileSync(path.join(root, 'supabase/migrations/20261221120000_leap_feedback.sql'), 'utf8');
    expect(up).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(up).not.toMatch(/CREATE POLICY/);
    expect(up).toMatch(/REVOKE ALL ON public\.leap_feedback FROM anon, authenticated/);
    expect(up).toMatch(/REFERENCES public\.profiles\(id\) ON DELETE CASCADE/);
    expect(up).toMatch(/UNIQUE \(user_id, period\)/);
    expect(fs.existsSync(path.join(root, 'supabase/rollback/20261221120000_leap_feedback_down.sql'))).toBe(true);
  });
});
