// Een boek als één pdf inlezen, per hoofdstuk (2026-12-21).
//
// 1. De docent uploadt het boek (tot BOOK_MAX_BYTES). LEAP zoekt de hoofdstukken in
//    de bladwijzers van de pdf; zonder bladwijzers deelt het op in blokken.
// 2. De docent ziet de indeling en kiest wat leerstof wordt. Inhoudsopgave,
//    register en antwoorden staan standaard uit (besluit 2026-12-21).
// 3. Elk gekozen hoofdstuk wordt een eigen pdf-document dat overgetypt wordt
//    ingelezen (read_mode 'transcribe', server/ingestion/pageTranscription.js).
//
// Het hele boek wordt nooit opgeslagen: de opslag neemt geen bestanden van die
// grootte aan. Tussen stap 1 en 2 staat het in het geheugen van de server
// (LEAP draait als één kopie), hooguit PENDING_TTL_MS en één boek per docent.

export const BOOK_MAX_BYTES = 200 * 1024 * 1024;
export const BOOK_MAX_PAGES = 2000;
// Een hoofdstuk wordt een eigen bestand in de opslag; daarboven wordt het opgedeeld.
// De opslag voor leerstof neemt tot 50 MB aan (migratie 20261221110000). Elk deel
// neemt de ingebedde lettertypen van het boek mee, dus kleiner knippen helpt niet altijd.
export const PART_MAX_BYTES = 45 * 1024 * 1024;
export const FALLBACK_BLOCK_PAGES = 30;
const PENDING_TTL_MS = 30 * 60 * 1000;
// Wachtende boeken staan in het geheugen: samen hooguit dit veel.
export const PENDING_MAX_BYTES = 400 * 1024 * 1024;
// Een pdf met absurd veel bladwijzers: dan liever vaste blokken.
const MAX_OUTLINE_ENTRIES = 1000;

// Onderdelen die geen leerstof zijn of antwoorden verklappen: standaard uit.
const OFF_BY_DEFAULT_RE = /\b(contents|table of contents|inhoud(sopgave)?|preface|foreword|voorwoord|index|register|answer(s| key)?|solutions?|antwoorden|uitwerkingen|bibliography|references|literatuur(lijst)?|bronnen)\b/i;

export const isOffByDefault = (title) => OFF_BY_DEFAULT_RE.test(String(title || ''));

/**
 * Hoofdstukken uit de bladwijzers op het hoogste niveau. entries: [{ title, page }]
 * (1-based, in volgorde van het boek). Een hoofdstuk loopt tot de pagina vóór het
 * volgende. Wat vóór de eerste bladwijzer staat (omslag, titelpagina) telt niet mee.
 */
export function chaptersFromOutline(entries, numPages) {
  const sorted = (entries || [])
    .filter((e) => Number.isInteger(e.page) && e.page >= 1 && e.page <= numPages && String(e.title || '').trim())
    .sort((a, b) => a.page - b.page);
  // Twee bladwijzers op dezelfde pagina: de eerste wint.
  const firstPerPage = sorted.filter((e, i) => i === 0 || e.page !== sorted[i - 1].page);
  return firstPerPage.map((e, i) => {
    const title = String(e.title).trim().slice(0, 200);
    const end = (firstPerPage[i + 1]?.page ?? numPages + 1) - 1;
    return { title, start: e.page, end, on: !isOffByDefault(title) };
  });
}

/** Zonder bladwijzers: vaste blokken. */
export function chaptersInBlocks(numPages, size = FALLBACK_BLOCK_PAGES) {
  const out = [];
  for (let start = 1; start <= numPages; start += size) {
    const end = Math.min(numPages, start + size - 1);
    out.push({ title: `p. ${start}–${end}`, start, end, on: true });
  }
  return out;
}

/** Bladwijzers op het hoogste niveau met hun pagina, via pdf.js. */
export async function readOutline(pdf) {
  const outline = (await pdf.getOutline()) || [];
  if (outline.length > MAX_OUTLINE_ENTRIES) return [];
  const entries = [];
  for (const item of outline) {
    try {
      let dest = item.dest;
      if (typeof dest === 'string') dest = await pdf.getDestination(dest);
      if (!Array.isArray(dest) || !dest[0]) continue;
      entries.push({ title: item.title, page: (await pdf.getPageIndex(dest[0])) + 1 });
    } catch { /* een kapotte bladwijzer slaan we over */ }
  }
  return entries;
}

/** De indeling die de docent te zien krijgt. */
export async function proposeChapters(buffer, { loadPdfjs }) {
  const pdfjs = await loadPdfjs();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
  try {
    if (pdf.numPages > BOOK_MAX_PAGES) throw Object.assign(new Error('Dit boek heeft te veel pagina\'s'), { status: 413, code: 'bookTooManyPages' });
    const fromOutline = chaptersFromOutline(await readOutline(pdf), pdf.numPages);
    const meta = await pdf.getMetadata().catch(() => null);
    return {
      pages: pdf.numPages,
      title: String(meta?.info?.Title || '').trim().slice(0, 200) || null,
      source: fromOutline.length >= 2 ? 'outline' : 'blocks',
      chapters: fromOutline.length >= 2 ? fromOutline : chaptersInBlocks(pdf.numPages),
    };
  } finally {
    await pdf.loadingTask.destroy().catch(() => {});
  }
}

/**
 * Knip pagina's start..end (1-based) uit het boek. Te groot voor de opslag: in delen.
 * Geeft [{ bytes, start, end }].
 */
export async function extractPages(book, start, end, { PDFDocument, maxBytes = PART_MAX_BYTES, maxPages = MAX_TRANSCRIBE_PAGES }) {
  const opts = { PDFDocument, maxBytes, maxPages };
  const mid = Math.floor((start + end) / 2);
  // Meer pagina's dan er per document overgetypt worden: eerst halveren.
  if (end - start + 1 > maxPages) {
    return [...(await extractPages(book, start, mid, opts)), ...(await extractPages(book, mid + 1, end, opts))];
  }
  const out = await PDFDocument.create();
  const indices = [];
  for (let p = start; p <= end; p++) indices.push(p - 1);
  (await out.copyPages(book, indices)).forEach((page) => out.addPage(page));
  const bytes = Buffer.from(await out.save());
  if (bytes.length <= maxBytes || start === end) return [{ bytes, start, end }];
  return [...(await extractPages(book, start, mid, opts)), ...(await extractPages(book, mid + 1, end, opts))];
}

/**
 * Controleer de keuze van de docent tegen het voorstel: alleen aan/uit en de titel
 * mogen anders. Geeft de gekozen hoofdstukken.
 */
export function chosenChapters(proposal, choice) {
  if (!Array.isArray(choice) || choice.length !== proposal.length) {
    throw Object.assign(new Error('De keuze past niet bij de indeling van dit boek'), { status: 400, code: 'bookChoiceMismatch' });
  }
  const picked = proposal
    .map((c, i) => ({ ...c, on: choice[i]?.on === true, title: String(choice[i]?.title ?? c.title).trim().slice(0, 200) || c.title }))
    .filter((c) => c.on);
  if (!picked.length) throw Object.assign(new Error('Kies minstens één hoofdstuk'), { status: 400, code: 'bookNothingChosen' });
  return picked;
}

/** Boeken die op de keuze van de docent wachten, in het geheugen. */
export function createPendingBooks({ now = () => Date.now(), maxBytes = PENDING_MAX_BYTES } = {}) {
  const pending = new Map(); // token → { userId, courseId, buffer, filename, proposal, at }
  const sweep = () => {
    for (const [token, p] of pending) if (now() - p.at > PENDING_TTL_MS) pending.delete(token);
  };
  const bytes = () => [...pending.values()].reduce((n, p) => n + (p.buffer?.length || 0), 0);
  return {
    /** Bewaar een boek; false als er al te veel in het geheugen staat. */
    put(entry, token) {
      sweep();
      // Eén boek per docent: een nieuwe upload vervangt de vorige.
      for (const [t, p] of pending) if (p.userId === entry.userId) pending.delete(t);
      if (bytes() + (entry.buffer?.length || 0) > maxBytes) return false;
      pending.set(token, { ...entry, at: now() });
      return true;
    },
    isFull() {
      sweep();
      return bytes() >= maxBytes;
    },
    take(token, { userId, courseId }) {
      sweep();
      const p = pending.get(token);
      if (!p || p.userId !== userId || p.courseId !== courseId) return null;
      pending.delete(token);
      return p;
    },
    peek(token, { userId, courseId }) {
      sweep();
      const p = pending.get(token);
      return p && p.userId === userId && p.courseId === courseId ? p : null;
    },
  };
}import { MAX_TRANSCRIBE_PAGES } from '../ingestion/pageTranscription.js';

