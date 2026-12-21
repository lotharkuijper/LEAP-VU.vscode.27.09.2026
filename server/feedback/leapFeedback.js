// Mening over LEAP (2026-12-21, product owner; migratie 20261221120000).
//
// Studenten en docenten geven op het Dashboard één keer per kalendermaand een
// smiley (1 = niet goed, 2 = gaat wel, 3 = goed). Daarna kunnen ze, als ze willen,
// een korte vragenlijst en een opmerking toevoegen aan die stem.
//
// Privacy: dit gaat over LEAP, niet over de stof. Toch zien docenten er niets van.
// Alleen de beheerder van LEAP ziet een overzicht, zonder namen of gebruikers-id's,
// en zonder cursus (die wordt niet bewaard). Een opmerking mag alleen naar buiten
// (bijvoorbeeld voor bestuurders) als de schrijver "mag geciteerd worden" aanvinkte.

export const MOODS = Object.freeze([1, 2, 3]);
export const COMMENT_MAX = 2000;

// Vragen per rol, elk op een schaal van 1 tot 5. 'time' is omgekeerd gesteld
// ("kost me meer tijd dan het oplevert"); het overzicht toont het zoals gevraagd.
export const QUESTIONS = Object.freeze({
  student: Object.freeze(['understand', 'think', 'trust', 'recommend']),
  teacher: Object.freeze(['setup', 'grounding', 'time', 'recommend']),
});
export const FEATURES = Object.freeze({
  student: Object.freeze(['chat', 'explain', 'quiz', 'projects', 'journal']),
  teacher: Object.freeze(['material', 'concepts', 'quiz', 'projects', 'analytics']),
});

/** Kalendermaand als 'JJJJ-MM' (UTC). */
export const periodOf = (now = new Date()) => now.toISOString().slice(0, 7);

/** Eerste dag van de volgende maand: dan mag er weer gestemd worden. */
export function nextPeriodStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

/** De vragenlijst die bij deze gebruiker hoort. */
export function feedbackRole({ isAdmin, isTeacher }) {
  return isAdmin || isTeacher ? 'teacher' : 'student';
}

export function parseMood(body) {
  const mood = Number(body?.mood);
  return MOODS.includes(mood) ? mood : null;
}

/**
 * Controleer de uitgebreide antwoorden. Alles is optioneel; onbekende vragen of
 * onderdelen worden geweigerd, zodat er niets anders in de tabel komt.
 */
export function parseDetails(role, body) {
  const fail = (error) => ({ ok: false, error });
  const answers = {};
  const raw = body?.answers ?? {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return fail('Ongeldige antwoorden');
  for (const [key, value] of Object.entries(raw)) {
    if (!QUESTIONS[role].includes(key)) return fail('Onbekende vraag');
    if (value === null || value === undefined || value === '') continue;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 5) return fail('Een antwoord moet tussen 1 en 5 liggen');
    answers[key] = n;
  }
  const features = body?.features ?? [];
  if (!Array.isArray(features) || features.some((f) => !FEATURES[role].includes(f))) return fail('Onbekend onderdeel');
  const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';
  if (comment.length > COMMENT_MAX) return fail('De opmerking is te lang');
  return {
    ok: true,
    value: {
      answers: Object.keys(answers).length ? answers : null,
      features: features.length ? [...new Set(features)] : null,
      comment: comment || null,
      quote_ok: !!body?.quoteOk && !!comment,
    },
  };
}

const round1 = (x) => Math.round(x * 10) / 10;

/**
 * Overzicht voor de beheerder. Krijgt rijen zonder user_id en geeft per rol:
 * aantallen per smiley, per maand, gemiddelden per vraag en gebruikte onderdelen,
 * plus de opmerkingen (nieuwste eerst).
 */
export function summarize(rows) {
  const out = {};
  for (const role of ['student', 'teacher']) {
    const mine = rows.filter((r) => r.role === role);
    const moods = { 1: 0, 2: 0, 3: 0 };
    const months = new Map();
    const sums = Object.fromEntries(QUESTIONS[role].map((q) => [q, { total: 0, n: 0 }]));
    const features = Object.fromEntries(FEATURES[role].map((f) => [f, 0]));
    let detailed = 0;
    for (const r of mine) {
      if (moods[r.mood] !== undefined) moods[r.mood] += 1;
      const m = months.get(r.period) || { period: r.period, 1: 0, 2: 0, 3: 0 };
      if (m[r.mood] !== undefined) m[r.mood] += 1;
      months.set(r.period, m);
      if (r.answers || r.features || r.comment) detailed += 1; // zelfde regel als hasDetails
      for (const [q, v] of Object.entries(r.answers || {})) {
        if (sums[q] && Number.isInteger(v)) { sums[q].total += v; sums[q].n += 1; }
      }
      for (const f of r.features || []) if (features[f] !== undefined) features[f] += 1;
    }
    out[role] = {
      votes: mine.length,
      detailed,
      moods,
      months: [...months.values()].sort((a, b) => b.period.localeCompare(a.period)),
      averages: Object.fromEntries(Object.entries(sums).map(([q, s]) => [q, { avg: s.n ? round1(s.total / s.n) : null, n: s.n }])),
      features,
    };
  }
  // Alleen de maand, geen tijdstip: met een tijdstip zou je een opmerking aan
  // een inlog kunnen koppelen (zeker bij de kleine groep docenten).
  const comments = rows
    .filter((r) => r.comment)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 500)
    .map((r) => ({ period: r.period, role: r.role, mood: r.mood, comment: r.comment, quoteOk: !!r.quote_ok }));
  return { ...out, comments };
}

export function registerLeapFeedbackRoutes(app, deps) {
  const { supabaseAdmin, requireAuthUser, isLeapAdmin, now = () => new Date() } = deps;
  const db = () => supabaseAdmin;
  const missingTable = (err) => /leap_feedback/.test(err?.message || '') && /(does not exist|schema cache|Could not find)/i.test(err?.message || '');

  async function roleOf(auth) {
    const isAdmin = isLeapAdmin(auth.profile);
    if (isAdmin) return 'teacher';
    const { data } = await db().from('course_members').select('course_id')
      .eq('user_id', auth.user.id).eq('member_role', 'teacher').limit(1);
    return feedbackRole({ isAdmin, isTeacher: (data || []).length > 0 });
  }

  const hasDetails = (row) => !!(row.answers || row.features || row.comment);

  async function currentVote(userId) {
    return db().from('leap_feedback').select('id, mood, answers, features, comment')
      .eq('user_id', userId).eq('period', periodOf(now())).maybeSingle();
  }

  // Mag ik stemmen, en heb ik deze maand al gestemd?
  app.get('/api/leap-feedback', async (req, res) => {
    const auth = await requireAuthUser(req, res);
    if (!auth) return;
    const { data, error } = await currentVote(auth.user.id);
    if (error) {
      if (missingTable(error)) return res.json({ available: false });
      return res.status(500).json({ error: 'De feedback kon niet worden geladen' });
    }
    return res.json({
      available: true,
      role: await roleOf(auth),
      canVote: !data,
      current: data ? { id: data.id, mood: data.mood, hasDetails: hasDetails(data) } : null,
      nextVoteAt: data ? nextPeriodStart(now()) : null,
    });
  });

  // Een smiley: één keer per kalendermaand.
  app.post('/api/leap-feedback', async (req, res) => {
    const auth = await requireAuthUser(req, res);
    if (!auth) return;
    const mood = parseMood(req.body);
    if (!mood) return res.status(400).json({ error: 'Kies een van de drie smileys', code: 'badMood' });
    const role = await roleOf(auth);
    const { data, error } = await db().from('leap_feedback')
      .insert({ user_id: auth.user.id, period: periodOf(now()), role, mood }).select('id').single();
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'Je hebt deze maand al je mening gegeven', code: 'alreadyVoted' });
      if (missingTable(error)) return res.status(503).json({ error: 'Feedback geven is nog niet beschikbaar', code: 'unavailable' });
      return res.status(500).json({ error: 'De feedback kon niet worden opgeslagen' });
    }
    return res.status(201).json({ id: data.id, role });
  });

  // De vragenlijst en opmerking bij de eigen stem van deze maand.
  app.post('/api/leap-feedback/details', async (req, res) => {
    const auth = await requireAuthUser(req, res);
    if (!auth) return;
    const { data: vote, error } = await db().from('leap_feedback').select('id, role')
      .eq('user_id', auth.user.id).eq('period', periodOf(now())).maybeSingle();
    if (error) return res.status(500).json({ error: 'De feedback kon niet worden opgeslagen' });
    if (!vote) return res.status(404).json({ error: 'Kies eerst een smiley', code: 'noVote' });
    const parsed = parseDetails(vote.role, req.body);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error, code: 'badDetails' });
    const { error: upErr } = await db().from('leap_feedback')
      .update({ ...parsed.value, updated_at: now().toISOString() })
      .eq('id', vote.id).eq('user_id', auth.user.id);
    if (upErr) return res.status(500).json({ error: 'De feedback kon niet worden opgeslagen' });
    return res.json({ ok: true });
  });

  // Overzicht: alleen de beheerder van LEAP, nooit docenten. Zonder user_id.
  app.get('/api/admin/leap-feedback', async (req, res) => {
    const auth = await requireAuthUser(req, res);
    if (!auth) return;
    if (!isLeapAdmin(auth.profile)) return res.status(403).json({ error: 'Alleen voor de beheerder' });
    const rows = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db().from('leap_feedback')
        .select('period, role, mood, answers, features, comment, quote_ok, created_at')
        .order('created_at', { ascending: false }).range(from, from + PAGE - 1);
      if (error) {
        if (missingTable(error)) return res.status(503).json({ error: 'Feedback geven is nog niet beschikbaar', code: 'unavailable' });
        return res.status(500).json({ error: 'Het overzicht kon niet worden geladen' });
      }
      rows.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
    return res.json(summarize(rows));
  });
}
