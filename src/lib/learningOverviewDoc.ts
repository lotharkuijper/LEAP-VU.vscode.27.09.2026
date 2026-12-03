// Leeroverzicht (2026-12-03): van het antwoord van POST /api/journal/overview
// (server/journal/learningOverview.js) en de aanpassingen van de student naar
// één documentmodel, en daarvan naar HTML (afdrukken als PDF) of Word (.docx).
// Alle tekst wordt ge-escaped; er wordt niets opgeslagen.

import { escapeHtml } from './learningDossier';

export const OVERVIEW_ACTIVITIES = ['chat', 'explain', 'quiz', 'project', 'other'] as const;
export type OverviewActivity = (typeof OVERVIEW_ACTIVITIES)[number];

export interface OverviewItem { text: string; refs: number[] }
export interface OverviewTopic {
  name: string | null;
  entries: number[];
  wentWell: OverviewItem[];
  difficulties: OverviewItem[];
  nextSteps: OverviewItem[];
}
export interface OverviewIndexRow { counts: Record<OverviewActivity, number>; first: string | null; last: string | null }
export interface OverviewResponse {
  course: { id: string; name: string };
  period: { from: string | null; to: string | null };
  activities: OverviewActivity[];
  questions: string[];
  entries: { n: number; date: string; activity: OverviewActivity; title: string }[];
  topics: OverviewTopic[];
  patterns: OverviewItem[];
  index: OverviewIndexRow[];
}

/** Wat de student op het scherm heeft aangepast. */
export interface OverviewEdits {
  topics: (OverviewTopic & { included: boolean })[];
  patterns: OverviewItem[];
  answers: string[];
  reflection: string;
}

export interface OverviewLabels {
  title: string;
  madeBy: string;          // "Samengesteld door {name} met hulp van LEAP, uit het eigen leerdagboek."
  aiNote: string;          // uitleg: AI-samenvatting, geen beoordeling
  course: string;          // "Cursus"
  period: string;          // "Periode"
  periodAll: string;       // "de hele cursus"
  madeOn: string;          // "Gemaakt op"
  index: string;
  topic: string;
  dates: string;
  activity: Record<OverviewActivity, string>;
  otherTopic: string;      // onderwerp zonder naam
  wentWell: string;
  difficulties: string;
  nextSteps: string;
  patterns: string;
  reflection: string;
  ownReflection: string;
  questionsIntro: string;
}

export interface OverviewDocModel {
  title: string;
  byline: string;
  meta: [string, string][];
  aiNote: string;
  indexTitle: string;
  indexHeader: string[];
  indexRows: string[][];
  topics: { heading: string; blocks: { label: string; items: string[] }[] }[];
  patterns: { heading: string; items: string[] } | null;
  reflection: { heading: string; intro: string | null; qa: { q: string; a: string }[]; own: { heading: string; text: string } | null } | null;
}

const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

/** Kopie van het antwoord als beginstand voor het bewerken. */
export function initialEdits(data: OverviewResponse): OverviewEdits {
  const copy = (items: OverviewItem[]) => items.map(i => ({ text: i.text, refs: [...i.refs] }));
  return {
    topics: data.topics.map(t => ({ ...t, entries: [...t.entries], wentWell: copy(t.wentWell), difficulties: copy(t.difficulties), nextSteps: copy(t.nextSteps), included: true })),
    patterns: copy(data.patterns),
    answers: data.questions.map(() => ''),
    reflection: '',
  };
}

export function buildOverviewDocModel(
  data: OverviewResponse,
  edits: OverviewEdits,
  labels: OverviewLabels,
  { studentName, locale, madeOn, questions = data.questions }: { studentName: string; locale: string; madeOn: Date; questions?: string[] },
): OverviewDocModel {
  const fmt = (iso: string | null, withYear = false) => {
    if (!iso) return '';
    try {
      return new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, withYear ? { day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short' });
    } catch { return iso; }
  };
  const dateOf = (n: number) => data.entries.find(e => e.n === n)?.date ?? null;
  const withDates = (item: OverviewItem) => {
    const dates = [...new Set(item.refs.map(dateOf).filter((d): d is string => !!d))].sort().map(d => fmt(d));
    const text = item.text.trim();
    return dates.length ? `${text} (${dates.join(', ')})` : text;
  };
  const clean = (items: OverviewItem[]) => items.filter(i => i.text.trim()).map(withDates);

  const kept = edits.topics.map((t, i) => ({ t, row: data.index[i] })).filter(x => x.t.included);
  const cols = OVERVIEW_ACTIVITIES.filter(a => data.activities.includes(a) && kept.some(x => (x.row?.counts[a] ?? 0) > 0));
  const nameOf = (t: OverviewTopic) => (t.name && t.name.trim()) || labels.otherTopic;
  const span = (row?: OverviewIndexRow) => {
    if (!row?.first) return '';
    return row.first === row.last ? fmt(row.first) : `${fmt(row.first)} – ${fmt(row.last)}`;
  };

  const periodText = data.period.from || data.period.to
    ? `${data.period.from ? fmt(data.period.from, true) : '…'} – ${data.period.to ? fmt(data.period.to, true) : '…'}`
    : labels.periodAll;

  const qa = questions.map((q, i) => ({ q, a: (edits.answers[i] || '').trim() })).filter(x => x.a);
  const own = edits.reflection.trim();
  const patterns = clean(edits.patterns);

  return {
    title: labels.title,
    byline: fill(labels.madeBy, { name: studentName }),
    meta: [
      [labels.course, data.course.name],
      [labels.period, periodText],
      [labels.madeOn, madeOn.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })],
    ],
    aiNote: labels.aiNote,
    indexTitle: labels.index,
    indexHeader: [labels.topic, ...cols.map(a => labels.activity[a]), labels.dates],
    indexRows: kept.map(({ t, row }) => [nameOf(t), ...cols.map(a => String(row?.counts[a] || '–')), span(row)]),
    topics: kept.map(({ t }) => ({
      heading: nameOf(t),
      blocks: [
        { label: labels.wentWell, items: clean(t.wentWell) },
        { label: labels.difficulties, items: clean(t.difficulties) },
        { label: labels.nextSteps, items: clean(t.nextSteps) },
      ].filter(b => b.items.length > 0),
    })),
    patterns: patterns.length ? { heading: labels.patterns, items: patterns } : null,
    reflection: qa.length || own
      ? { heading: labels.reflection, intro: qa.length ? labels.questionsIntro : null, qa, own: own ? { heading: labels.ownReflection, text: own } : null }
      : null,
  };
}

export function overviewDocToHtml(m: OverviewDocModel, lang = 'nl'): string {
  const e = escapeHtml;
  const list = (items: string[]) => `<ul>${items.map(i => `<li>${e(i)}</li>`).join('')}</ul>`;
  const table = m.indexRows.length
    ? `<table><thead><tr>${m.indexHeader.map(h => `<th>${e(h)}</th>`).join('')}</tr></thead><tbody>${m.indexRows.map(r => `<tr>${r.map((c, i) => `<td${i > 0 ? ' class="c"' : ''}>${e(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : '';
  const topics = m.topics.map(t => `<section><h3>${e(t.heading)}</h3>${t.blocks.map(b => `<h4>${e(b.label)}</h4>${list(b.items)}`).join('')}</section>`).join('');
  const refl = m.reflection
    ? `<h2>${e(m.reflection.heading)}</h2>${m.reflection.intro ? `<p class="muted">${e(m.reflection.intro)}</p>` : ''}${m.reflection.qa.map(x => `<h4>${e(x.q)}</h4><p class="pre">${e(x.a)}</p>`).join('')}${m.reflection.own ? `<h4>${e(m.reflection.own.heading)}</h4><p class="pre">${e(m.reflection.own.text)}</p>` : ''}`
    : '';
  return `<!doctype html><html lang="${e(lang)}"><head><meta charset="utf-8"><title>${e(m.title)}</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:black;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.5}
h1{margin-bottom:.2rem}h2{margin-top:2rem;border-bottom:1px solid lightgray;padding-bottom:.3rem}h3{margin:1.4rem 0 .2rem}h4{margin:.6rem 0 .1rem;font-size:.95em}
.muted{color:dimgray;font-size:.9em}.pre{white-space:pre-wrap}section{break-inside:avoid}
table{border-collapse:collapse;width:100%;font-size:.9em}th,td{border:1px solid lightgray;padding:.25rem .4rem;text-align:left;vertical-align:top}td.c{text-align:center}
.note{border-left:3px solid lightgray;padding:.3rem .7rem;color:dimgray;font-size:.9em}
@media print{body{margin:0}}
</style></head><body>
<h1>${e(m.title)}</h1>
<p>${e(m.byline)}</p>
<p class="muted">${m.meta.map(([k, v]) => `${e(k)}: ${e(v)}`).join(' · ')}</p>
<p class="note">${e(m.aiNote)}</p>
${table ? `<h2>${e(m.indexTitle)}</h2>${table}` : ''}
${topics}
${m.patterns ? `<h2>${e(m.patterns.heading)}</h2>${list(m.patterns.items)}` : ''}
${refl}
</body></html>`;
}

/** Word-document (.docx). De bibliotheek wordt pas geladen als iemand op "Word" klikt. */
export async function overviewDocToDocx(m: OverviewDocModel): Promise<Blob> {
  const { Document, Packer, Paragraph, HeadingLevel, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType } = await import('docx');
  const p = (text: string, opts: { italics?: boolean; color?: string } = {}) => new Paragraph({ children: [new TextRun({ text, ...opts })] });
  const bullets = (items: string[]) => items.map(text => new Paragraph({ text, bullet: { level: 0 } }));
  const multiline = (text: string) => text.split(/\r?\n/).map(line => p(line));
  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [
    new Paragraph({ text: m.title, heading: HeadingLevel.TITLE }),
    p(m.byline),
    p(m.meta.map(([k, v]) => `${k}: ${v}`).join(' · '), { color: '555555' }),
    p(m.aiNote, { italics: true, color: '555555' }),
  ];
  if (m.indexRows.length) {
    children.push(new Paragraph({ text: m.indexTitle, heading: HeadingLevel.HEADING_1 }));
    const cell = (text: string, center: boolean, bold = false) => new TableCell({
      children: [new Paragraph({ alignment: center ? AlignmentType.CENTER : AlignmentType.LEFT, children: [new TextRun({ text, bold })] })],
    });
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ tableHeader: true, children: m.indexHeader.map((h, i) => cell(h, i > 0, true)) }),
        ...m.indexRows.map(r => new TableRow({ children: r.map((c, i) => cell(c, i > 0 && i < r.length - 1)) })),
      ],
    }));
  }
  for (const t of m.topics) {
    children.push(new Paragraph({ text: t.heading, heading: HeadingLevel.HEADING_2 }));
    for (const b of t.blocks) {
      children.push(new Paragraph({ text: b.label, heading: HeadingLevel.HEADING_3 }), ...bullets(b.items));
    }
  }
  if (m.patterns) children.push(new Paragraph({ text: m.patterns.heading, heading: HeadingLevel.HEADING_1 }), ...bullets(m.patterns.items));
  if (m.reflection) {
    children.push(new Paragraph({ text: m.reflection.heading, heading: HeadingLevel.HEADING_1 }));
    if (m.reflection.intro) children.push(p(m.reflection.intro, { italics: true, color: '555555' }));
    for (const x of m.reflection.qa) children.push(new Paragraph({ text: x.q, heading: HeadingLevel.HEADING_3 }), ...multiline(x.a));
    if (m.reflection.own) children.push(new Paragraph({ text: m.reflection.own.heading, heading: HeadingLevel.HEADING_3 }), ...multiline(m.reflection.own.text));
  }
  return Packer.toBlob(new Document({ creator: 'LEAP', title: m.title, sections: [{ children }] }));
}

/** Bestandsnaam zonder rare tekens: leeroverzicht-<cursus>-<datum>. */
export function overviewFileName(base: string, courseName: string, date: Date, ext: string): string {
  const slug = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40);
  return `${[slug(base), slug(courseName), date.toISOString().slice(0, 10)].filter(Boolean).join('-')}.${ext}`;
}

// ── Bewerken door de student (pure functies; null als tekst = punt weghalen) ──

export type OverviewBlock = 'wentWell' | 'difficulties' | 'nextSteps';
export const OVERVIEW_BLOCKS: OverviewBlock[] = ['wentWell', 'difficulties', 'nextSteps'];

const editList = (items: OverviewItem[], j: number, text: string | null) =>
  text === null ? items.filter((_, k) => k !== j) : items.map((it, k) => (k === j ? { ...it, text } : it));

export function editTopic(e: OverviewEdits, i: number, patch: Partial<OverviewEdits['topics'][number]>): OverviewEdits {
  return { ...e, topics: e.topics.map((t, k) => (k === i ? { ...t, ...patch } : t)) };
}

export function editTopicItem(e: OverviewEdits, i: number, block: OverviewBlock, j: number, text: string | null): OverviewEdits {
  return { ...e, topics: e.topics.map((t, k) => (k === i ? { ...t, [block]: editList(t[block], j, text) } : t)) };
}

export function editPattern(e: OverviewEdits, j: number, text: string | null): OverviewEdits {
  return { ...e, patterns: editList(e.patterns, j, text) };
}

export function editAnswer(e: OverviewEdits, i: number, text: string): OverviewEdits {
  return { ...e, answers: e.answers.map((a, k) => (k === i ? text : a)) };
}

/** Laat de browser een bestand opslaan. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
