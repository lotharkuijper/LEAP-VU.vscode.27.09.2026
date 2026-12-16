// Cursusmateriaal leegmaken (2026-12-16): een docent die niet tevreden is met de
// bestanden of begrippen, begint opnieuw zonder nieuwe cursus.
//
// Weg: bestanden en websites uit Cursusmateriaal, leerlijn, begrippen met hun
// bewijs en quizbronnen, en de zoek- en bronneninstellingen van de cursus.
// Blijft: leden, projecten met hun bestanden, beeldoefeningen, Studiecafé,
// Tutor-instructies, en chats, quizresultaten en leerdagboek van studenten.
// Uitleg van studenten hangt aan een begrip en verdwijnt mee; de docent krijgt
// dat altijd als vaste zin te zien, nooit of en hoeveel er is (privacy).

import { courseNameMatches } from '../documents/courseFiles.js';
import { logSettingChange } from '../lib/courseData.js';
import { conceptRegenKey, conceptRemovedKey, docMutationKey, mergeDismissKey, ragSettingsKey } from '../lib/keyValue.js';
import { STORED_DOC_COLUMNS, removeStorageObjects, storageObjectsOf } from '../documents/documentStorage.js';
import { withTransaction } from '../lib/transaction.js';
import { loadFolderTree, ownedCourseFolderIds } from './courseFolders.js';

// Projectbestanden en inleveringen staan in dezelfde cursusmap, maar blijven.
const KEEP_FOLDER_TYPES = new Set(['data', 'uploads']);

/** Pure: de eigen mappen van de cursus zonder project- en inlevermappen (en wat daaronder zit). */
export function materialFolderIds({ course, courses, folders, assignments }) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const kept = (id) => {
    for (let f = byId.get(id); f; f = byId.get(f.parent_folder_id)) if (KEEP_FOLDER_TYPES.has(f.folder_type)) return true;
    return false;
  };
  return ownedCourseFolderIds({ course, courses, folders, assignments }).filter((id) => !kept(id));
}

const MATERIAL_DOCUMENTS = `(
  (folder_id = ANY($2::uuid[]) OR web_source_id IN (SELECT id FROM web_sources WHERE course_id = $1))
  AND NOT EXISTS (SELECT 1 FROM project_documents pd WHERE pd.document_ref_id = documents.id)
)`;

/** Wat er weggaat: alleen wat de docent zelf beheert, nooit iets over studenten. */
export async function countMaterial(client, course, folderIds) {
  const { rows } = await client.query(
    `SELECT
       (SELECT count(*) FROM documents WHERE ${MATERIAL_DOCUMENTS} AND file_type IS DISTINCT FROM 'web')::int AS files,
       (SELECT count(*) FROM web_sources WHERE course_id = $1)::int AS "webSources",
       (SELECT count(*) FROM documents WHERE ${MATERIAL_DOCUMENTS} AND file_type = 'web')::int AS "webPages",
       (SELECT count(*) FROM concepts WHERE course_id = $1)::int AS concepts,
       (SELECT count(*) FROM course_units WHERE course_id = $1)::int AS units`,
    [course.id, folderIds],
  );
  return rows[0];
}

/** Maakt het materiaal leeg binnen de transactie van de aanroeper; geeft de opslagobjecten terug. */
export async function resetMaterial(client, course, folderIds) {
  const id = course.id;
  const docs = await client.query(
    `DELETE FROM documents WHERE ${MATERIAL_DOCUMENTS} RETURNING ${STORED_DOC_COLUMNS}`,
    [id, folderIds],
  );
  await client.query('DELETE FROM web_sources WHERE course_id = $1', [id]);
  await client.query('DELETE FROM course_units WHERE course_id = $1', [id]);
  await client.query('DELETE FROM concepts WHERE course_id = $1', [id]);
  await client.query('DELETE FROM quiz_sources_mix WHERE course_id = $1', [id]);
  await client.query('DELETE FROM chatbot_prompts WHERE name = ANY($1::text[])', [
    [conceptRegenKey, conceptRemovedKey, mergeDismissKey, docMutationKey, ragSettingsKey].map((key) => key(id)),
  ]);
  return storageObjectsOf(docs.rows);
}

export function registerCourseResetRoutes(app, { supabaseAdmin, pgPool, requireAuthUser, isStaffForCourse, conceptSearchRunning, onReset }) {
  async function begin(req, res) {
    const auth = await requireAuthUser(req, res);
    if (!auth) return null;
    if (!(await isStaffForCourse(auth.user, auth.profile, req.params.courseId))) {
      res.status(403).json({ error: 'Geen docent-toegang tot deze cursus' });
      return null;
    }
    if (!pgPool) {
      res.status(503).json({ error: 'DB niet beschikbaar' });
      return null;
    }
    return auth;
  }

  // Eén transactie: alles weg of niets. `work` krijgt de cursus en haar mappen.
  const inTransaction = (courseId, work) => withTransaction(pgPool, async (client) => {
    const course = (await client.query('SELECT id, name FROM courses WHERE id = $1 FOR UPDATE', [courseId])).rows[0];
    if (!course) throw { status: 404, message: 'Cursus niet gevonden' };
    return work(client, course, materialFolderIds({ course, ...(await loadFolderTree(client)) }));
  });

  const failed = (res, err) => {
    if (err?.status) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    console.error('[course-reset] mislukt, niets verwijderd:', err);
    return res.status(500).json({ error: 'Internal server error' });
  };

  app.get('/api/admin/course-files/:courseId/reset-preview', async (req, res) => {
    if (!(await begin(req, res))) return undefined;
    try {
      return res.json(await inTransaction(req.params.courseId, async (client, course, folderIds) => ({
        courseName: course.name, ...(await countMaterial(client, course, folderIds)),
      })));
    } catch (err) {
      return failed(res, err);
    }
  });

  // Body { confirmName }: de getypte cursusnaam; de server controleert hem zelf.
  app.post('/api/admin/course-files/:courseId/reset', async (req, res) => {
    const auth = await begin(req, res);
    if (!auth) return undefined;
    const { courseId } = req.params;
    try {
      const { counts, objects } = await inTransaction(courseId, async (client, course, folderIds) => {
        if (!courseNameMatches(req.body?.confirmName, course.name)) {
          throw { status: 400, code: 'confirmNameMismatch', message: 'Typ de naam van de cursus om te bevestigen' };
        }
        // Een lopende zoektocht zou na het leegmaken alsnog oude begrippen opslaan.
        if (conceptSearchRunning(courseId)) {
          throw { status: 409, code: 'conceptSearchRunning', message: 'LEAP zoekt nu begrippen in deze cursus. Wacht tot dat klaar is en probeer het opnieuw.' };
        }
        const before = await countMaterial(client, course, folderIds);
        return { counts: before, objects: await resetMaterial(client, course, folderIds) };
      });
      onReset?.(courseId);
      const storageFailed = await removeStorageObjects({ supabaseAdmin, pgPool }, objects);
      await logSettingChange({ courseId, setting: 'course_material_reset', value: counts, changedBy: auth.user.id });
      console.log(`[course-reset] ${auth.user.id} maakte het materiaal van cursus ${courseId} leeg`, { ...counts, storageFailed });
      return res.json({ ok: true, ...counts });
    } catch (err) {
      return failed(res, err);
    }
  });
}
