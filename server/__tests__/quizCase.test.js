// Een casus met vervolgvragen (2026-12-17): één verhaal, vragen in de volgorde van
// de leerlijn, en zo min mogelijk verklappen wat er nog komt.
import { describe, it, expect, vi } from 'vitest';

const state = vi.hoisted(() => ({ tables: {} }));
vi.mock('../lib/supabase.js', async (orig) => ({
  ...(await orig()),
  supabaseAdmin: {
    from: (table) => {
      const filters = [];
      const rows = () => (state.tables[table] || []).filter((r) => filters.every(([k, v]) => !(k in r) || r[k] === v));
      const q = {
        select: () => q,
        eq: (k, v) => { filters.push([k, v]); return q; },
        maybeSingle: async () => ({ data: rows()[0] || null }),
        then: (r) => r({ data: rows() }),
      };
      return q;
    },
  },
}));
vi.mock('../lib/auth.js', async (orig) => ({
  ...(await orig()),
  requireAuthUser: async () => ({ user: { id: 'u1' }, profile: { id: 'u1' } }),
  userHasCourseAccess: async () => true,
}));
vi.mock('../lib/courseFeatureGate.js', async (orig) => ({ ...(await orig()), rejectIfFeatureOff: async () => false }));

import { exportableQuizSession } from '../account/myData.js';
import { MAX_CASE_CONCEPTS, caseStepCount } from '../quiz/caseSize.js';
import { buildCasePrompt, buildSpoilerPrompt, caseQuestions, checkCase, composeCase, keepApproved, parseCase } from '../quiz/quizCase.js';
import { passagesPerConcept } from '../quiz/conceptPassages.js';
import { buildEvaluationPrompt } from '../quiz/quizEvaluate.js';
import { caseText, openStep, publicQuestion, secondPersonRule } from '../quiz/quizQuestions.js';
import { registerQuizSessionRoutes } from '../quiz/quizSessionRoutes.js';
import { questionForHistory } from '../quiz/quizSession.js';
import { blindQuestionText } from '../quiz/quizVerify.js';
import { routeSource } from './helpers/serverSource.js';

const CONCEPTS = [{ id: 'a', name: 'Alfa' }, { id: 'b', name: 'Beta' }, { id: 'c', name: 'Gamma' }];
const RAG = 'Cursusmateriaal over Alfa, Beta en Gamma, lang genoeg om vragen op te baseren.';
const step = (topic, extra = {}) => ({
  topic, newInfo: `Info ${topic}.`, question: `Wat betekent dit voor situatie ${topic}?`, modelAnswer: `SLEUTEL ${topic}`, rubric: `- punt ${topic}`, ...extra,
});
const draft = (over = {}) => ({ context: 'Het verhaal van een team dat een keuze moet maken.', steps: CONCEPTS.map(c => step(c.name)), leftOut: [], ...over });
const CLEAN = { problems: [], repairedCase: null };
const isReview = (p) => p.includes('"repairedCase"');
const isSolve = (p) => p.includes('bewust NIET te zien');

/** Nep-taalmodel: `review` geeft per ronde het oordeel over de hele casus, `compare` per vraag. */
function model({ drafts = [draft()], reviews = [CLEAN], compare = () => ({ verdict: 'consistent', fitsCourse: true, discrepancy: '', repairedQuestion: null }) } = {}) {
  let w = 0;
  let r = 0;
  const prompts = [];
  const write = vi.fn(async () => JSON.stringify(drafts[Math.min(w++, drafts.length - 1)]));
  const ask = vi.fn(async (p) => {
    prompts.push(p);
    if (isReview(p)) return JSON.stringify(reviews[Math.min(r++, reviews.length - 1)]);
    if (isSolve(p)) return JSON.stringify({ answerable: true, answerIndex: null, answer: 'x', reasoning: 'y', problems: '' });
    return JSON.stringify(compare(p));
  });
  return { write, ask, prompts };
}
const compose = (m, over = {}) => composeCase({ concepts: CONCEPTS, difficulty: 'medium', ragContext: RAG, lang: 'nl', ...m, ...over });

const SESSION = '11111111-1111-4111-8111-111111111111';
/** Roept de echte antwoordroute aan voor een lopende quiz. */
async function callAnswer(questions, body, answers = []) {
  state.tables = { quiz_sessions: [{ id: SESSION, user_id: 'u1', course_id: 'k', status: 'active', questions }], quiz_session_answers: answers };
  const handlers = {};
  registerQuizSessionRoutes({ post: (p, h) => { handlers[p] = h; } });
  const out = { status: 200, body: null };
  const res = { status: (s) => { out.status = s; return res; }, json: (b) => { out.body = b; return res; } };
  await handlers['/api/quiz/sessions/:id/answer']({ params: { id: SESSION }, body }, res);
  return out;
}

describe('omvang', () => {
  it('één vraag per begrip, bij één begrip drie invalshoeken, hooguit vijf begrippen', () => {
    expect([1, 2, 5].map(caseStepCount)).toEqual([3, 2, 5]);
    expect(MAX_CASE_CONCEPTS).toBe(5);
    expect(buildCasePrompt({ topics: ['Alfa'], difficulty: 'easy', ragContext: RAG })).toContain('3 vervolgvragen over "Alfa"');
    expect(buildCasePrompt({ topics: ['Alfa', 'Beta'], difficulty: 'easy', ragContext: RAG })).toContain('1. Alfa\n2. Beta');
  });
  it('in een andere taal geldt de aanspreekregel van die taal; bij twee begrippen kan er geen af', () => {
    const p = (topics, lang) => buildCasePrompt({ topics, difficulty: 'easy', ragContext: RAG, lang });
    expect(p(['Alfa', 'Beta'], 'en')).toContain('in het English');
    expect(p(['Alfa', 'Beta'], 'en')).toContain(secondPersonRule('en'));
    expect(p(['Alfa', 'Beta'], 'nl')).not.toContain('Past een onderwerp');
    expect(p(['Alfa', 'Beta', 'Gamma'], 'nl')).toContain('Past een onderwerp');
  });
  it('de server weigert te veel begrippen en een oud tabblad vóór er iets wordt gemaakt', () => {
    const start = routeSource("app.post('/api/quiz/sessions'");
    for (const guard of ['conceptIds.length > MAX_CASE_CONCEPTS) return res.status(400)', 'numQuestions !== undefined) return res.status(409)']) {
      expect(start.indexOf(guard)).toBeGreaterThan(0);
      expect(start.indexOf(guard)).toBeLessThan(start.indexOf('composeCase('));
    }
  });
  it('keurt een andere volgorde, een onbekend onderwerp en te weinig vragen af', () => {
    const check = (d) => checkCase(parseCase(d, CONCEPTS), CONCEPTS);
    expect(check(draft())).toBeNull();
    expect(check(draft({ steps: [step('Beta'), step('Alfa')] }))).toMatch(/volgorde/);
    expect(check(draft({ steps: [step('Alfa'), step('Anders')] }))).toMatch(/onderwerp/);
    expect(check(draft({ steps: [step('Alfa')] }))).toMatch(/te weinig/);
  });
});

describe('casus samenstellen', () => {
  it('één verhaal met een vraag per begrip; elke vraag weet wat er al bekend was', async () => {
    const r = await compose(model());
    expect(r).toMatchObject({ status: 'ok', leftOut: [], counts: { rag: 3, itembank: 0, llm: 0 } });
    expect(r.questions.map(q => q.conceptId)).toEqual(['a', 'b', 'c']);
    expect(new Set(r.questions.map(q => q.context)).size).toBe(1);
    expect(r.questions[2]).toMatchObject({ step: 2, earlierInfo: 'Info Alfa.\n\nInfo Beta.', newInfo: 'Info Gamma.', source: 'rag' });
  });
  it('de controle ziet de hele casus met alle antwoorden, en een verklapt antwoord wordt hersteld', async () => {
    const fixed = draft({ context: 'Het neutrale verhaal van het team.' });
    const m = model({ reviews: [{ problems: [{ question: 3, severity: 'clear', why: 'staat al in het verhaal' }], repairedCase: fixed }, CLEAN] });
    const r = await compose(m);
    expect(r.questions[0].context).toBe('Het neutrale verhaal van het team.');
    const first = m.prompts.find(isReview);
    for (const c of CONCEPTS) expect(first).toContain(`SLEUTEL ${c.name}`);
    expect(m.prompts.filter(isReview)).toHaveLength(2);
  });
  it('blijft een antwoord verklapt, dan komt er een nieuwe casus', async () => {
    const leak = { problems: [{ question: 2, severity: 'clear', why: 'x' }], repairedCase: null };
    const m = model({ drafts: [draft(), draft({ context: 'Een heel ander verhaal over een team.' })], reviews: [leak, CLEAN] });
    const r = await compose(m);
    expect(m.write).toHaveBeenCalledTimes(2);
    expect(r.questions[0].context).toBe('Een heel ander verhaal over een team.');
  });
  it('verklapt elke poging een antwoord, dan krijgt de student geen casus', async () => {
    const r = await compose(model({ reviews: [{ problems: [{ question: 2, severity: 'clear', why: 'x' }], repairedCase: null }] }));
    expect(r).toMatchObject({ status: 'shortfall', questions: [] });
  });
  it('een afgekeurde vraag valt weg en dat wordt gemeld; haar informatie schuift door', async () => {
    const m = model({ compare: (p) => (p.includes('SLEUTEL Beta') ? { verdict: 'major', fitsCourse: true, discrepancy: 'fout', repairedQuestion: null } : { verdict: 'consistent', fitsCourse: true, discrepancy: '', repairedQuestion: null }) });
    const r = await compose(m);
    expect(r.status).toBe('ok');
    expect(r.leftOut).toEqual(['Beta']);
    expect(r.questions.map(q => q.step)).toEqual([0, 1]);
    expect(r.questions[1].newInfo).toBe('Info Beta.\n\nInfo Gamma.');
  });
  it('herstel per vraag laat het verhaal en de informatie met rust', async () => {
    const seen = new Set();
    const m = model({
      compare: (p) => {
        if (!p.includes('SLEUTEL Beta') || seen.has('b')) return { verdict: 'consistent', fitsCourse: true, discrepancy: '', repairedQuestion: null };
        seen.add('b');
        return { verdict: 'major', fitsCourse: true, discrepancy: 'fout', repairedQuestion: { question: 'Wat is hier beter te zeggen?', modelAnswer: 'SLEUTEL nieuw', rubric: '- nieuw', context: 'KAPOT', newInfo: 'KAPOT' } };
      },
    });
    const r = await compose(m);
    expect(r.questions[1]).toMatchObject({ question: 'Wat is hier beter te zeggen?', newInfo: 'Info Beta.' });
    expect(JSON.stringify(r.questions)).not.toContain('KAPOT');
    // Na een wijziging kijkt de controle opnieuw of er niets wordt verklapt.
    expect(m.prompts.filter(isReview)).toHaveLength(2);
  });
  it('zonder cursusmateriaal geen casus en geen taalmodel', async () => {
    const m = model();
    expect((await compose(m, { ragContext: '' })).status).toBe('no_course_material');
    expect(m.write).not.toHaveBeenCalled();
  });
  it('mislukt de controle, dan komt er geen ongecontroleerde casus', async () => {
    const m = model();
    const r = await compose({ ...m, ask: vi.fn(async () => { throw new Error('503'); }) });
    expect(r).toMatchObject({ status: 'shortfall', questions: [] });
    expect(r.verification.failed).toBeGreaterThan(0);
  });
  it('keepApproved bewaart de volgorde', () => {
    const kase = parseCase(draft(), CONCEPTS);
    const qs = caseQuestions(kase);
    expect(keepApproved(kase, [qs[2], qs[0]]).steps.map(s => s.conceptId)).toEqual(['a', 'c']);
  });
  it('de opdracht aan de controle noemt het modelantwoord dat de student onderweg ziet', () => {
    expect(buildSpoilerPrompt(parseCase(draft(), CONCEPTS), { concepts: CONCEPTS, ragContext: RAG })).toContain('Na het antwoord op vraag n: het modelantwoord');
  });
});

describe('de volgende vraag blijft dicht tot er is geantwoord', () => {
  const questions = caseQuestions(parseCase(draft(), CONCEPTS));
  it('de browser krijgt van een latere vraag alleen dat hij bestaat', () => {
    const [first, second] = questions.map(publicQuestion);
    expect(first).toMatchObject({ step: 0, newInfo: 'Info Alfa.', question: questions[0].question });
    expect(second).toEqual({ index: 1, type: 'casus', question: '', source: 'rag', context: questions[0].context, step: 1, locked: true });
    expect(JSON.stringify(questions.map(publicQuestion))).not.toMatch(/SLEUTEL|Info Beta|Info Gamma|conceptId/);
  });
  it('na een antwoord gaat alleen de eerstvolgende vraag open, zonder sleutel', () => {
    const next = openStep(questions, 0);
    expect(next).toMatchObject({ index: 1, newInfo: 'Info Beta.', question: questions[1].question });
    expect(JSON.stringify(next)).not.toMatch(/SLEUTEL|Gamma|conceptId/);
    expect(openStep(questions, 2)).toBeNull();
    // Losse vragen en casussen van vóór de vervolgvragen kennen dit niet.
    expect(openStep([{ type: 'casus', question: 'x' }, { type: 'casus', question: 'y' }], 0)).toBeNull();
    expect(publicQuestion({ type: 'mcq', question: 'x', options: ['a'], step: 1 }, 1)).not.toHaveProperty('locked');
  });
  it('de server weigert een vraag buiten de beurt, en geeft na een antwoord precies één vraag vrij', async () => {
    const first = await callAnswer(questions, { index: 1 });
    expect(first.status).toBe(409);
    expect(JSON.stringify(first.body)).not.toMatch(/SLEUTEL|Info|situatie/);
    // Vraag 1 is al beantwoord: het bewaarde antwoord telt, en alleen vraag 2 gaat open.
    const again = await callAnswer(questions, { index: 0 }, [{ question_index: 0, answer: { type: 'casus', text: 'x' } }]);
    expect(again.status).toBe(200);
    expect(again.body.reveal.modelAnswer).toBe('SLEUTEL Alfa');
    expect(again.body.next).toMatchObject({ index: 1, question: questions[1].question });
    expect(JSON.stringify(again.body.next)).not.toMatch(/SLEUTEL|Gamma/);
  });
  it('een gegevensexport van een lopende casus verklapt niets', () => {
    const out = exportableQuizSession({ status: 'active', questions });
    expect(JSON.stringify(out)).not.toMatch(/SLEUTEL|Info Beta/);
  });
});

describe('nakijken en bewaren', () => {
  const q = caseQuestions(parseCase(draft(), CONCEPTS))[1];
  it('controle en nakijken zien alles wat de student al wist, en niets van later', () => {
    expect(caseText(q)).toBe(`${q.context}\n\nInfo Alfa.\n\nInfo Beta.`);
    for (const s of [blindQuestionText(q), buildEvaluationPrompt(q, 'antwoord', 'nl')]) {
      expect(s).toContain('Info Alfa.');
      expect(s).toContain('Info Beta.');
      expect(s).not.toContain('Info Gamma.');
    }
  });
  it('in de geschiedenis geen interne velden, wel de plaats en de nieuwe informatie', () => {
    const h = questionForHistory(q);
    expect(h).toMatchObject({ step: 1, newInfo: 'Info Beta.' });
    expect(h).not.toHaveProperty('earlierInfo');
    expect(h).not.toHaveProperty('conceptId');
  });
});

describe('vastgelegde passages per begrip', () => {
  it('telt alleen bestanden uit mappen van deze cursus die de quiz mag gebruiken', async () => {
    const tables = {
      concept_evidence: [['a', 'd1'], ['a', 'd1'], ['a', 'd2'], ['a', 'elders'], ['b', 'info']].map(([concept_id, document_id]) => ({ concept_id, document_id })),
      documents: [
        { id: 'd1', folder_id: 'f1', purpose: null }, { id: 'd2', folder_id: 'f1', purpose: null },
        { id: 'elders', folder_id: 'andere-cursus', purpose: null }, { id: 'info', folder_id: 'f1', purpose: 'course_info' },
      ],
    };
    const db = { from: (t) => { const q = { select: () => q, in: () => q, not: () => q, then: (r) => r({ data: tables[t] }) }; return q; } };
    const out = await passagesPerConcept(db, { courseId: 'k', conceptIds: ['a', 'b'], courseFolderIds: async () => ['f1'] });
    expect(out.get('a')).toEqual({ count: 3, files: new Set(['d1', 'd2']) });
    expect(out.has('b')).toBe(false);
  });
});
