// Een cursus helemaal verwijderen (alleen beheerders), zonder sporen: daarna kan
// er een nieuwe cursus met dezelfde naam komen. Zie docs/decisions/privacy-en-data.md.
//
// Veel tabellen verdwijnen vanzelf mee (ON DELETE CASCADE). Wat hieronder
// expliciet staat, deed dat niet: begrippen, chats, quizpogingen en dagboek
// kregen een lege course_id (ON DELETE SET NULL), documenten een lege folder_id,
// en instellingen in chatbot_prompts hebben alleen de cursus-id in hun naam.
// Begrippen zonder cursus moeten bovendien een unieke naam hebben; daardoor kon
// een tweede cursus met dezelfde begrippen niet eens verwijderd worden.

import {
  leftoverCourseFolders, loadFolderTree, ownedCourseFolderIds,
} from './courseFolders.js';
import { withTransaction } from '../lib/transaction.js';
import { STORED_DOC_COLUMNS, removeStorageObjects, storageObjectsOf } from '../documents/documentStorage.js';

const STANDARD_FOLDER_TYPES = new Set(['course', 'rag_sources', 'data', 'uploads']);
const BANNER_BUCKET = 'docs_general';

// Dagboeknotities van deze cursus: via course_id, en oudere projectnotities via
// de groep of het gespreksmoment in source_ref.
const JOURNAL_OF_COURSE = `(
  course_id = $1
  OR (source_ref LIKE 'group_evaluate:%' AND split_part(source_ref, ':', 2) IN (
    SELECT pg.id::text FROM project_groups pg JOIN projects p ON p.id = pg.project_id WHERE p.course_id = $1))
  OR (source_ref LIKE 'group_thread_checkpoint:%' AND split_part(source_ref, ':', 2) IN (
    SELECT cp.id::text FROM group_checkpoints cp
      JOIN project_groups pg ON pg.id = cp.group_id
      JOIN projects p ON p.id = pg.project_id WHERE p.course_id = $1))
)`;

// Documenten van de cursus: in de eigen mappen, of zonder map maar wel van een
// website, project of cursusinfo van deze cursus.
const DOCUMENTS_OF_COURSE = `(
  folder_id = ANY($2::uuid[])
  OR (folder_id IS NULL AND (
    web_source_id IN (SELECT id FROM web_sources WHERE course_id = $1)
    OR id IN (SELECT document_id FROM course_info_documents WHERE course_id = $1)
    OR id IN (SELECT pd.document_ref_id FROM project_documents pd JOIN projects p ON p.id = pd.project_id WHERE p.course_id = $1)))
)`;

/** Tellingen per soort (alleen aantallen; voor de bevestiging door de beheerder). */
export async function countCourseData(client, course, folderIds, folders) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const extra = folderIds.filter((id) => !STANDARD_FOLDER_TYPES.has(byId.get(id)?.folder_type));
  const { rows } = await client.query(
    `SELECT
       (SELECT count(*) FROM course_members WHERE course_id = $1)::int AS members,
       (SELECT count(*) FROM projects WHERE course_id = $1)::int AS projects,
       (SELECT count(*) FROM student_project_sessions s JOIN projects p ON p.id = s.project_id WHERE p.course_id = $1)::int AS sessions,
       (SELECT count(*) FROM learning_journal_entries WHERE ${JOURNAL_OF_COURSE})::int AS journal_entries,
       (SELECT count(*) FROM conversations WHERE course_id = $1)::int AS conversations,
       (SELECT count(*) FROM quiz_attempts WHERE course_id = $1)::int AS quiz_attempts,
       (SELECT count(*) FROM concepts WHERE course_id = $1)::int AS concepts,
       (SELECT count(*) FROM documents WHERE ${DOCUMENTS_OF_COURSE})::int AS documents`,
    [course.id, folderIds],
  );
  return { ...rows[0], extra_folders: extra.length };
}

/** Iets dat alleen met "Verwijder cursus + alle data" weg mag. */
export const hasCourseData = (counts) => Object.values(counts).some((n) => n > 0);

/**
 * Verwijdert de cursus met alles eraan, binnen de transactie van de aanroeper.
 * Geeft de opslagobjecten terug die na de COMMIT weg kunnen.
 */
export async function purgeCourse(client, course, folderIds) {
  const id = course.id;
  const banner = await client.query('SELECT banner_path FROM course_info WHERE course_id = $1 AND banner_path IS NOT NULL', [id]);

  await client.query(`DELETE FROM learning_journal_entries WHERE ${JOURNAL_OF_COURSE}`, [id]);
  await client.query('DELETE FROM conversations WHERE course_id = $1', [id]);
  await client.query('DELETE FROM quiz_attempts WHERE course_id = $1', [id]);
  const docs = await client.query(
    `DELETE FROM documents WHERE ${DOCUMENTS_OF_COURSE} RETURNING ${STORED_DOC_COLUMNS}`,
    [id, folderIds],
  );
  await client.query('DELETE FROM projects WHERE course_id = $1', [id]);
  await client.query(
    'DELETE FROM concepts WHERE course_id = $1 OR (course_id IS NULL AND $2 = ANY(key_points))',
    [id, `course_id:${id}`],
  );
  await client.query("DELETE FROM chatbot_prompts WHERE name LIKE '\\_\\_%' AND position($1 in name) > 0", [id]);
  await client.query(
    `UPDATE access_requests
        SET wished_course_ids = array_remove(wished_course_ids, $1::uuid),
            granted_course_ids = array_remove(granted_course_ids, $1::uuid)
      WHERE $1::uuid = ANY(wished_course_ids) OR $1::uuid = ANY(granted_course_ids)`,
    [id],
  );
  await client.query('DELETE FROM document_folders WHERE id = ANY($1::uuid[])', [folderIds]);
  const gone = await client.query('DELETE FROM courses WHERE id = $1', [id]);
  if (gone.rowCount !== 1) throw new Error('Cursus-rij niet verwijderd (onverwachte rowCount)');

  return [
    ...storageObjectsOf(docs.rows),
    ...banner.rows.map((r) => ({ bucket: BANNER_BUCKET, path: r.banner_path })),
  ];
}

/**
 * Ruimt op wat een eerder verwijderde cursus met deze naam liet staan (van vóór
 * 2026-12-16), zodat de naam vrij is. Gooit { status, message } als er een map met
 * deze naam is die niet duidelijk een restant is.
 */
export async function clearLeftoversOfName(client, name) {
  const tree = await loadFolderTree(client);
  const { ids, shell, blockedBy } = leftoverCourseFolders({ name, ...tree });
  const inUse = { status: 409, message: `Er is al een map met de naam "${name}" die nog wordt gebruikt. Kies een andere naam of ruim die map eerst op.` };
  if (blockedBy) throw inUse;
  if (!ids.length) return [];
  const { rows: [use] } = await client.query(
    `SELECT count(*)::int AS docs,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM project_documents pd JOIN projects p ON p.id = pd.project_id
                                         WHERE pd.document_ref_id = d.id AND p.course_id IS NOT NULL)
                                OR EXISTS (SELECT 1 FROM course_info_documents ci WHERE ci.document_id = d.id)
                                OR EXISTS (SELECT 1 FROM concept_evidence e JOIN concepts c ON c.id = e.concept_id
                                         WHERE e.document_id = d.id AND c.course_id IS NOT NULL)
                                OR d.web_source_id IS NOT NULL)::int AS linked
       FROM documents d WHERE d.folder_id = ANY($1::uuid[])`,
    [ids],
  );
  // Een map die geen cursusmap is, kan iemand zelf hebben gemaakt: alleen weg als hij leeg is.
  if (use.linked > 0 || (shell && shell.folder_type !== 'course' && use.docs > 0)) throw inUse;
  const docs = await client.query(
    `DELETE FROM documents WHERE folder_id = ANY($1::uuid[]) RETURNING ${STORED_DOC_COLUMNS}`, [ids],
  );
  await client.query('DELETE FROM document_folders WHERE id = ANY($1::uuid[])', [ids]);
  console.log(`[course-cleanup] restanten van een verwijderde cursus opgeruimd: ${ids.length} mappen, ${docs.rowCount} bestanden`);
  return storageObjectsOf(docs.rows);
}

/** Maakt de naam vrij voor een nieuwe cursus (transactie, daarna de opslag). */
export async function freeCourseName({ pgPool, supabaseAdmin, name }) {
  const objects = await withTransaction(pgPool, async (client) => {
    // Dubbelklik: de mappen van een cursus die net wordt aangemaakt zijn geen restant.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`course-name:${name}`]);
    const taken = await client.query('SELECT 1 FROM courses WHERE name = $1', [name]);
    if (taken.rows.length) throw { status: 409, message: `Er bestaat al een cursus met de naam "${name}"` };
    return clearLeftoversOfName(client, name);
  });
  await removeStorageObjects({ supabaseAdmin, pgPool }, objects);
}

/**
 * DELETE /api/admin/courses/:id — alleen beheerders.
 *   ?preview=true  alleen de tellingen.
 *   ?cascade=true  ook als er nog gegevens aan hangen (zonder: 409 met tellingen).
 */
export function registerCourseRemovalRoutes(app, { supabaseAdmin, pgPool, resolveAdminUser, removeCoursePhotos, onRemoved }) {
  app.delete('/api/admin/courses/:id', async (req, res) => {
    if (!supabaseAdmin) return res.status(503).json({ error: 'Admin client not available — SUPABASE_SERVICE_ROLE_KEY missing' });
    const r = await resolveAdminUser(req);
    if (r.error) return res.status(r.error.status).json(r.error.body);
    if (!r.isAdmin) return res.status(403).json({ error: 'Alleen admins kunnen cursussen verwijderen' });
    if (!pgPool) return res.status(503).json({ error: 'Direct DB-verbinding (SUPABASE_DB_URL) niet beschikbaar voor transactionele delete' });

    const flag = (v) => v === 'true' || v === '1';
    let outcome;
    try {
      outcome = await withTransaction(pgPool, async (client) => {
        const course = (await client.query('SELECT id, name FROM courses WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
        if (!course) return { status: 404, body: { error: 'Cursus niet gevonden' } };
        const tree = await loadFolderTree(client);
        const folderIds = ownedCourseFolderIds({ course, ...tree });
        const counts = await countCourseData(client, course, folderIds, tree.folders);
        if (flag(req.query?.preview)) return { status: 200, body: { ok: true, preview: true, course, counts } };
        if (hasCourseData(counts) && !flag(req.query?.cascade)) {
          return {
            status: 409,
            body: { error: `Cursus "${course.name}" is niet leeg. Gebruik "Verwijder cursus + alle data", of deactiveer de cursus.`, counts },
          };
        }
        return { course, counts, objects: await purgeCourse(client, course, folderIds) };
      });
    } catch (err) {
      console.error('[admin/courses DELETE] mislukt, niets verwijderd:', err);
      return res.status(500).json({ error: err?.message || 'Internal server error' });
    }
    if (outcome.body) return res.status(outcome.status).json(outcome.body);

    const { course, counts, objects } = outcome;
    onRemoved?.(course.id);
    const storageFailed = await removeStorageObjects({ supabaseAdmin, pgPool }, objects);
    await Promise.resolve(removeCoursePhotos(supabaseAdmin, course.id))
      .catch((e) => console.warn(`[admin/courses DELETE] foto's van beeldoefeningen niet opgeruimd (${course.id}):`, e.message));
    console.log(`[admin/courses DELETE] cursus ${course.id} verwijderd`, { ...counts, storageFailed });
    return res.json({ ok: true, id: course.id, deleted: counts, storageFailed });
  });
}
