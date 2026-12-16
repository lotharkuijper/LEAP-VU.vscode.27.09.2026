// Bewijs van begrippen na het opnieuw inlezen van een document (2026-12-16).
//
// Bij inlezen krijgt een document nieuwe fragmenten. Het bewijs van een begrip
// (concept_evidence) wees dan naar fragmenten die niet meer bestonden. Nu zoekt
// LEAP de passage terug in de nieuwe fragmenten: staat zij er nog (grotendeels),
// dan verhuist het bewijs mee; anders vervalt het. LEAP verwijst zo nooit naar
// tekst die niet meer in het bestand staat.

import { withTransaction } from '../lib/transaction.js';

const GRAM = 16;
/** Zoveel van de oude passage moet in één nieuw fragment terugkomen. Fragmentgrenzen mogen schuiven. */
const MIN_OVERLAP = 0.4;

const normalize = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

function gramsOf(text) {
  const n = normalize(text);
  const out = new Set();
  if (n && n.length < GRAM) out.add(n);
  for (let i = 0; i + GRAM <= n.length; i += 1) out.add(n.slice(i, i + GRAM));
  return out;
}

/**
 * Pure: per bewijsrij het best passende nieuwe fragment, of null als de passage
 * weg is. Vergelijkt stukjes tekst in plaats van woorden, dus ook voor talen
 * zonder spaties.
 */
export function matchEvidence(evidence, chunks) {
  const wanted = new Map(); // stukje tekst → rijen die het bevatten
  const sizes = evidence.map((row, i) => {
    const grams = gramsOf(row.snippet);
    for (const g of grams) {
      if (!wanted.has(g)) wanted.set(g, []);
      wanted.get(g).push(i);
    }
    return grams.size;
  });
  const best = evidence.map(() => ({ score: 0, chunk: null }));
  for (const chunk of chunks) {
    const text = normalize(chunk.content);
    const hits = new Map();
    const seen = new Set();
    const count = (g) => {
      if (seen.has(g) || !wanted.has(g)) return;
      seen.add(g);
      for (const i of wanted.get(g)) hits.set(i, (hits.get(i) || 0) + 1);
    };
    for (let i = 0; i + GRAM <= text.length; i += 1) count(text.slice(i, i + GRAM));
    if (text.length < GRAM) count(text);
    for (const [i, n] of hits) {
      const score = n / sizes[i];
      if (score > best[i].score) best[i] = { score, chunk };
    }
  }
  return evidence.map((row, i) => ({ row, chunk: best[i].score >= MIN_OVERLAP ? best[i].chunk : null }));
}

/**
 * Laat het bewijs van dit document naar de nieuwe fragmenten wijzen. Geeft de
 * begrippen terug waarvan geen enkele passage in dit document is teruggevonden:
 * die kijkt de docent na.
 */
export const relinkEvidence = (pgPool, documentId) => withTransaction(pgPool, async (client) => {
  const { rows: evidence } = await client.query(
    `SELECT e.id, e.concept_id, e.snippet, c.name, c.course_id FROM concept_evidence e JOIN concepts c ON c.id = e.concept_id
      WHERE e.document_id = $1`,
    [documentId],
  );
  if (!evidence.length) return [];
  const { rows: chunks } = await client.query('SELECT id, content FROM document_chunks WHERE document_id = $1', [documentId]);
  const matches = matchEvidence(evidence, chunks);

  // Twee oude passages kunnen in hetzelfde nieuwe fragment terechtkomen: één is genoeg.
  const moved = [];
  const gone = [];
  const taken = new Set();
  for (const { row, chunk } of matches) {
    const key = chunk && `${row.concept_id}:${chunk.id}`;
    if (!chunk || taken.has(key)) { gone.push(row.id); continue; }
    taken.add(key);
    moved.push({ id: row.id, chunk_id: chunk.id, snippet: chunk.content.slice(0, 4000) });
  }
  if (moved.length) {
    await client.query(
      `UPDATE concept_evidence e SET chunk_id = m.chunk_id, snippet = m.snippet
         FROM jsonb_to_recordset($1::jsonb) AS m(id uuid, chunk_id uuid, snippet text) WHERE e.id = m.id`,
      [JSON.stringify(moved)],
    );
  }
  if (gone.length) await client.query('DELETE FROM concept_evidence WHERE id = ANY($1::uuid[])', [gone]);

  const kept = new Set(matches.filter((m) => m.chunk).map((m) => m.row.concept_id));
  const lost = new Map(evidence.filter((e) => !kept.has(e.concept_id)).map((e) => [e.concept_id, { id: e.concept_id, name: e.name, courseId: e.course_id }]));
  return [...lost.values()].sort((a, b) => a.name.localeCompare(b.name, 'nl'));
});
