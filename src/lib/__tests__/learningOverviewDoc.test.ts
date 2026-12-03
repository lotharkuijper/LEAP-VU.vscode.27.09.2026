import { describe, it, expect } from 'vitest';
import {
  buildOverviewDocModel,
  editAnswer,
  editPattern,
  editTopic,
  editTopicItem,
  initialEdits,
  overviewDocToHtml,
  overviewFileName,
  type OverviewLabels,
  type OverviewResponse,
} from '../learningOverviewDoc';
import { overviewQuestionsFrom } from '../courseFeatures';

const labels: OverviewLabels = {
  title: 'Leeroverzicht', madeBy: 'Samengesteld door {name}', aiNote: 'AI-noot', course: 'Cursus', period: 'Periode',
  periodAll: 'hele cursus', madeOn: 'Gemaakt op', index: 'Index', topic: 'Onderwerp', dates: 'Data',
  activity: { chat: 'Chat', explain: 'Ik leg uit', quiz: 'Quiz', project: 'Project', other: 'Overig' },
  otherTopic: 'Overig', wentWell: 'Wat ging goed', difficulties: 'Waar je tegenaan liep', nextSteps: 'Volgende stappen',
  patterns: 'Patronen', reflection: 'Eigen reflectie', ownReflection: 'Mijn reflectie', questionsIntro: 'Vragen van de docent',
};

const data: OverviewResponse = {
  course: { id: 'c', name: 'E&B1' },
  period: { from: null, to: null },
  activities: ['chat', 'explain', 'quiz', 'project', 'other'],
  questions: ['Wat vond je lastig?'],
  entries: [
    { n: 1, date: '2026-11-02', activity: 'explain', title: 'a' },
    { n: 2, date: '2026-11-09', activity: 'quiz', title: 'b' },
    { n: 3, date: '2026-11-10', activity: 'chat', title: 'c' },
  ],
  topics: [
    { name: 'Elasticiteit', entries: [1, 2], wentWell: [{ text: 'Helder uitgelegd', refs: [1] }], difficulties: [{ text: '<b>Helling</b>', refs: [1, 2] }], nextSteps: [] },
    { name: null, entries: [3], wentWell: [], difficulties: [], nextSteps: [] },
  ],
  patterns: [{ text: 'Meer zelf uitleggen', refs: [1, 3] }],
  index: [
    { counts: { chat: 0, explain: 1, quiz: 1, project: 0, other: 0 }, first: '2026-11-02', last: '2026-11-09' },
    { counts: { chat: 1, explain: 0, quiz: 0, project: 0, other: 0 }, first: '2026-11-10', last: '2026-11-10' },
  ],
};

const opts = { studentName: 'Sam', locale: 'nl-NL', madeOn: new Date('2026-12-03T12:00:00Z') };

describe('buildOverviewDocModel', () => {
  it('index alleen met kolommen die voorkomen, en "overig" voor een onderwerp zonder naam', () => {
    const m = buildOverviewDocModel(data, initialEdits(data), labels, opts);
    expect(m.indexHeader).toEqual(['Onderwerp', 'Chat', 'Ik leg uit', 'Quiz', 'Data']);
    expect(m.indexRows[0][0]).toBe('Elasticiteit');
    expect(m.indexRows[1][0]).toBe('Overig');
    expect(m.byline).toBe('Samengesteld door Sam');
  });

  it('zet de datums van de aantekeningen achter elk punt', () => {
    const m = buildOverviewDocModel(data, initialEdits(data), labels, opts);
    expect(m.topics[0].blocks[0]).toEqual({ label: 'Wat ging goed', items: ['Helder uitgelegd (2 nov)'] });
    expect(m.topics[0].blocks.map(b => b.label)).toEqual(['Wat ging goed', 'Waar je tegenaan liep']);
  });

  it('volgt de aanpassingen van de student: weggelaten onderwerp, lege punten, optionele reflectie', () => {
    const e = initialEdits(data);
    e.topics[1].included = false;
    e.topics[0].wentWell[0].text = '  ';
    e.patterns = [];
    const m = buildOverviewDocModel(data, e, labels, opts);
    expect(m.indexRows).toHaveLength(1);
    expect(m.indexHeader).not.toContain('Chat');
    expect(m.topics[0].blocks.map(b => b.label)).toEqual(['Waar je tegenaan liep']);
    expect(m.patterns).toBeNull();
    expect(m.reflection).toBeNull();
    e.answers[0] = 'Elasticiteit';
    expect(buildOverviewDocModel(data, e, labels, opts).reflection?.qa).toEqual([{ q: 'Wat vond je lastig?', a: 'Elasticiteit' }]);
  });

  it('HTML escapet alle tekst', () => {
    const html = overviewDocToHtml(buildOverviewDocModel(data, initialEdits(data), labels, opts));
    expect(html).toContain('&lt;b&gt;Helling&lt;/b&gt;');
    expect(html).not.toContain('<b>Helling');
  });
});

describe('overviewFileName', () => {
  it('maakt een veilige bestandsnaam', () => {
    expect(overviewFileName('Leeroverzicht', 'E&B1 – Économie', new Date('2026-12-03T10:00:00Z'), 'docx')).toBe('leeroverzicht-e-b1-economie-2026-12-03.docx');
  });
});

describe('bewerken door de student', () => {
  it('past tekst aan of haalt een punt weg, zonder het origineel te veranderen', () => {
    const e0 = initialEdits(data);
    const e1 = editTopicItem(e0, 0, 'wentWell', 0, 'Eigen woorden');
    expect(e1.topics[0].wentWell).toEqual([{ text: 'Eigen woorden', refs: [1] }]);
    expect(e0.topics[0].wentWell[0].text).toBe('Helder uitgelegd');
    expect(editTopicItem(e1, 0, 'difficulties', 0, null).topics[0].difficulties).toEqual([]);
    expect(editPattern(e0, 0, null).patterns).toEqual([]);
    expect(editTopic(e0, 1, { included: false }).topics[1].included).toBe(false);
    expect(editAnswer(e0, 0, 'Antwoord').answers).toEqual(['Antwoord']);
  });
});

describe('overviewQuestionsFrom (browser)', () => {
  it('hoogstens 3 vragen, ingekort tot 300 tekens, rommel genegeerd', () => {
    expect(overviewQuestionsFrom({ overviewQuestions: ['a', ' ', 'b', 'c', 'd'] })).toEqual(['a', 'b', 'c']);
    expect(overviewQuestionsFrom({ overviewQuestions: ['x'.repeat(400)] })[0]).toHaveLength(300);
    expect(overviewQuestionsFrom(null)).toEqual([]);
    expect(overviewQuestionsFrom({ overviewQuestions: 'a' })).toEqual([]);
  });
});
