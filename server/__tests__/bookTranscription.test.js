// Boeken per hoofdstuk inlezen en pdf's overtypen (2026-12-21):
// server/documents/bookImport.js, bookRoutes.js, server/ingestion/pageTranscription.js
// en processTranscribedPdf. Het taalmodel is hier nep; de pdf's maakt de test zelf.
import { describe, it, expect, vi } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  chaptersFromOutline, chaptersInBlocks, chosenChapters, createPendingBooks, extractPages, isOffByDefault, proposeChapters,
} from '../documents/bookImport.js';
import {
  assembleMarkdown, mathAgrees, mathAtoms, textCoverage, transcribePage, transcribePdf, MAX_ROUNDS, MAX_TRANSCRIBE_PAGES,
} from '../ingestion/pageTranscription.js';
import { processTranscribedPdf } from '../ingestion/ragProcessing.js';
import { registerCourseFilesRoutes } from '../documents/courseFiles.js';
import { storageMime } from '../documents/documentStorage.js';

const loadPdfjs = () => import('pdfjs-dist/legacy/build/pdf.mjs');

async function makePdf(pages, text = (n) => `Pagina ${n}`) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= pages; n++) doc.addPage([300, 400]).drawText(text(n), { x: 40, y: 300, size: 14, font });
  return Buffer.from(await doc.save());
}

describe('hoofdstukken vinden', () => {
  // De bladwijzers van een open calculusboek (OpenStax), zoals pdf.js ze geeft.
  const outline = [
    { title: 'Contents', page: 7 }, { title: 'Preface', page: 9 },
    { title: 'Chapter 1 Functions and Graphs', page: 15 }, { title: 'Chapter 2 Limits', page: 113 },
    { title: 'Appendix A Table of Integrals', page: 673 }, { title: 'Answer Key', page: 685 }, { title: 'Index', page: 767 },
  ];
  it('elk hoofdstuk loopt tot het volgende; voorwerk, antwoorden en register staan uit', () => {
    const ch = chaptersFromOutline(outline, 769);
    expect(ch.map((c) => [c.title, c.start, c.end, c.on])).toEqual([
      ['Contents', 7, 8, false], ['Preface', 9, 14, false],
      ['Chapter 1 Functions and Graphs', 15, 112, true], ['Chapter 2 Limits', 113, 672, true],
      ['Appendix A Table of Integrals', 673, 684, true], ['Answer Key', 685, 766, false], ['Index', 767, 769, false],
    ]);
  });
  it('antwoorden en uitwerkingen herkent het ook in het Nederlands', () => {
    for (const t of ['Antwoorden', 'Uitwerkingen bij hoofdstuk 3', 'Inhoudsopgave', 'Register']) expect(isOffByDefault(t)).toBe(true);
    for (const t of ['Hoofdstuk 3 Afgeleiden', 'Indexcijfers', 'Answering research questions']) expect(isOffByDefault(t)).toBe(false);
  });
  it('kapotte of dubbele bladwijzers vallen weg; zonder bladwijzers: blokken', () => {
    expect(chaptersFromOutline([{ title: 'A', page: 3 }, { title: 'B', page: 3 }, { title: '', page: 5 }, { title: 'C', page: 99 }], 10))
      .toEqual([{ title: 'A', start: 3, end: 10, on: true }]);
    expect(chaptersInBlocks(65, 30).map((c) => [c.start, c.end])).toEqual([[1, 30], [31, 60], [61, 65]]);
  });
  it('een pdf zonder bladwijzers krijgt blokken', async () => {
    const p = await proposeChapters(await makePdf(3), { loadPdfjs });
    expect(p).toMatchObject({ pages: 3, source: 'blocks', chapters: [{ start: 1, end: 3 }] });
  });
});

describe('de keuze van de docent', () => {
  const proposal = [{ title: 'Ch 1', start: 1, end: 9, on: true }, { title: 'Answer Key', start: 10, end: 12, on: false }];
  it('alleen aan/uit en de titel tellen; de pagina\'s komen uit het voorstel', () => {
    expect(chosenChapters(proposal, [{ on: true, title: ' Hoofdstuk 1 ', start: 500 }, { on: false }]))
      .toEqual([{ title: 'Hoofdstuk 1', start: 1, end: 9, on: true }]);
  });
  it('een keuze die niet past of leeg is, wordt geweigerd', () => {
    expect(() => chosenChapters(proposal, [{ on: true }])).toThrow(/past niet/);
    expect(() => chosenChapters(proposal, [{ on: false }, { on: false }])).toThrow(/minstens/);
  });
  it('een boek dat wacht, is alleen van die docent in die cursus, en verloopt', () => {
    let now = 0;
    const store = createPendingBooks({ now: () => now });
    store.put({ userId: 'u', courseId: 'C', buffer: Buffer.from('x') }, 't1');
    expect(store.peek('t1', { userId: 'v', courseId: 'C' })).toBeNull();
    expect(store.peek('t1', { userId: 'u', courseId: 'D' })).toBeNull();
    expect(store.peek('t1', { userId: 'u', courseId: 'C' })).not.toBeNull();
    store.put({ userId: 'u', courseId: 'C', buffer: Buffer.from('y') }, 't2');
    expect(store.peek('t1', { userId: 'u', courseId: 'C' })).toBeNull(); // één boek per docent
    now = 31 * 60 * 1000;
    expect(store.take('t2', { userId: 'u', courseId: 'C' })).toBeNull();
  });
});

describe('pagina\'s uit het boek knippen', () => {
  it('knipt de juiste pagina\'s, en deelt op als het te groot wordt', async () => {
    const book = await PDFDocument.load(await makePdf(6));
    const [one] = await extractPages(book, 2, 4, { PDFDocument });
    expect((await PDFDocument.load(one.bytes)).getPageCount()).toBe(3);
    const parts = await extractPages(book, 1, 6, { PDFDocument, maxBytes: 1500 });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0].start).toBe(1);
    expect(parts.at(-1).end).toBe(6);
    for (let i = 1; i < parts.length; i++) expect(parts[i].start).toBe(parts[i - 1].end + 1);
  });
});

describe('formules vergelijken', () => {
  it('een afleiding als één blok of als losse regels is hetzelfde', () => {
    const asBlock = "$$\n\\begin{aligned} k'(x) &= \\frac{d}{dx}(3h(x)) \\quad \\text{Apply the sum rule.} \\\\ &= 3h'(x) \\end{aligned}\n$$";
    const asLines = "$$k'(x)=\\dfrac{d}{dx}\\left(3h(x)\\right)$$\n\nApply the sum rule.\n\n$$=3h'(x).$$";
    expect(mathAgrees(asBlock, asLines)).toBe(true);
  });
  it('een ander getal in een formule is een echt verschil', () => {
    // Echt gezien op een bladzijde over de quotiëntregel: 18x^3 tegenover 18x^2.
    expect(mathAgrees('$$h\'(x)=\\frac{-6x^3k(x)+18x^3k(x)}{(3x+2)^2}$$', '$$h\'(x)=\\frac{-6x^3k(x)+18x^2k(x)}{(3x+2)^2}$$')).toBe(false);
    expect(mathAgrees('$a=b$ en $c=d$', '$a=b$')).toBe(false);
    expect(mathAtoms('Geen formules hier.')).toEqual([]);
  });
  it('tekst die pdf.js wel vindt, moet erin staan', () => {
    const pdfText = 'We begin by assuming that and are differentiable functions. At a key point in this proof we need to use the fact that since is differentiable it is also continuous';
    expect(textCoverage(pdfText, `We begin by assuming that $f(x)$ and $g(x)$ are differentiable functions. At a key point in this proof we need to use the fact that, since $g$ is differentiable, it is also continuous.`)).toBe(1);
    expect(textCoverage(pdfText, 'We begin by assuming.')).toBeLessThan(0.5);
  });
});

describe('één pagina overtypen', () => {
  const rounds = (...outputs) => { const fn = vi.fn(); outputs.forEach((o) => fn.mockResolvedValueOnce(o)); return fn; };
  it('twee rondes eens: klaar', async () => {
    const t = rounds('$x^2$', '$x^{2}$');
    expect(await transcribePage({ transcribe: t })).toEqual({ markdown: '$x^2$', uncertain: false, rounds: 2 });
  });
  it('oneens: extra rondes tot twee het eens zijn; die versie wint', async () => {
    const t = rounds('$x^2$', '$x^3$', '$x^4$', '$x^3$');
    expect(await transcribePage({ transcribe: t })).toEqual({ markdown: '$x^3$', uncertain: false, rounds: 4 });
  });
  it('nooit eens: onzeker na het maximum aantal rondes', async () => {
    const t = rounds(...Array.from({ length: MAX_ROUNDS }, (_, i) => `$x^${i}$`));
    const r = await transcribePage({ transcribe: t });
    expect(r).toMatchObject({ uncertain: true, rounds: MAX_ROUNDS });
  });
  it('eens maar er ontbreekt tekst: onzeker', async () => {
    const pdfText = Array.from({ length: 30 }, (_, i) => `woordnummer${i}`).join(' ');
    expect((await transcribePage({ transcribe: rounds('$a$', '$a$'), pdfText })).uncertain).toBe(true);
  });
});

describe('een pdf overtypen', () => {
  it('slaat pagina\'s over die al klaar zijn en bewaart elke nieuwe meteen', async () => {
    const pdf = await makePdf(3);
    const saved = [];
    const callModel = vi.fn(async () => 'Pagina $n$');
    const pages = await transcribePdf(pdf, {
      done: new Map([[2, { markdown: 'al klaar', uncertain: false }]]),
      save: async (n) => saved.push(n), callModel, loadPdfjs, concurrency: 2,
    });
    expect(pages.map((p) => p.page)).toEqual([1, 2, 3]);
    expect(pages[1].markdown).toBe('al klaar');
    expect(saved.sort()).toEqual([1, 3]);
    expect(callModel).toHaveBeenCalledTimes(4); // twee rondes voor pagina 1 en 3
    expect(Buffer.isBuffer(callModel.mock.calls[0][0])).toBe(true); // de afbeelding van de pagina
    expect(assembleMarkdown(pages)).toBe('<!-- page 1 -->\nPagina $n$\n\n<!-- page 2 -->\nal klaar\n\n<!-- page 3 -->\nPagina $n$');
  });
});

describe('een overgetypt document inlezen', () => {
  function setup({ saved = [], previous = null } = {}) {
    const queries = [];
    const client = { query: async (sql, p) => { queries.push([sql.trim().split(/\s+/).slice(0, 3).join(' '), p]); return { rows: [] }; }, release() {} };
    const pgPool = {
      connect: async () => client,
      query: async (sql, p) => {
        queries.push([sql.trim().split(/\s+/).slice(0, 3).join(' '), p]);
        if (/^SELECT page/.test(sql.trim())) return { rows: saved };
        return { rows: [] };
      },
    };
    const supabaseAdmin = {
      storage: { from: () => ({ download: async () => ({ data: new Blob([setup.pdf]), error: null }) }) },
      from: () => ({ update: () => ({ eq: async () => ({}) }) }),
    };
    const doc = { id: 'd', title: 'Calculus – Chapter 3', file_path: 'F/c3.pdf', bucket: 'rag_sources', ...(previous ? { previous_path: previous } : {}) };
    const embedTextsServer = vi.fn(async (texts) => texts.map(() => [0.1]));
    return { queries, deps: { supabaseAdmin, pgPool, embedTextsServer, loadPdfjs, callModel: async () => '## 3.3 Rules\n\n$$j\'(x)=f\'(x)g(x)+g\'(x)f(x)$$' }, doc, embedTextsServer };
  }
  it('typt over, knipt langs de kopjes en bewaart fragmenten met pagina en kopje', async () => {
    setup.pdf = await makePdf(2);
    const { queries, deps, doc, embedTextsServer } = setup();
    const out = await processTranscribedPdf(doc, deps);
    expect(out.uncertainPages).toEqual([]);
    expect(queries.filter(([s]) => s.startsWith('INSERT INTO document_page_transcripts'))).toHaveLength(2);
    const insert = queries.find(([s]) => s.startsWith('INSERT INTO document_chunks'));
    const meta = JSON.parse(insert[1][4]);
    expect(meta).toMatchObject({ transcribed: true, section: '3.3 Rules', pageStart: 1 });
    expect(embedTextsServer.mock.calls[0][0][0]).toContain('Document: Calculus – Chapter 3');
  });
  it('gaat verder waar het was: klaar zijnde pagina\'s gaan niet opnieuw naar het taalmodel', async () => {
    setup.pdf = await makePdf(2);
    const { deps, doc } = setup({ saved: [{ page: 1, markdown: 'Een', uncertain: false }, { page: 2, markdown: 'Twee', uncertain: true }] });
    deps.callModel = vi.fn();
    const out = await processTranscribedPdf(doc, deps);
    expect(deps.callModel).not.toHaveBeenCalled();
    expect(out.uncertainPages).toEqual([2]);
  });
  it('een nieuwe versie van het bestand begint opnieuw', async () => {
    setup.pdf = await makePdf(1);
    const { queries, deps, doc } = setup({ previous: 'F/oud.pdf' });
    await processTranscribedPdf(doc, deps);
    expect(queries[0][0]).toBe('DELETE FROM document_page_transcripts');
  });
});

describe('Markdown en PowerPoint in de opslag', () => {
  it('het opslagtype komt van de extensie, niet van de browser', () => {
    expect(storageMime('md', 'text/markdown')).toBe('text/plain');
    expect(storageMime('md', '')).toBe('text/plain');
    expect(storageMime('pptx', undefined)).toMatch(/presentationml/);
    expect(storageMime('csv', 'text/csv')).toBe('text/csv');
  });
});

describe('de routes voor een boek', () => {
  async function setup({ staff = true, ready = true, failUploadAt = 0 } = {}) {
    const uploads = [];
    const inserts = [];
    const pgPool = { query: vi.fn(async (sql, p) => { if (/INSERT INTO documents/.test(sql)) { inserts.push([sql, p]); return { rows: [{ id: `doc${inserts.length}` }] }; } return { rows: [] }; }) };
    const b = { then: (ok) => ok({ data: [], error: null }), maybeSingle: async () => ({ data: { name: 'Calculus' } }) };
    for (const m of ['select', 'eq', 'limit', 'update', 'upsert', 'insert', 'in', 'order']) b[m] = () => b;
    const supabaseAdmin = { from: () => b, storage: { from: (bucket) => ({ upload: async (p, bytes) => { uploads.push([bucket, p, bytes.length]); return uploads.length === failUploadAt ? { error: { message: 'bucket rule x' } } : { error: null }; } }) } };
    const routes = {};
    const app = new Proxy({}, { get: (_t, method) => (p, ...h) => { routes[`${String(method)} ${p}`] = h.filter(f => f.name !== 'rawParser'); } });
    let user = 'u';
    registerCourseFilesRoutes(app, {
      supabaseAdmin, pgPool,
      requireAuthUser: async () => ({ user: { id: user }, profile: {} }),
      isStaffForCourse: async () => staff,
      ensureCourseRagFolder: async () => ({ folderId: 'RAG' }),
      processRagDocumentById: async () => {},
      getFileMimeType: () => 'application/pdf',
      transcriptionReady: () => ready,
    });
    const call = async (key, req) => {
      const res = { code: 200, status(c) { this.code = c; return this; }, json(x) { this.body = x; return this; } };
      res.on = () => {};
      const r = { query: {}, headers: {}, ...req };
      for (const h of routes[key]) { let go = false; await h(r, res, () => { go = true; }); if (!go) break; }
      return res;
    };
    const upload = (body, courseId = 'C', headers = {}) => call('post /api/admin/course-files/:courseId/books', { params: { courseId }, query: { filename: 'calculus.pdf' }, body, headers });
    const confirm = (token, chapters, courseId = 'C') => call('post /api/admin/course-files/:courseId/books/:token', { params: { courseId, token }, body: { chapters } });
    return { upload, confirm, uploads, inserts, setUser: (u) => { user = u; } };
  }

  it('alleen docenten, en pas als de migratie er is', async () => {
    const pdf = await makePdf(2);
    expect((await (await setup({ staff: false })).upload(pdf)).code).toBe(403);
    expect((await (await setup({ ready: false })).upload(pdf)).body.code).toBe('booksUnavailable');
  });
  it('alleen een pdf', async () => {
    expect((await (await setup()).upload(Buffer.from('geen pdf'))).body.code).toBe('bookNotPdf');
  });
  it('een andere docent kan het wachtende boek niet gebruiken', async () => {
    const s = await setup();
    const { body } = await s.upload(await makePdf(2));
    s.setUser('v');
    expect((await s.confirm(body.token, body.chapters)).code).toBe(404);
    s.setUser('u');
    expect((await s.confirm(body.token, body.chapters, 'D')).code).toBe(404);
    expect(s.uploads).toEqual([]);
  });
  it('elk gekozen deel wordt leerstof die overgetypt wordt ingelezen', async () => {
    const s = await setup();
    const { body } = await s.upload(await makePdf(2));
    expect(body.chapters).toHaveLength(1);
    const res = await s.confirm(body.token, [{ on: true, title: 'Hoofdstuk 1' }]);
    expect(res.body.documents).toEqual([{ id: 'doc1', title: 'calculus – Hoofdstuk 1', pages: 2 }]);
    expect(s.uploads).toHaveLength(1);
    expect(s.uploads[0][0]).toBe('rag_sources');
    const [sql, params] = s.inserts[0];
    expect(sql).toMatch(/'course_material',now\(\),'transcribe'/);
    expect(params[0]).toBe('calculus – Hoofdstuk 1');
    // Het token is gebruikt.
    expect((await s.confirm(body.token, [{ on: true }])).code).toBe(404);
  });
  it('te groot volgens de header: geweigerd voordat het boek binnenkomt', async () => {
    const s = await setup();
    const res = await s.upload(undefined, 'C', { 'content-length': String(300 * 1024 * 1024) });
    expect(res.code).toBe(413);
    expect(res.body.code).toBe('bookTooBig');
  });
  it('twee keer tegelijk bevestigen maakt het boek maar één keer aan', async () => {
    const s = await setup();
    const { body } = await s.upload(await makePdf(2));
    const [a, b] = await Promise.all([s.confirm(body.token, body.chapters), s.confirm(body.token, body.chapters)]);
    expect([a.code, b.code].sort()).toEqual([200, 404]);
    expect(s.inserts).toHaveLength(1);
  });
  it('mislukt het opslaan meteen, dan kan de docent het opnieuw proberen; interne fouttekst gaat niet mee', async () => {
    const s = await setup({ failUploadAt: 1 });
    const { body } = await s.upload(await makePdf(2));
    const res = await s.confirm(body.token, body.chapters);
    expect(res.code).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/bucket rule/);
    expect((await s.confirm(body.token, body.chapters)).code).toBe(200);
  });
  it('lukt één hoofdstuk niet, dan worden de andere toch aangemaakt', async () => {
    const s = await setup({ failUploadAt: 1 });
    const { body } = await s.upload(await makePdf(31)); // geen bladwijzers: twee blokken
    expect(body.chapters).toHaveLength(2);
    const res = await s.confirm(body.token, body.chapters);
    expect(res.code).toBe(200);
    expect(res.body.documents).toHaveLength(1);
    expect(res.body.failed).toEqual([body.chapters[0].title]);
  });
});

describe('grenzen', () => {
  it('een hoofdstuk met meer pagina\'s dan per document mag, wordt opgedeeld', async () => {
    const book = await PDFDocument.load(await makePdf(5));
    const parts = await extractPages(book, 1, 5, { PDFDocument, maxPages: 2 });
    expect(parts.map(p => [p.start, p.end])).toEqual([[1, 2], [3, 3], [4, 5]]);
  });
  it('wachtende boeken samen niet groter dan de grens', () => {
    const p = createPendingBooks({ maxBytes: 10 });
    expect(p.put({ userId: 'a', courseId: 'C', buffer: Buffer.alloc(6) }, 't1')).toBe(true);
    expect(p.put({ userId: 'b', courseId: 'C', buffer: Buffer.alloc(6) }, 't2')).toBe(false);
    expect(p.put({ userId: 'a', courseId: 'C', buffer: Buffer.alloc(8) }, 't3')).toBe(true); // vervangt de eigen vorige
  });
  it('een document met te veel pagina\'s wordt niet overgetypt', async () => {
    const callModel = vi.fn();
    const fakePdfjs = async () => ({ getDocument: () => ({ promise: Promise.resolve({ numPages: MAX_TRANSCRIBE_PAGES + 1, loadingTask: { destroy: async () => {} } }) }) });
    await expect(transcribePdf(Buffer.from('%PDF-'), { done: new Map(), save: async () => {}, callModel, loadPdfjs: fakePdfjs })).rejects.toThrow(/Te veel pagina/);
    expect(callModel).not.toHaveBeenCalled();
  });
});