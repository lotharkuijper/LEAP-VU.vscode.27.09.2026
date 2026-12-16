// Restanten van cursussen die vóór 2026-12-16 zijn verwijderd (alleen beheerders).
// Verwijderen ruimt sindsdien zelf alles op (courseRemoval.js); dit is voor wat er
// nog stond. De beheerder ziet eerst de aantallen en kiest per soort.
// Mag weg als productie is opgeruimd, samen met clearLeftoversOfName.
//
// Alleen geteld, nooit verwijderd: dagboeknotities zonder cursus (die kan een
// student ook zelf buiten een cursus hebben geschreven) en gedeelde begrippen.

import { loadFolderTree, orphanCourseFolders } from './courseFolders.js';
import { withTransaction } from '../lib/transaction.js';
import { STORED_DOC_COLUMNS, removeStorageObjects, storageObjectsOf } from '../documents/documentStorage.js';

export const LEFTOVER_KINDS = ['files', 'concepts', 'conversations', 'quizAttempts', 'settings'];

// Alleen een begrip met het merkteken van een cursus die niet meer bestaat. Een
// begrip zonder merkteken is bewust gedeeld (quizSourcesLogic.ts toont het bij
// elke cursus); dat en alles waar een cursus iets aan koppelde, blijft.
const HAS_MARKER = "EXISTS (SELECT 1 FROM unnest(concepts.key_points) kp WHERE kp LIKE 'course_id:%')";
const LOOSE_CONCEPT = `course_id IS NULL AND ${HAS_MARKER}
  AND NOT EXISTS (SELECT 1 FROM courses c WHERE 'course_id:' || c.id::text = ANY(concepts.key_points))
  AND NOT EXISTS (SELECT 1 FROM concept_evidence x WHERE x.concept_id = concepts.id AND x.course_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM concept_rag_sources x WHERE x.concept_id = concepts.id AND x.course_id IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM concept_itembank_sections x WHERE x.concept_id = concepts.id AND x.course_id IS NOT NULL)`;
// Alleen sleutels waarvan zeker is dat er een cursus-id in staat (server/lib/keyValue.js).
const LOOSE_SETTING = `name ~ '^__(chat_prompt|doc_mutation|rag_settings|concepts_regen(_merge_dismissed|_removed)?)_[0-9a-f-]{36}__$'
  AND substring(name from '([0-9a-f-]{36})__$') NOT IN (SELECT id::text FROM courses)`;
const IN_USE = `(EXISTS (SELECT 1 FROM project_documents pd JOIN projects p ON p.id = pd.project_id
                  WHERE pd.document_ref_id = d.id AND p.course_id IS NOT NULL)
  OR EXISTS (SELECT 1 FROM course_info_documents ci WHERE ci.document_id = d.id)
  OR EXISTS (SELECT 1 FROM concept_evidence e JOIN concepts c ON c.id = e.concept_id
              WHERE e.document_id = d.id AND c.course_id IS NOT NULL)
  OR d.web_source_id IS NOT NULL)`;

/** Mappen zonder cursus; een boom met een bestand dat nog ergens wordt gebruikt, blijft helemaal staan. */
async function looseFolderIds(client) {
  const trees = orphanCourseFolders(await loadFolderTree(client));
  if (!trees.length) return [];
  const { rows } = await client.query(
    `SELECT DISTINCT d.folder_id FROM documents d WHERE d.folder_id = ANY($1::uuid[]) AND ${IN_USE}`, [trees.flat()],
  );
  const used = new Set(rows.map((r) => r.folder_id));
  return trees.filter((ids) => !ids.some((id) => used.has(id))).flat();
}

async function countLeftovers(client) {
  const folderIds = await looseFolderIds(client);
  const { rows: [counts] } = await client.query(
    `SELECT
       (SELECT count(*) FROM documents WHERE folder_id = ANY($1::uuid[]))::int AS files,
       (SELECT count(*) FROM concepts WHERE ${LOOSE_CONCEPT})::int AS concepts,
       (SELECT count(*) FROM concepts WHERE course_id IS NULL AND NOT (${LOOSE_CONCEPT}))::int AS "sharedConcepts",
       (SELECT count(*) FROM conversations WHERE course_id IS NULL)::int AS conversations,
       (SELECT count(*) FROM quiz_attempts WHERE course_id IS NULL)::int AS "quizAttempts",
       (SELECT count(*) FROM chatbot_prompts WHERE ${LOOSE_SETTING})::int AS settings,
       (SELECT count(*) FROM learning_journal_entries WHERE course_id IS NULL)::int AS "journalEntries"`,
    [folderIds],
  );
  const folders = await client.query('SELECT name FROM document_folders WHERE id = ANY($1::uuid[]) ORDER BY name LIMIT 100', [folderIds]);
  const concepts = await client.query(`SELECT name FROM concepts WHERE ${LOOSE_CONCEPT} ORDER BY name LIMIT 100`);
  return {
    ...counts,
    folders: folderIds.length,
    folderNames: folders.rows.map((r) => r.name),
    conceptNames: concepts.rows.map((r) => r.name),
  };
}

async function removeLeftovers(client, kinds) {
  const removed = {};
  let objects = [];
  const run = async (kind, sql, params = []) => { removed[kind] = (await client.query(sql, params)).rowCount; };
  if (kinds.includes('files')) {
    const ids = await looseFolderIds(client);
    const docs = await client.query(`DELETE FROM documents WHERE folder_id = ANY($1::uuid[]) RETURNING ${STORED_DOC_COLUMNS}`, [ids]);
    objects = storageObjectsOf(docs.rows);
    removed.files = docs.rowCount;
    await run('folders', 'DELETE FROM document_folders WHERE id = ANY($1::uuid[])', [ids]);
  }
  if (kinds.includes('concepts')) await run('concepts', `DELETE FROM concepts WHERE ${LOOSE_CONCEPT}`);
  if (kinds.includes('conversations')) await run('conversations', 'DELETE FROM conversations WHERE course_id IS NULL');
  if (kinds.includes('quizAttempts')) await run('quizAttempts', 'DELETE FROM quiz_attempts WHERE course_id IS NULL');
  if (kinds.includes('settings')) await run('settings', `DELETE FROM chatbot_prompts WHERE ${LOOSE_SETTING}`);
  return { removed, objects };
}

export function registerCourseLeftoverRoutes(app, { supabaseAdmin, pgPool, resolveAdminUser }) {
  async function admin(req, res) {
    const r = await resolveAdminUser(req);
    if (r.error) { res.status(r.error.status).json(r.error.body); return false; }
    if (!r.isAdmin) { res.status(403).json({ error: 'Alleen admins kunnen restanten opruimen' }); return false; }
    if (!pgPool) { res.status(503).json({ error: 'DB niet beschikbaar' }); return false; }
    return true;
  }
  const failed = (res, err) => {
    console.error('[course-leftovers] mislukt, niets verwijderd:', err);
    return res.status(500).json({ error: 'Internal server error' });
  };

  app.get('/api/admin/course-leftovers', async (req, res) => {
    if (!(await admin(req, res))) return undefined;
    try {
      return res.json(await withTransaction(pgPool, countLeftovers));
    } catch (err) {
      return failed(res, err);
    }
  });

  // Body { kinds }: welke soorten weg mogen (LEFTOVER_KINDS).
  app.post('/api/admin/course-leftovers/clean', async (req, res) => {
    if (!(await admin(req, res))) return undefined;
    const kinds = LEFTOVER_KINDS.filter((k) => Array.isArray(req.body?.kinds) && req.body.kinds.includes(k));
    if (!kinds.length) return res.status(400).json({ error: 'Kies wat je wilt opruimen' });
    try {
      const { removed, objects } = await withTransaction(pgPool, (client) => removeLeftovers(client, kinds));
      const storageFailed = await removeStorageObjects({ supabaseAdmin, pgPool }, objects);
      console.log('[course-leftovers] opgeruimd', { ...removed, storageFailed });
      return res.json({ ok: true, removed });
    } catch (err) {
      return failed(res, err);
    }
  });
}
