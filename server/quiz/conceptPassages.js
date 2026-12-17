// Hoeveel leerstof er per begrip is vastgelegd (concept_evidence), voor het
// overzicht bij het instellen van een quiz.

import { purposeAllowsModule } from '../rag/filePurpose.js';

/** Per begrip: hoeveel vastgelegde passages uit hoeveel bestanden de quiz kan gebruiken. */
export async function passagesPerConcept(db, { courseId, conceptIds, courseFolderIds }) {
  const out = new Map();
  const { data: evidence, error } = await db.from('concept_evidence').select('concept_id, document_id').in('concept_id', conceptIds).not('chunk_id', 'is', null);
  if (error) throw new Error(error.message);
  const docIds = [...new Set((evidence || []).map(e => e.document_id).filter(Boolean))];
  if (docIds.length === 0) return out;
  const folders = new Set(await courseFolderIds(courseId));
  const { data: docs, error: docError } = await db.from('documents').select('id, folder_id, purpose').in('id', docIds);
  if (docError) throw new Error(docError.message);
  const usable = new Set((docs || []).filter(d => folders.has(d.folder_id) && purposeAllowsModule(d.purpose, 'quiz')).map(d => d.id));
  for (const e of evidence || []) {
    if (!usable.has(e.document_id)) continue;
    if (!out.has(e.concept_id)) out.set(e.concept_id, { count: 0, files: new Set() });
    const p = out.get(e.concept_id);
    p.count += 1;
    p.files.add(e.document_id);
  }
  return out;
}
