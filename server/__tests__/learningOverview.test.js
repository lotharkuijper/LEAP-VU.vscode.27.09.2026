// Leeroverzicht (server/journal/learningOverview.js): gegrond in de eigen
// aantekeningen, beschrijvend (geen scores of niveaus) en de index komt uit de
// aantekeningen zelf, niet uit het taalmodel.
import { describe, it, expect } from 'vitest';
import {
  buildOverviewIndex,
  buildOverviewPrompt,
  compactEntry,
  parseBullet,
  parseOverviewOutput,
  parseOverviewRequest,
  selectOverviewEntries,
} from '../journal/learningOverview.js';
import { overviewQuestionsFrom, parseOverviewQuestions } from '../courses/overviewQuestions.js';
import { mergeCourseFeatures, normalizeCourseFeatures, parseCourseFeaturesPatch } from '../courses/courseFeatures.js';

const COURSE = '11111111-1111-4111-8111-111111111111';
const entry = (day, type, title, extra = {}) => ({ created_at: `${day}T10:00:00Z`, activity_type: type, title, content: `${title} tekst`, ...extra });

describe('parseOverviewRequest', () => {
  it('neemt standaard alle activiteiten en geen periode', () => {
    const r = parseOverviewRequest({ courseId: COURSE });
    expect(r).toEqual({ ok: true, value: { courseId: COURSE, from: null, to: null, activities: ['chat', 'explain', 'quiz', 'project', 'other'] } });
  });
  it('weigert een ongeldige cursus, periode of activiteit', () => {
    expect(parseOverviewRequest({}).code).toBe('courseRequired');
    expect(parseOverviewRequest({ courseId: 'x' }).code).toBe('courseRequired');
    expect(parseOverviewRequest({ courseId: COURSE, from: '2026-13-45x' }).code).toBe('badPeriod');
    expect(parseOverviewRequest({ courseId: COURSE, from: '2026-12-01', to: '2026-11-01' }).code).toBe('badPeriod');
    expect(parseOverviewRequest({ courseId: COURSE, activities: ['hack'] }).code).toBe('badActivities');
    expect(parseOverviewRequest({ courseId: COURSE, activities: [] }).code).toBe('badActivities');
  });
});

describe('selectOverviewEntries', () => {
  const all = [
    entry('2026-11-20', 'quiz_reflection', 'Q'),
    entry('2026-10-01', 'chat_reflection', 'C'),
    entry('2026-11-05', 'explanation_reflection', 'E'),
    entry('2026-11-06', 'reflection', 'Eigen notitie'),
  ];
  it('filtert op periode (inclusief) en activiteit, oudste eerst', () => {
    const r = selectOverviewEntries(all, { from: '2026-11-05', to: '2026-11-20', activities: ['quiz', 'explain'] });
    expect(r.map(e => e.title)).toEqual(['E', 'Q']);
  });
  it('eigen notities vallen onder "overig"', () => {
    expect(selectOverviewEntries(all, { activities: ['other'] }).map(e => e.title)).toEqual(['Eigen notitie']);
  });
});

describe('prompt', () => {
  it('bevat de blokken van een aantekening, maar nooit het leerniveau', () => {
    const t = compactEntry(entry('2026-11-05', 'explanation_reflection', 'Uitleg: vraag', {
      learning_level: 4,
      sections: { summary: 'Je legde vraag uit.', went_well: ['helder'], to_improve: ['voorbeeld'], next_steps: ['oefen'] },
    }), 3);
    expect(t).toContain('[3] 2026-11-05 | explain | Uitleg: vraag');
    expect(t).toContain('Went well: helder');
    expect(t).not.toMatch(/level/i);
  });
  it('vraagt om verwijzingen en verbiedt oordelen en scores', () => {
    const p = buildOverviewPrompt({ entries: [entry('2026-11-05', 'chat_reflection', 'A')], conceptNames: ['Elasticiteit'] });
    expect(p).toContain('Elasticiteit');
    expect(p).toMatch(/ONLY what is in the entries/);
    expect(p).toMatch(/NO scores, percentages, grades/);
    expect(p).toMatch(/A bullet without entry numbers will be removed/);
  });
});

describe('parseOverviewOutput', () => {
  const out = `### TOPIC: Elasticiteit
ENTRIES: 1, 3
WENT_WELL:
- Je kon het begrip in eigen woorden uitleggen [1]
- Verzonnen punt zonder bron
- Verwijst naar een andere aantekening [2]
DIFFICULTIES:
- Het onderscheid met helling [3] bleef lastig [1, 3].
NEXT_STEPS:
- Oefen met een grafiek (3)
### TOPIC: Vraag en aanbod
ENTRIES: 2, 3
WENT_WELL:
- Goed bezig [2]
### PATTERNS
- Je ging steeds vaker zelf uitleggen [1, 2]
- Bestaat niet [9]`;

  it('houdt alleen punten met een geldige verwijzing binnen het eigen onderwerp', () => {
    const { topics } = parseOverviewOutput(out, 4);
    const [a] = topics;
    expect(a.name).toBe('Elasticiteit');
    expect(a.wentWell).toEqual([{ text: 'Je kon het begrip in eigen woorden uitleggen', refs: [1] }]);
    expect(a.difficulties).toEqual([{ text: 'Het onderscheid met helling bleef lastig', refs: [1, 3] }]);
    expect(a.nextSteps).toEqual([{ text: 'Oefen met een grafiek', refs: [3] }]);
  });

  it('elke aantekening hoort bij één onderwerp; wat overblijft gaat naar "overig"', () => {
    const { topics } = parseOverviewOutput(out, 4);
    expect(topics.map(t => [t.name, t.entries])).toEqual([['Elasticiteit', [1, 3]], ['Vraag en aanbod', [2]], [null, [4]]]);
  });

  it('patronen alleen met bestaande aantekeningen', () => {
    expect(parseOverviewOutput(out, 4).patterns).toEqual([{ text: 'Je ging steeds vaker zelf uitleggen', refs: [1, 2] }]);
  });

  it('onleesbare uitvoer verliest geen aantekeningen', () => {
    const { topics, patterns } = parseOverviewOutput('Sorry, dat lukt niet.', 2);
    expect(topics).toEqual([{ name: null, entries: [1, 2], wentWell: [], difficulties: [], nextSteps: [] }]);
    expect(patterns).toEqual([]);
  });

  it('parseBullet: zonder verwijzing aan het eind geen punt', () => {
    expect(parseBullet('Iets [1] in het midden', null, 3)).toBeNull();
  });
});

describe('buildOverviewIndex', () => {
  it('telt per activiteit en geeft eerste en laatste datum uit de aantekeningen', () => {
    const entries = [entry('2026-11-01', 'quiz_reflection', 'Q'), entry('2026-11-03', 'explanation_reflection', 'E'), entry('2026-11-09', 'quiz_reflection', 'Q2')];
    const [row] = buildOverviewIndex([{ entries: [1, 2, 3] }], entries);
    expect(row).toEqual({ counts: { chat: 0, explain: 1, quiz: 2, project: 0, other: 0 }, first: '2026-11-01', last: '2026-11-09' });
  });
});

describe('gespreksvragen van de docent in courses.features', () => {
  it('valideert: hoogstens 3 vragen van hoogstens 300 tekens, lege vallen weg', () => {
    expect(parseOverviewQuestions(['a', ' ', 'b'])).toEqual({ ok: true, value: ['a', 'b'] });
    expect(parseOverviewQuestions(['a', 'b', 'c', 'd']).ok).toBe(false);
    expect(parseOverviewQuestions(['x'.repeat(301)]).ok).toBe(false);
    expect(parseOverviewQuestions('a').ok).toBe(false);
    expect(parseCourseFeaturesPatch({ overviewQuestions: [1] }).body.code).toBe('badOverviewQuestions');
  });

  it('blijven bewaard als een schakelaar verandert, en kunnen leeg gemaakt worden', () => {
    const stored = mergeCourseFeatures({ quiz: false }, { learningOverview: true, overviewQuestions: ['Wat vond je lastig?'] });
    expect(stored).toEqual({ quiz: false, learningOverview: true, overviewQuestions: ['Wat vond je lastig?'] });
    const after = mergeCourseFeatures(stored, { chat: false });
    expect(overviewQuestionsFrom(after)).toEqual(['Wat vond je lastig?']);
    expect(mergeCourseFeatures(after, { overviewQuestions: [] })).not.toHaveProperty('overviewQuestions');
  });

  it('het leeroverzicht staat standaard uit', () => {
    expect(normalizeCourseFeatures(null).learningOverview).toBe(false);
    expect(normalizeCourseFeatures({ learningOverview: true }).learningOverview).toBe(true);
  });

  it('een PATCH met alleen vragen is geldig', () => {
    expect(parseCourseFeaturesPatch({ overviewQuestions: ['a'] })).toEqual({ ok: true, value: { overviewQuestions: ['a'] } });
    expect(parseCourseFeaturesPatch({ features: { learningOverview: true }, overviewQuestions: [] }))
      .toEqual({ ok: true, value: { learningOverview: true, overviewQuestions: [] } });
  });
});
