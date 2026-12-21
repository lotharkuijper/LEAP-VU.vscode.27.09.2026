// Bestanden van documenten in de opslag opruimen. Gedeeld door bestanden
// verwijderen en vervangen (documents/) en cursus verwijderen en leegmaken (courses/).

import { CONVERT_TO_PDF_EXT, normalizeExt, renditionCachePath, renditionSourceKey } from './documentRender.js';

// Alleen hieruit ruimt LEAP cursusbestanden op; nooit uit een andere opslagplek
// die toevallig in een documentrij staat.
const DOCUMENT_BUCKETS = new Set(['rag_sources', 'docs_general', 'documents', 'datasets']);

/** Kolommen die storageObjectsOf nodig heeft (voor SELECT of DELETE … RETURNING). */
export const STORED_DOC_COLUMNS = 'id, filename, file_path, file_type, bucket';

/** Pure: de opslagobjecten van deze documentrijen, met de pdf-weergave van Office-bestanden. */
export function storageObjectsOf(docs) {
  const out = [];
  for (const d of docs) {
    if (!DOCUMENT_BUCKETS.has(d.bucket) || !d.file_path || d.file_type === 'web') continue;
    out.push({ bucket: d.bucket, path: d.file_path });
    const ext = normalizeExt(String(d.filename || d.file_path).split('.').pop());
    if (CONVERT_TO_PDF_EXT.has(ext)) {
      out.push({ bucket: d.bucket, path: renditionCachePath(d.id, renditionSourceKey(d)) });
    }
  }
  return out;
}

/**
 * Verwijder bestanden uit de opslag, NA het vastleggen van de database: mislukt
 * de database, dan bestaan de bestanden nog. Een pad dat nog bij een ander
 * document of bij de banner van een cursus hoort, blijft staan. Gooit nooit;
 * geeft terug hoeveel er niet lukten.
 */
export async function removeStorageObjects({ supabaseAdmin, pgPool }, objects) {
  let failed = 0;
  const byBucket = new Map();
  for (const o of objects) byBucket.set(o.bucket, [...(byBucket.get(o.bucket) || []), o.path]);
  for (const [bucket, paths] of byBucket) {
    for (let i = 0; i < paths.length; i += 100) {
      const part = paths.slice(i, i + 100);
      try {
        const used = await pgPool.query(
          `SELECT file_path FROM documents WHERE bucket = $1 AND file_path = ANY($2::text[])
           UNION SELECT banner_path FROM course_info WHERE banner_path = ANY($2::text[])`,
          [bucket, part],
        );
        const inUse = new Set(used.rows.map((r) => r.file_path));
        const free = part.filter((p) => !inUse.has(p));
        if (!free.length) continue;
        const { error } = await supabaseAdmin.storage.from(bucket).remove(free);
        if (error) throw new Error(error.message);
      } catch (err) {
        failed += part.length;
        console.warn(`[document-storage] opslag niet (helemaal) opgeruimd in ${bucket}:`, err?.message || err);
      }
    }
  }
  return failed;
}

// Leerstof gaat naar een opslag die alleen pdf, Word, PowerPoint en platte tekst
// aanneemt: dan telt het type dat bij de extensie hoort, niet wat de browser
// meestuurt (text/markdown, of niets).
const STORAGE_MIME_BY_EXT = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/plain',
};
export const storageMime = (ext, browserMime) => STORAGE_MIME_BY_EXT[ext] || browserMime || 'application/octet-stream';

/** Een bestandsnaam die veilig in een opslagpad past. */
export const safeFileName = (name, fallback = 'bestand', max = 200) =>
  String(name || fallback).replace(/[^a-zA-Z0-9._\- ]/g, '_').slice(0, max);
