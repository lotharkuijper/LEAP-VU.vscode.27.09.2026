// Gespreksvragen van de docent bij het leeroverzicht (2026-12-03). De enige
// waarde in courses.features die geen schakelaar is: {"overviewQuestions": ["…"]}.
// Studenten zien ze als optionele suggestie bij hun reflectie
// (server/journal/learningOverview.js). Spiegel in src/lib/courseFeatures.ts.

export const OVERVIEW_QUESTIONS_KEY = 'overviewQuestions';
const MAX_QUESTIONS = 3;
const QUESTION_MAX_CHARS = 300;

/** Opgeslagen vragen uit courses.features (rommel = geen vragen). */
export function overviewQuestionsFrom(rawFeatures) {
  const q = rawFeatures && typeof rawFeatures === 'object' && !Array.isArray(rawFeatures) ? rawFeatures[OVERVIEW_QUESTIONS_KEY] : null;
  if (!Array.isArray(q)) return [];
  return q.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, QUESTION_MAX_CHARS)).slice(0, MAX_QUESTIONS);
}

/** Valideert de vragen uit een PATCH: lijst van hoogstens 3 teksten van hoogstens 300 tekens; lege vallen weg. */
export function parseOverviewQuestions(value) {
  if (!Array.isArray(value) || value.length > MAX_QUESTIONS) return { ok: false };
  const out = [];
  for (const v of value) {
    if (typeof v !== 'string' || v.length > QUESTION_MAX_CHARS) return { ok: false };
    const t = v.trim();
    if (t) out.push(t);
  }
  return { ok: true, value: out };
}
