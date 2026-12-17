// Een casus met vervolgvragen (2026-12-17): één verhaal dat vanuit verschillende
// begrippen wordt bekeken. De vragen komen één voor één, in de volgorde van de
// leerlijn; pas na een antwoord komt de volgende vraag met haar nieuwe informatie.
//
// De casus wordt eerst helemaal geschreven. Daardoor weet de controle wat er nog
// komt en kan zij nagaan of een eerder stuk een later antwoord verklapt
// (buildSpoilerPrompt). Daarna gaat elke vraag door de gewone kwaliteitscontrole
// (quizVerify.js). Een casus komt altijd uit het cursusmateriaal.

import { languageEnglishName, normalizeLang } from '../i18n/languages.js';
import { MIN_CASE_STEPS, caseStepCount } from './caseSize.js';
import { checkQuestionStructure, extractJSON, secondPersonRule } from './quizQuestions.js';
import { askWithRetry, hasCourseMaterial, verifyQuestions } from './quizVerify.js';

const MAX_CASE_ROUNDS = 3;
const MAX_REVIEWS = 3;
const CASE_MAX_TOKENS = 6000;

const DIFFICULTY = { easy: 'makkelijk', medium: 'gemiddeld', hard: 'moeilijk' };
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const text = (v) => (Array.isArray(v) ? v.join('\n') : typeof v === 'string' ? v : '').trim();

const CASE_JSON = '{"context":"het verhaal","steps":[{"topic":"","newInfo":"","question":"","modelAnswer":"","rubric":""}],"leftOut":[]}';

const languageRule = (lang) => `Schrijf alle leesbare tekst in het ${languageEnglishName(normalizeLang(lang)) || 'Dutch'}. Laat de JSON-sleutels en de waarden van "topic" en "leftOut" letterlijk staan.`;

const material = (ragContext) => `Cursusmateriaal (de enige bron voor de vakinhoud):\n"""\n${ragContext}\n"""`;

/** De opdracht om één casus met vervolgvragen te schrijven. `topics` staat in de volgorde van de leerlijn. */
export function buildCasePrompt({ topics, difficulty, ragContext, lang = 'nl' }) {
  const count = caseStepCount(topics.length);
  const single = topics.length === 1;
  const task = single
    ? `Schrijf één casus met ${count} vervolgvragen over "${topics[0]}". Elke vraag bekijkt dat onderwerp vanuit een andere invalshoek.`
    : `Schrijf één casus met ${count} vervolgvragen, één per onderwerp, precies in deze volgorde:\n${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}`;
  return `${task}
Niveau: ${DIFFICULTY[difficulty] || DIFFICULTY.medium}.

${material(ragContext)}

Het verhaal ("context")
- 4 tot 7 zinnen over één realistische situatie waar alle vragen over gaan. De situatie mag je bedenken; de vakinhoud komt uit het cursusmateriaal.
- Geef alleen wat nodig is voor vraag 1. Bewaar wat pas later nodig is voor "newInfo".

De vragen ("steps")
- De student ziet ze één voor één. Elke vraag stelt één ding en is in 2 tot 6 zinnen te beantwoorden.
- "newInfo": 0 tot 3 zinnen die pas bij deze vraag in beeld komen, of een lege tekst. Geef feiten en waarnemingen, nooit de conclusie of de uitleg die de student zelf moet bedenken.
- Elke vraag is te maken zonder het goede antwoord op een eerdere vraag te kennen.
- "modelAnswer": 2 tot 6 zinnen. "rubric": 2 tot 4 punten, in één tekst met een streepje per punt. Beide alleen op grond van het cursusmateriaal.
- "topic": ${single ? `altijd "${topics[0]}"` : 'het onderwerp, letterlijk overgenomen uit de lijst'}.

Verklap zo min mogelijk
- Het verhaal, nieuwe informatie, een vraag of een modelantwoord mag het antwoord op een vraag die nog komt niet weggeven. Na elk antwoord ziet de student ook het modelantwoord.
- Noem de vakterm niet in de vraag als het herkennen ervan bij het antwoord hoort.
${count <= MIN_CASE_STEPS || single ? '' : '- Past een onderwerp echt niet in dit verhaal, sleep het er dan niet bij: laat die vraag weg en zet het onderwerp in "leftOut".\n'}
${secondPersonRule(lang)}
${languageRule(lang)}

Geef ALLEEN JSON (geen markdown-codeblok):
${CASE_JSON}`;
}

/** Leest een casus uit het antwoord van het taalmodel; elke vraag krijgt zijn begrip. */
export function parseCase(raw, concepts) {
  const obj = typeof raw === 'string' ? extractJSON(raw, 'object') : raw;
  const byName = new Map(concepts.map((c) => [norm(c.name), c]));
  const steps = (Array.isArray(obj?.steps) ? obj.steps : []).map((s) => ({
    conceptId: (concepts.length === 1 ? concepts[0] : byName.get(norm(s?.topic)))?.id || null,
    newInfo: text(s?.newInfo),
    question: text(s?.question),
    modelAnswer: text(s?.modelAnswer),
    rubric: text(s?.rubric),
  }));
  const leftOut = (Array.isArray(obj?.leftOut) ? obj.leftOut : []).map((n) => byName.get(norm(n))?.id).filter(Boolean);
  return { context: text(obj?.context), steps, leftOut };
}

/** De casus als quizvragen. Elke vraag draagt het verhaal en wat er al bekend was, zodat nakijken losstaand kan. */
export function caseQuestions({ context, steps }) {
  return steps.map((s, i) => ({
    type: 'casus',
    step: i,
    context,
    earlierInfo: steps.slice(0, i).map((p) => p.newInfo).filter(Boolean).join('\n\n'),
    newInfo: s.newInfo,
    question: s.question,
    modelAnswer: s.modelAnswer,
    rubric: s.rubric,
    source: 'rag',
    conceptId: s.conceptId,
  }));
}

/** Een reden als de casus niet klopt van opbouw, anders null. */
export function checkCase(kase, concepts) {
  if (kase.steps.length < MIN_CASE_STEPS) return 'te weinig vragen in de casus';
  if (kase.steps.length > caseStepCount(concepts.length)) return 'te veel vragen in de casus';
  for (const q of caseQuestions(kase)) {
    const reason = checkQuestionStructure(q);
    if (reason) return reason;
  }
  if (concepts.length > 1) {
    const places = kase.steps.map((s) => concepts.findIndex((c) => c.id === s.conceptId));
    if (places.some((p) => p < 0)) return 'vraag zonder gekozen onderwerp';
    if (places.some((p, i) => i > 0 && p <= places[i - 1])) return 'vragen staan niet in de volgorde van de leerlijn';
  }
  return null;
}

const caseForReview = (kase, concepts) => {
  const name = new Map(concepts.map((c) => [c.id, c.name]));
  return { context: kase.context, steps: kase.steps.map(({ conceptId, ...s }) => ({ topic: name.get(conceptId), ...s })) };
};

/** Controle van de hele casus: verklapt een eerder stuk een later antwoord, en kan elke vraag los worden gemaakt? */
export function buildSpoilerPrompt(kase, { concepts, ragContext, lang = 'nl' }) {
  return `Je bent een zeer kritische toetsdeskundige. Je controleert een casus waarvan de vragen één voor één in beeld komen.

${material(ragContext)}

De volledige casus, met antwoorden (JSON):
${JSON.stringify(caseForReview(kase, concepts), null, 2)}

Wat de student ziet, stap voor stap:
- Bij vraag n: het verhaal, alle "newInfo" tot en met vraag n, en vraag n zelf.
- Na het antwoord op vraag n: het modelantwoord van vraag n. Pas daarna komt vraag n+1.

Ga per vraag na wat de student al heeft gezien op het moment dat die moet antwoorden:
1. Geeft iets daarvan (verhaal, nieuwe informatie, deze of een eerdere vraag, een eerder modelantwoord) het antwoord weg? Feiten waar de student zelf nog een redenering op moet bouwen, verklappen niets.
2. Noemt de vraag de vakterm, terwijl het herkennen ervan bij het antwoord hoort?
3. Is de vraag alleen te maken met het goede antwoord op een eerdere vraag?

Geef elk probleem een "severity": "clear" als de student het antwoord kan overnemen of de vraag anders niet kan maken, "slight" als het alleen een duwtje geeft.
Zijn er problemen, lever dan in "repairedCase" de hele casus opnieuw: dezelfde vragen in dezelfde volgorde met dezelfde "topic", en verander alleen wat nodig is. Informatie die te vroeg komt, verhuist naar een latere "newInfo" of wordt neutraler. Blijf bij het cursusmateriaal en houd getallen kloppend.
${languageRule(lang)}

Geef ALLEEN JSON (geen markdown-codeblok):
{"problems":[{"question":1,"severity":"clear","why":""}],"repairedCase":null}`;
}

function parseReview(content, concepts) {
  const raw = extractJSON(content, 'object');
  if (!Array.isArray(raw?.problems)) throw new Error('controle van de casus gaf geen oordeel');
  const severe = raw.problems.filter((p) => p?.severity !== 'slight');
  return {
    clear: severe.length,
    slight: raw.problems.length - severe.length,
    repaired: raw.repairedCase && typeof raw.repairedCase === 'object' ? parseCase(raw.repairedCase, concepts) : null,
  };
}

/** Laat de casus controleren en verbeteren tot niets meer wordt verklapt, met een grens aan het aantal rondes. */
async function reviewCase(kase, { concepts, ragContext, lang, ask, onRepair }) {
  let current = kase;
  let repaired = false;
  for (let i = 1; ; i++) {
    const review = parseReview(await askWithRetry(ask, buildSpoilerPrompt(current, { concepts, ragContext, lang }), CASE_MAX_TOKENS), concepts);
    const last = i >= MAX_REVIEWS;
    const better = review.repaired && !checkCase(review.repaired, concepts) && review.repaired.steps.length === current.steps.length;
    // Een duwtje is na één verbetering goed genoeg; een weggegeven antwoord niet.
    if (last || !better || (review.clear === 0 && (review.slight === 0 || repaired))) {
      return { kase: current, leaks: review.clear };
    }
    onRepair?.();
    current = { ...review.repaired, leftOut: current.leftOut };
    repaired = true;
  }
}

/** Houdt de goedgekeurde vragen over. Nieuwe informatie van een afgekeurde vraag schuift door: een latere vraag kan haar nodig hebben. */
export function keepApproved(kase, approved) {
  const byStep = new Map(approved.map((q) => [q.step, q]));
  const steps = [];
  let carried = [];
  kase.steps.forEach((s, i) => {
    const q = byStep.get(i);
    if (!q) { carried.push(s.newInfo); return; }
    steps.push({ ...s, question: q.question, modelAnswer: q.modelAnswer, rubric: q.rubric, newInfo: [...carried, s.newInfo].filter(Boolean).join('\n\n') });
    carried = [];
  });
  return { ...kase, steps };
}

/**
 * Stelt één casus samen. Zelfde uitkomst als composeQuiz, met `leftOut`: de
 * namen van begrippen die niet in deze casus pasten.
 *
 * @param {object} p
 * @param {Array<{id:string,name:string}>} p.concepts  in de volgorde van de leerlijn
 * @param {(prompt:string, maxTokens:number) => Promise<string>} p.write  schrijft de casus
 * @param {(prompt:string, maxTokens:number) => Promise<string>} p.ask  controle
 */
export async function composeCase({ concepts, difficulty, ragContext, lang, write, ask, onProgress }) {
  const verification = { accepted: 0, repaired: 0, rejected: 0, failed: 0 };
  const target = caseStepCount(concepts.length);
  const result = (kase, status) => {
    const questions = kase ? caseQuestions(kase) : [];
    const used = new Set(questions.map((q) => q.conceptId));
    return {
      questions,
      counts: { rag: questions.length, itembank: 0, llm: 0 },
      verification,
      status,
      leftOut: kase ? concepts.filter((c) => !used.has(c.id)).map((c) => c.name) : [],
    };
  };
  if (!hasCourseMaterial(ragContext)) return result(null, 'no_course_material');

  let shown = 0;
  const progress = (phase, approved = 0) => {
    shown = Math.max(shown, Math.min(approved, target));
    try { onProgress?.({ phase, approved: shown, target }); } catch { /* voortgang mag de casus niet breken */ }
  };
  const failed = (err) => { verification.failed += 1; verification.lastError = err?.message || String(err); };
  const prompt = buildCasePrompt({ topics: concepts.map((c) => c.name), difficulty, ragContext, lang });

  let best = null;
  for (let round = 0; round < MAX_CASE_ROUNDS; round++) {
    progress(round === 0 ? 'writing' : 'replacing');
    try {
      const reject = (reason) => {
        console.warn('[quiz-case] casus afgekeurd:', reason);
        verification.rejected += 1;
      };
      const draft = parseCase(await write(prompt, CASE_MAX_TOKENS), concepts);
      const invalid = checkCase(draft, concepts);
      if (invalid) { reject(invalid); continue; }
      progress('checking');
      const reviewOpts = { concepts, ragContext, lang, ask, onRepair: () => progress('repairing') };
      const reviewed = await reviewCase(draft, reviewOpts);
      // Liever geen casus dan een die het antwoord weggeeft.
      if (reviewed.leaks > 0) { reject('verklapt een antwoord'); continue; }

      let approved = 0;
      const report = await verifyQuestions(caseQuestions(reviewed.kase), 'generated', {
        ragContext, topics: concepts.map((c) => c.name), ask,
        onRepair: () => progress('repairing', approved),
        onChecked: (ok) => { if (ok) approved++; progress('checking', approved); },
      });
      for (const key of ['accepted', 'repaired']) verification[key] += report[key];
      verification.rejected += report.rejected.length;
      verification.failed += report.failed.length;
      if (report.failed.length) verification.lastError = report.failed.at(-1).reason;

      const kase = keepApproved(reviewed.kase, report.kept);
      if (kase.steps.length < MIN_CASE_STEPS) continue;
      // Een vraag is nog veranderd of weggevallen: kijk opnieuw of er niets wordt verklapt.
      if (report.repaired > 0 || kase.steps.length < reviewed.kase.steps.length) {
        // Alleen het oordeel telt: een verbetering zou niet meer per vraag gecontroleerd zijn.
        const again = parseReview(await askWithRetry(ask, buildSpoilerPrompt(kase, reviewOpts), CASE_MAX_TOKENS), concepts);
        if (again.clear > 0) { reject('verklapt een antwoord na verbetering'); continue; }
      }
      if (!best || kase.steps.length > best.steps.length) best = kase;
      if (kase.steps.length === target || (round > 0 && kase.steps.length + kase.leftOut.length >= target)) break;
    } catch (err) {
      console.warn(`[quiz-case] ronde ${round + 1} mislukt:`, err?.message || err);
      failed(err);
    }
  }
  progress('done', best?.steps.length || 0);
  return best ? result(best, 'ok') : result(null, 'shortfall');
}
