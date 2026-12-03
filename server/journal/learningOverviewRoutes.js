import { requireAuthUser, userHasCourseAccess } from '../lib/auth.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { courseFeatureOnFor } from '../lib/courseFeatureGate.js';
import { createRateLimiter } from '../courses/enrollment.js';
import { buildLanguageInstruction, normalizeLang } from '../i18n/languages.js';
import { AZURE_CHAT_READY, OPENAI_MODEL, chatModelParams, openaiChatCompletion } from '../lib/azureOpenai.js';
import { isEmptyOrTruncatedCompletion } from '../lib/openaiSampling.js';
import {
  MAX_OVERVIEW_ENTRIES,
  activityOf,
  buildOverviewIndex,
  buildOverviewPrompt,
  parseOverviewOutput,
  parseOverviewRequest,
  selectOverviewEntries,
} from './learningOverview.js';
import { overviewQuestionsFrom } from '../courses/overviewQuestions.js';

// POST /api/journal/overview — "Maak een leeroverzicht" (server/journal/learningOverview.js).
// Leest ALLEEN de eigen aantekeningen van de ingelogde gebruiker in één cursus,
// maakt er een samenvatting van en geeft die terug. Er wordt niets opgeslagen en
// niets naar de docent gestuurd: de student downloadt het zelf.

// Per gebruiker hoogstens 10 overzichten per uur (één aanroep kost een grote prompt).
const overviewLimiter = createRateLimiter({ limit: 10, windowMs: 60 * 60 * 1000 });

export function registerLearningOverviewRoutes(app, { limiter = overviewLimiter, complete = openaiChatCompletion } = {}) {
  app.post('/api/journal/overview', async (req, res) => {
    const auth = await requireAuthUser(req, res);
    if (!auth) return;
    const parsed = parseOverviewRequest(req.body);
    if (!parsed.ok) return res.status(400).json({ error: 'Ongeldige aanvraag', code: parsed.code });
    const { courseId, from, to, activities } = parsed.value;
    const lang = normalizeLang(req.body?.lang);

    if (!(await userHasCourseAccess(auth.user, auth.profile, courseId))) {
      return res.status(403).json({ error: 'Geen toegang tot deze cursus', code: 'noAccess' });
    }
    if (!(await courseFeatureOnFor(auth.user, auth.profile, courseId, 'journal'))
        || !(await courseFeatureOnFor(auth.user, auth.profile, courseId, 'learningOverview'))) {
      return res.status(403).json({ error: 'Het leeroverzicht staat uit in deze cursus', code: 'feature_disabled' });
    }

    try {
      const { data: course } = await supabaseAdmin
        .from('courses').select('id, name, features').eq('id', courseId).maybeSingle();
      if (!course) return res.status(404).json({ error: 'Cursus niet gevonden', code: 'noCourse' });

      const { data: rows, error } = await supabaseAdmin
        .from('learning_journal_entries')
        .select('id, title, content, sections, activity_type, created_at')
        .eq('user_id', auth.user.id)
        .eq('course_id', courseId)
        .order('created_at', { ascending: true });
      if (error) return res.status(500).json({ error: 'Lezen mislukt' });

      const entries = selectOverviewEntries(rows || [], { from, to, activities });
      const questions = overviewQuestionsFrom(course.features);
      const base = { course: { id: course.id, name: course.name }, period: { from, to }, activities, questions };
      if (entries.length === 0) {
        return res.json({ ...base, entries: [], topics: [], patterns: [], index: [] });
      }
      if (entries.length > MAX_OVERVIEW_ENTRIES) {
        return res.status(400).json({ error: 'Te veel aantekeningen; kies een kortere periode', code: 'tooMany', count: entries.length, max: MAX_OVERVIEW_ENTRIES });
      }
      if (!AZURE_CHAT_READY) return res.status(503).json({ error: 'Taalmodel niet beschikbaar', code: 'llmUnavailable' });
      if (!limiter(auth.user.id)) {
        return res.status(429).json({ error: 'Je hebt de afgelopen tijd al veel overzichten gemaakt. Probeer het later opnieuw.', code: 'rateLimited' });
      }

      const { data: concepts } = await supabaseAdmin
        .from('concepts').select('name').eq('course_id', courseId).limit(300);
      const prompt = buildOverviewPrompt({
        entries,
        conceptNames: (concepts || []).map(c => c.name),
        languageInstruction: buildLanguageInstruction(lang, { force: true }),
      });
      const resp = await complete({
        model: OPENAI_MODEL,
        messages: [{ role: 'user', content: prompt }],
        ...chatModelParams({ temperature: 0.2, maxTokens: 4000 }),
      });
      if (!resp.ok) {
        console.error('[journal/overview] Taalmodel-fout:', resp.status);
        return res.status(502).json({ error: 'Het overzicht kon niet worden gemaakt. Probeer het later opnieuw.', code: 'failed' });
      }
      const data = await resp.json();
      if (isEmptyOrTruncatedCompletion(data)) {
        return res.status(502).json({ error: 'Het overzicht kon niet worden gemaakt. Kies een kortere periode of minder activiteiten.', code: 'failed' });
      }
      const { topics, patterns } = parseOverviewOutput(data.choices[0].message.content, entries.length);
      return res.json({
        ...base,
        entries: entries.map((e, i) => ({ n: i + 1, date: String(e.created_at).slice(0, 10), activity: activityOf(e.activity_type), title: e.title || '' })),
        topics,
        patterns,
        index: buildOverviewIndex(topics, entries),
      });
    } catch (err) {
      console.error('[journal/overview] Onverwachte fout:', err?.message || err);
      return res.status(500).json({ error: 'Interne fout' });
    }
  });
}
