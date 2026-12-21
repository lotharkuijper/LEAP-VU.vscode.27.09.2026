// Documenten inlezen en vervangen door een nieuwe versie (2026-12-16).
//
// Alles loopt door één wachtrij (server/ingestion/processingQueue.js), zodat een
// grote upload de snelheidslimiet van Azure niet overschrijdt. Na het inlezen
// verhuist het bewijs van begrippen mee (server/concepts/evidenceRelink.js).
//
// Nieuwe versie: het document houdt zijn id, en daarmee zijn plek in de leerlijn,
// doel en koppelingen. De documentrij wijst pas naar het nieuwe bestand als het
// goed is ingelezen. Mislukt dat, dan blijft de oude versie gewoon in gebruik.

import { relinkEvidence } from '../concepts/evidenceRelink.js';
import { createProcessingQueue } from '../ingestion/processingQueue.js';
import { removeStorageObjects, storageObjectsOf } from './documentStorage.js';

const RESULT_TTL_MS = 24 * 60 * 60 * 1000;

export function createDocumentReader({ supabaseAdmin, pgPool, processRagDocumentById, recordDocMutation, isRetryable }) {
  // In het geheugen van dit proces (LEAP draait als één replica). Na een herstart
  // is de oude versie nog in gebruik en leest de docent of uploadt die opnieuw.
  const versions = new Map(); // docId → { oldDoc, file, courseId }
  const results = new Map(); // docId → { kind, ok, concepts, at }
  const held = new Set(); // documenten waarvan een route het bestand nu wijzigt

  const setStatus = (docId, status) => supabaseAdmin.from('documents').update({ processing_status: status }).eq('id', docId);
  const remember = (docId, kind, ok, concepts = []) => results.set(docId, { kind, ok, concepts, at: Date.now() });

  /**
   * De documentrij wijst vanaf nu naar het nieuwe bestand. Alleen als het document
   * nog het oude bestand gebruikt; anders faalt het en blijft alles zoals het was.
   */
  async function pointToFile(client, { oldDoc, file, bytes = null }) {
    const r = await client.query(
      `UPDATE documents SET filename = $2, title = $3, file_path = $4, file_type = $5, file_size = $6, mime_type = $7,
              file_bytes = $8, updated_at = now()
        WHERE id = $1 AND file_path IS NOT DISTINCT FROM $9 AND bucket IS NOT DISTINCT FROM $10`,
      [oldDoc.id, file.filename, file.title, file.file_path, file.file_type, file.file_size, file.mime_type, bytes, oldDoc.file_path, oldDoc.bucket],
    );
    if (r.rowCount !== 1) throw new Error('Het document is intussen gewijzigd of verwijderd');
  }

  const removeFileOf = (doc) => removeStorageObjects({ supabaseAdmin, pgPool }, storageObjectsOf([doc]));

  /** Wissel meteen van bestand (zonder inlezen) en ruim op wat niet meer nodig is. */
  async function replaceFile({ oldDoc, file, bytes }) {
    try {
      await pointToFile(pgPool, { oldDoc, file, bytes });
    } catch (err) {
      await removeFileOf({ ...oldDoc, ...file });
      throw err;
    }
    await removeFileOf(oldDoc);
  }

  async function read(docId) {
    const version = versions.get(docId);
    // De nieuwe fragmenten en de wissel van bestand gaan in één transactie.
    let switched = false;
    await processRagDocumentById(docId, 'nl', version && {
      ...version.file,
      beforeCommit: async (client) => { await pointToFile(client, version); switched = true; },
    });
    if (version && !switched) throw new Error('De nieuwe versie is niet opgeslagen');
    versions.delete(docId);
    if (version) {
      await removeFileOf(version.oldDoc);
      try {
        await recordDocMutation(version.courseId);
      } catch (err) {
        console.warn(`[document-reader] wijziging van doc=${docId} niet genoteerd:`, err?.message || err);
      }
    }
    try {
      remember(docId, version ? 'version' : 'reread', true, await relinkEvidence(pgPool, docId));
    } catch (err) {
      // LEAP mag niet verwijzen naar tekst die er misschien niet meer staat: de
      // docent ziet "mislukt" en leest het bestand opnieuw in.
      console.error(`[document-reader] bewijs van doc=${docId} niet bijgewerkt:`, err?.message || err);
      await setStatus(docId, 'failed');
    }
  }

  const queue = createProcessingQueue({
    run: read,
    concurrency: 2,
    isRetryable,
    onRetry: async (docId, _err, attempt) => {
      console.warn(`[document-reader] snelheidslimiet bij doc=${docId}; later opnieuw (poging ${attempt})`);
      // De verwerking zet bij een fout zelf 'failed'; het document wacht nog.
      await setStatus(docId, 'processing');
    },
    onGiveUp: async (docId, err) => {
      console.error(`[document-reader] verwerking mislukt voor doc=${docId}:`, err?.message || err);
      const version = versions.get(docId);
      versions.delete(docId);
      if (version) {
        remember(docId, 'version', false);
        // Stond het oude bestand zelf nog op "bezig" (na een herstart), dan is het nooit goed ingelezen.
        await setStatus(docId, version.oldDoc.processing_status === 'completed' ? 'completed' : 'failed');
        await removeFileOf({ ...version.oldDoc, ...version.file });
        return;
      }
      await setStatus(docId, 'failed');
    },
  });

  return {
    /** Lees het document (opnieuw) in. Geeft false als het al in de rij staat. */
    enqueue: (docId) => {
      if (!queue.has(docId)) results.delete(docId);
      return queue.enqueue(docId);
    },
    /** Lees `file` in als nieuwe versie van `oldDoc`; het bestand staat al in dezelfde opslag. */
    enqueueVersion: ({ oldDoc, file, courseId }) => {
      if (queue.has(oldDoc.id)) return false;
      results.delete(oldDoc.id);
      versions.set(oldDoc.id, { oldDoc, file, courseId });
      return queue.enqueue(oldDoc.id);
    },
    replaceFile,
    /**
     * Reserveer een document voordat je zijn bestand wijzigt, zodat twee wijzigingen
     * elkaar niet kruisen. Geeft een functie om het vrij te geven, of null als het
     * bezet is. Lees de documentrij pas ná het reserveren.
     */
    hold: (docId) => {
      if (held.has(docId) || queue.has(docId)) return null;
      held.add(docId);
      return () => held.delete(docId);
    },
    isBusy: (docId) => held.has(docId) || queue.has(docId),
    /** Uitkomst van de laatste keer inlezen, zolang die recent is; alleen begrippen van deze cursus. */
    resultOf: (docId, courseId) => {
      const r = results.get(docId);
      if (r && Date.now() - r.at > RESULT_TTL_MS) results.delete(docId);
      const live = results.get(docId);
      return live ? { kind: live.kind, ok: live.ok, concepts: live.concepts.filter((c) => c.courseId === courseId).map(({ id, name }) => ({ id, name })) } : null;
    },
  };
}

/**
 * Na een herstart van de server: overgetypte documenten die nog bezig waren,
 * gaan verder. Wat al overgetypt was, staat in document_page_transcripts.
 */
export async function resumeTranscriptions({ pgPool, reader }) {
  const { rows } = await pgPool.query(
    "SELECT id FROM documents WHERE read_mode = 'transcribe' AND processing_status IN ('pending', 'processing') ORDER BY created_at",
  );
  for (const r of rows) reader.enqueue(r.id);
  if (rows.length) console.log(`[transcribe] ${rows.length} overgetypt(e) document(en) gaan verder na de herstart`);
  return rows.length;
}
