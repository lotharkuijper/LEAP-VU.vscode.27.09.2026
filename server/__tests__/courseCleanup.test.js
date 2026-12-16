// Cursus verwijderen zonder sporen en cursusmateriaal leegmaken
// (server/courses/courseFolders.js, courseRemoval.js, courseReset.js; 2026-12-16).
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { leftoverCourseFolders, orphanCourseFolders, ownedCourseFolderIds } from '../courses/courseFolders.js';
import { registerCourseLeftoverRoutes } from '../courses/courseLeftovers.js';
import { removeStorageObjects, storageObjectsOf } from '../documents/documentStorage.js';
import { clearLeftoversOfName, freeCourseName, registerCourseRemovalRoutes } from '../courses/courseRemoval.js';
import { materialFolderIds, registerCourseResetRoutes } from '../courses/courseReset.js';
import { functionSource } from './helpers/serverSource.js';

const f = (id, name, parent, type, extra = {}) => ({ id, name, parent_folder_id: parent, folder_type: type, is_root: false, ...extra });
const folders = [
  f('root', 'ROOT', null, 'general', { is_root: true }),
  f('a', 'Stats', 'root', 'course'),
  f('a-rag', 'RAG', 'a', 'rag_sources'),
  f('a-data', 'Projectdata', 'a', 'data'),
  f('a-project', 'Project 1', 'a-data', 'data'),
  f('a-shared', 'Gedeeld met studenten', null, 'general'), // zonder ouder: viel vroeger buiten het opruimen
  f('b', 'Bio', 'root', 'course'),
  f('b-rag', 'RAG', 'b', 'rag_sources'),
];
const link = (course_id, folder_id) => ({ course_id, folder_id });
const assignments = [link('A', 'a-rag'), link('A', 'a-data'), link('A', 'a-shared'), link('B', 'b-rag')];
const A = { id: 'A', name: 'Stats' };
const courses = [A, { id: 'B', name: 'Bio' }];

describe('welke mappen zijn van de cursus', () => {
  it('neemt de hele cursusmap en mappen zonder ouder, nooit de root of een andere cursus', () => {
    expect(ownedCourseFolderIds({ course: A, courses, folders, assignments }).sort()).toEqual(['a', 'a-data', 'a-project', 'a-rag', 'a-shared']);
  });

  it('vindt de cursusmap ook als de naam niet meer klopt', () => {
    expect(ownedCourseFolderIds({ course: { id: 'A', name: 'Andere naam' }, courses, folders, assignments })).toContain('a');
  });

  it('laat een map die ook bij een andere cursus hoort staan, met de mappen erboven', () => {
    const ids = ownedCourseFolderIds({ course: A, courses, folders, assignments: [...assignments, link('B', 'a-rag')] });
    expect(ids).not.toContain('a-rag');
    expect(ids).not.toContain('a'); // zou a-rag meenemen (ON DELETE CASCADE)
    expect(ids).toContain('a-shared');
  });

  it('blijft af van andermans cursusmap waar een eigen map in staat', () => {
    const mixed = [...folders, f('a-stray', 'Los', 'b', 'rag_sources'), f('a-stray-sub', 'Sub', 'a-stray', 'general'), f('b-extra', 'Extra', 'b', 'general')];
    const scope = (over) => ownedCourseFolderIds({ course: A, courses, folders: mixed, assignments: [...assignments, link('A', 'a-stray')], ...over });
    const expected = ['a', 'a-data', 'a-project', 'a-rag', 'a-shared', 'a-stray', 'a-stray-sub'];
    expect(scope().sort()).toEqual(expected);
    // Cursus B zonder één koppeling: de mapnaam beschermt haar.
    expect(scope({ assignments: [link('A', 'a-rag'), link('A', 'a-data'), link('A', 'a-shared'), link('A', 'a-stray')] }).sort()).toEqual(expected);
    // Mapnaam van B klopt niet meer: haar koppelingen beschermen de map.
    expect(scope({ courses: [A, { id: 'B', name: 'Biologie' }] }).sort()).toEqual(expected);
  });

  it('een cursusmap van een ander die in een eigen map staat, blijft met de mappen erboven', () => {
    const nested = [...folders, f('c', 'Chemie', 'a-rag', 'course'), f('c-x', 'X', 'c', 'general')];
    const ids = ownedCourseFolderIds({ course: A, courses: [...courses, { id: 'C', name: 'Chemie' }], folders: nested, assignments });
    for (const id of ['c', 'c-x', 'a-rag', 'a']) expect(ids).not.toContain(id);
  });

  it('leegmaken laat projectbestanden staan', () => {
    expect(materialFolderIds({ course: A, courses, folders, assignments }).sort()).toEqual(['a', 'a-rag', 'a-shared']);
  });
});

describe('restanten van een eerder verwijderde cursus', () => {
  it('ruimt de oude cursusmap en de losse RAG-map op', () => {
    const withRag = [...folders, f('old-rag', 'RAG - Stats', null, 'rag_sources')];
    const { ids, blockedBy } = leftoverCourseFolders({ name: 'Stats', folders: withRag, assignments: [link('B', 'b-rag')] });
    expect(blockedBy).toBeNull();
    expect(ids.sort()).toEqual(['a', 'a-data', 'a-project', 'a-rag', 'old-rag']);
  });

  it('blijft af van een map die nog in gebruik is', async () => {
    expect(leftoverCourseFolders({ name: 'Stats', folders, assignments }).blockedBy?.id).toBe('a');
    const query = vi.fn(async (sql) => ({ rows: /document_folders/.test(sql) ? folders : assignments }));
    await expect(clearLeftoversOfName({ query }, 'Stats')).rejects.toMatchObject({ status: 409 });
    expect(query.mock.calls.some(([sql]) => /DELETE/.test(sql))).toBe(false);
  });

  it('gooit een zelfgemaakte map met bestanden niet weg', async () => {
    const own = [folders[0], f('x', 'Archief', 'root', 'general')];
    const query = vi.fn(async (sql) => ({
      rows: /FROM document_folders/.test(sql) ? own : /FROM course_folder_assignments/.test(sql) ? [] : [{ docs: 2, linked: 0 }],
    }));
    await expect(clearLeftoversOfName({ query }, 'Archief')).rejects.toMatchObject({ status: 409 });
  });
});

describe('restanten opruimen (beheer)', () => {
  it('vindt alleen mappen waar geen cursus meer bij hoort', () => {
    const all = [...folders,
      f('old', 'Oude cursus', 'root', 'course'), f('old-rag', 'RAG', 'old', 'rag_sources'),
      f('lone', 'Gedeeld met studenten', null, 'general', { description: 'Gedeeld — purpose:shared' }),
      f('mine', 'Eigen map', null, 'general'), f('rag-live', 'RAG - Stats', null, 'rag_sources'), f('rag-old', 'RAG - Weg', null, 'rag_sources')];
    const trees = orphanCourseFolders({ folders: all, assignments, courses });
    expect(trees.map((t) => t.sort())).toEqual([['old', 'old-rag'], ['lone'], ['rag-old']]);
    // Nog één koppeling in de boom: alles blijft.
    expect(orphanCourseFolders({ folders: all, assignments: [...assignments, link('B', 'old-rag')], courses }).flat()).not.toContain('old');
  });

  async function call(method, { isAdmin = true, body = {} } = {}) {
    const sql = [];
    const query = async (text) => { sql.push(text.trim()); return { rows: /count\(\*\)/.test(text) ? [{ concepts: 3 }] : [], rowCount: 3 }; };
    const routes = {};
    registerCourseLeftoverRoutes({ get: (_p, h) => { routes.get = h; }, post: (_p, h) => { routes.post = h; } }, {
      supabaseAdmin: {}, pgPool: { connect: async () => ({ query, release() {} }), query }, resolveAdminUser: async () => ({ isAdmin }),
    });
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes[method]({ body }, res);
    return { res, sql, deletes: sql.filter((s) => /^DELETE/.test(s)) };
  }

  it('alleen een beheerder; tellen verwijdert niets', async () => {
    expect((await call('get', { isAdmin: false })).res.code).toBe(403);
    expect((await call('post', { isAdmin: false, body: { kinds: ['concepts'] } })).sql).toEqual([]);
    expect((await call('get')).deletes).toEqual([]);
  });

  it('verwijdert alleen de gekozen soort, en nooit dagboeknotities', async () => {
    expect((await call('post', { body: { kinds: ['learning_journal_entries', 'iets'] } })).res.code).toBe(400);
    const { deletes } = await call('post', { body: { kinds: ['concepts'] } });
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatch(/^DELETE FROM concepts WHERE course_id IS NULL/);
    const all = await call('post', { body: { kinds: ['files', 'concepts', 'conversations', 'quizAttempts', 'settings'] } });
    expect(all.deletes.join('\n')).not.toMatch(/learning_journal_entries/);
  });
});

describe('naam vrijmaken', () => {
  it('ruimt niets op als de cursus intussen bestaat (dubbelklik)', async () => {
    const query = vi.fn(async (sql) => ({ rows: /FROM courses WHERE name/.test(sql) ? [{}] : [] }));
    await expect(freeCourseName({ pgPool: { connect: async () => ({ query, release() {} }) }, supabaseAdmin: {}, name: 'Stats' })).rejects.toMatchObject({ status: 409 });
    expect(query.mock.calls.some(([sql]) => /DELETE/.test(sql))).toBe(false);
  });
});

describe('opslag', () => {
  it('neemt de pdf-weergave van Office-bestanden mee en slaat websites over', () => {
    const out = storageObjectsOf([
      { id: 'd1', filename: 'week 1.pptx', file_path: 'x/week 1.pptx', file_type: 'pptx', bucket: 'rag_sources' },
      { id: 'd2', filename: 'pagina', file_path: 'https://x.nl', file_type: 'web', bucket: 'rag_sources' },
      { id: 'd3', filename: 'geheim.docx', file_path: '', file_type: 'docx', bucket: 'documents' },
      { id: 'd4', filename: 'foto.png', file_path: 'B/foto.png', file_type: 'png', bucket: 'image_exercises' }, // geen cursusbestanden
    ]);
    expect(out.map((o) => o.path)).toEqual(['x/week 1.pptx', expect.stringMatching(/^__renditions__\/d1-/)]);
  });

  it('verwijdert geen pad dat nog bij een ander document hoort, en gooit niet bij een fout', async () => {
    const remove = vi.fn(async () => ({ error: null }));
    const supabaseAdmin = { storage: { from: () => ({ remove }) } };
    const pool = (query) => ({ supabaseAdmin, pgPool: { query } });
    await removeStorageObjects(pool(async () => ({ rows: [{ file_path: 'deel' }] })), [{ bucket: 'b', path: 'deel' }, { bucket: 'b', path: 'weg' }]);
    expect(remove).toHaveBeenCalledWith(['weg']);
    expect(await removeStorageObjects(pool(async () => { throw new Error('db weg'); }), [{ bucket: 'b', path: 'x' }])).toBe(1);
  });
});

describe('verwijderen laat niets achter', () => {
  it('elke tabel die bij een verwijderde cursus losraakt, wordt expliciet opgeruimd', () => {
    const dir = path.join(__dirname, '..', '..', 'supabase', 'migrations');
    const loose = new Set();
    for (const file of fs.readdirSync(dir).filter((n) => n.endsWith('.sql'))) {
      let table = null;
      for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
        const t = line.match(/(?:CREATE TABLE(?: IF NOT EXISTS)?|ALTER TABLE(?: ONLY)?)\s+(?:public\.)?(\w+)/i);
        if (t) table = t[1];
        if (/REFERENCES\s+(?:public\.)?courses\s*\(id\)\s+ON DELETE SET NULL/i.test(line)) loose.add(table);
      }
    }
    // Alleen de laatst gekozen cursus in het profiel mag gewoon leeg worden.
    loose.delete('profiles');
    expect(loose.size).toBeGreaterThanOrEqual(5);
    const purge = functionSource('purgeCourse');
    for (const table of loose) expect(purge, `${table} blijft achter na verwijderen`).toContain(`DELETE FROM ${table} `);
  });

  async function remove({ isAdmin = true, query = {}, counts = { members: 1 }, failOn = null } = {}) {
    const log = [];
    const client = {
      release: () => {},
      query: async (text) => {
        log.push(text.trim());
        if (failOn?.test(text)) throw new Error('db-fout');
        if (/^DELETE FROM documents/.test(text)) return { rows: [{ id: 'd', filename: 'a.pdf', file_path: 'a.pdf', file_type: 'pdf', bucket: 'rag_sources' }] };
        if (/^DELETE FROM courses/.test(text)) return { rows: [], rowCount: 1 };
        if (/^SELECT id, name FROM courses/.test(text)) return { rows: [A] };
        if (/FROM document_folders/.test(text)) return { rows: folders };
        if (/FROM course_folder_assignments/.test(text)) return { rows: assignments };
        if (/count\(\*\)/.test(text)) return { rows: [counts] };
        return { rows: [] };
      },
    };
    let handler;
    registerCourseRemovalRoutes({ delete: (_p, h) => { handler = h; } }, {
      supabaseAdmin: { storage: { from: () => ({ remove: async (paths) => { log.push(`STORAGE ${paths}`); return { error: null }; } }) } },
      pgPool: { connect: async () => client, query: client.query },
      resolveAdminUser: async () => ({ isAdmin }),
      removeCoursePhotos: async () => {},
    });
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ params: { id: 'A' }, query }, res);
    return { res, log, removed: log.filter((l) => /^(DELETE|UPDATE|STORAGE)/.test(l)) };
  }

  it('alleen een beheerder, en een voorbeeld verwijdert niets', async () => {
    const teacher = await remove({ isAdmin: false, query: { cascade: 'true' } });
    expect([teacher.res.code, teacher.log]).toEqual([403, []]);
    const preview = await remove({ query: { preview: 'true', cascade: 'true' } });
    expect(preview.res.body.preview).toBe(true);
    expect(preview.removed).toEqual([]);
  });

  it('weigert zonder "alle data" zodra er iets aan de cursus hangt', async () => {
    const refused = await remove();
    expect([refused.res.code, refused.removed]).toEqual([409, []]);
  });

  it('ruimt de opslag pas op na het vastleggen, en nooit als de database faalt', async () => {
    const { res, log } = await remove({ query: { cascade: 'true' } });
    expect(res.body.ok).toBe(true);
    expect(log.indexOf('STORAGE a.pdf')).toBeGreaterThan(log.indexOf('COMMIT'));
    const failed = await remove({ query: { cascade: 'true' }, failOn: /^DELETE FROM courses/ });
    expect(failed.res.code).toBe(500);
    expect(failed.log).toContain('ROLLBACK');
    expect(failed.removed).not.toContain('STORAGE a.pdf');
  });
});

describe('cursusmateriaal leegmaken (route)', () => {
  function setup({ staff = true, running = false } = {}) {
    const sql = [];
    const client = {
      release: vi.fn(),
      query: vi.fn(async (text) => {
        sql.push(text);
        if (/FROM courses/.test(text)) return { rows: [A] };
        if (/FROM document_folders/.test(text)) return { rows: folders };
        if (/FROM course_folder_assignments/.test(text)) return { rows: assignments };
        if (/count\(\*\)/.test(text)) return { rows: [{ files: 1, webSources: 0, webPages: 0, concepts: 2, units: 0 }] };
        return { rows: [], rowCount: 0 };
      }),
    };
    const routes = {};
    registerCourseResetRoutes({ get: (p, h) => { routes[`GET ${p}`] = h; }, post: (p, h) => { routes[`POST ${p}`] = h; } }, {
      supabaseAdmin: {}, pgPool: { connect: async () => client, query: client.query },
      requireAuthUser: async () => ({ user: { id: 'T' }, profile: {} }),
      isStaffForCourse: async () => staff,
      conceptSearchRunning: () => running,
    });
    const call = async (key, body = {}) => {
      const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
      await routes[key]({ params: { courseId: 'A' }, body }, res);
      return res;
    };
    return { call, sql };
  }
  const RESET = 'POST /api/admin/course-files/:courseId/reset';
  const deletes = (sql) => sql.filter((s) => /^DELETE/.test(s.trim()));

  it('alleen voor docenten van de cursus', async () => {
    const { call, sql } = setup({ staff: false });
    expect((await call(RESET, { confirmName: 'Stats' })).code).toBe(403);
    expect((await call('GET /api/admin/course-files/:courseId/reset-preview')).code).toBe(403);
    expect(sql).toEqual([]);
  });

  it('verwijdert niets bij een verkeerde naam of tijdens een begrippenzoektocht', async () => {
    const wrong = setup();
    expect((await wrong.call(RESET, { confirmName: 'Bio' })).body.code).toBe('confirmNameMismatch');
    expect(deletes(wrong.sql)).toEqual([]);
    const busy = setup({ running: true });
    expect((await busy.call(RESET, { confirmName: 'Stats' })).code).toBe(409);
    expect(deletes(busy.sql)).toEqual([]);
  });

  it('raakt leden, projecten en leerdata van studenten niet aan', async () => {
    const { call, sql } = setup();
    expect((await call(RESET, { confirmName: ' stats ' })).body.ok).toBe(true);
    const tables = deletes(sql).map((s) => s.match(/DELETE FROM (\w+)/)[1]);
    expect(tables.sort()).toEqual(['chatbot_prompts', 'concepts', 'course_units', 'documents', 'quiz_sources_mix', 'web_sources']);
  });

  it('telt nooit iets over studenten (privacy)', () => {
    const count = functionSource('countMaterial');
    for (const table of ['student_explanations', 'conversations', 'quiz_attempts', 'learning_journal_entries', 'course_members']) {
      expect(count).not.toContain(table);
    }
  });
});
