// Een bestand vervangen of opnieuw inlezen (server/documents/documentReader.js) en
// het bewijs van begrippen dat meeverhuist (server/concepts/evidenceRelink.js), 2026-12-16.
import { describe, it, expect, vi } from 'vitest';
import { matchEvidence } from '../concepts/evidenceRelink.js';
import { createDocumentReader } from '../documents/documentReader.js';
import { registerCourseFilesRoutes } from '../documents/courseFiles.js';

const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((r) => setTimeout(r, 0)); };

describe('bewijs terugvinden in nieuwe fragmenten', () => {
  const variance = 'De variantie is het gemiddelde van de gekwadrateerde afwijkingen van het gemiddelde.';
  const median = 'De mediaan is de middelste waarde als je alle waarden op volgorde zet.';

  it('vindt een passage terug als de fragmentgrenzen schuiven of de opmaak verandert', () => {
    const chunks = [{ id: 'n1', content: 'Welkom bij week 3.' }, { id: 'n2', content: `Inleiding. ${variance.toUpperCase()}\n\n Daarna volgt een oefening over spreiding.` }];
    expect(matchEvidence([{ id: 'e', snippet: variance }], chunks)[0].chunk.id).toBe('n2');
  });

  it('laat het bewijs vervallen als de passage weg is', () => {
    expect(matchEvidence([{ id: 'e', snippet: variance }], [{ id: 'n', content: median }])[0].chunk).toBeNull();
    expect(matchEvidence([{ id: 'e', snippet: '' }], [{ id: 'n', content: median }])[0].chunk).toBeNull();
    expect(matchEvidence([{ id: 'e', snippet: variance }], [])[0].chunk).toBeNull();
  });

  it('werkt ook voor talen zonder spaties', () => {
    const zh = '方差是每个数据与平均数之差的平方值的平均数用来衡量数据的离散程度';
    expect(matchEvidence([{ id: 'e', snippet: zh }], [{ id: 'n', content: `第三周。${zh}。` }])[0].chunk.id).toBe('n');
  });
});

describe('nieuwe versie', () => {
  const oldDoc = { id: 'd', title: 'week1.pdf', filename: 'week1.pdf', file_path: 'f/old.pdf', file_type: 'pdf', bucket: 'rag_sources', processing_status: 'completed' };
  const file = { filename: 'week1-nieuw.pdf', title: 'week1-nieuw.pdf', file_path: 'f/new.pdf', file_type: 'pdf', file_size: 3, mime_type: 'application/pdf' };

  function setup(process, { updated = 1, relinkFails = false } = {}) {
    const log = [];
    const pgPool = {
      connect: async () => ({ query: pgPool.query, release() {} }),
      query: vi.fn(async (sql, params) => {
        if (/^UPDATE documents/.test(sql.trim())) { log.push(`SWITCH ${params[3]}`); return { rows: [], rowCount: updated }; }
        if (/FROM concept_evidence/.test(sql)) {
          if (relinkFails) throw new Error('verbinding weg');
          return { rows: [{ id: 'e1', concept_id: 'c1', course_id: 'C', snippet: 'een passage die in de nieuwe versie is geschrapt', name: 'Bias' }] };
        }
        return { rows: [], rowCount: 0 };
      }),
    };
    const supabaseAdmin = {
      from: () => ({ update: ({ processing_status: s }) => ({ eq: async () => { log.push(`STATUS ${s}`); } }) }),
      storage: { from: () => ({ remove: async (paths) => { log.push(`REMOVE ${paths}`); return { error: null }; } }) },
    };
    const processRagDocumentById = vi.fn(async (...args) => { log.push('READ'); await process(...args); await args[2]?.beforeCommit(pgPool); });
    const recordDocMutation = vi.fn();
    const reader = createDocumentReader({ supabaseAdmin, pgPool, processRagDocumentById, recordDocMutation, isRetryable: () => false });
    return { reader, log, processRagDocumentById, recordDocMutation };
  }

  it('wisselt pas van bestand na het inlezen, en noemt begrippen die er niet meer in staan', async () => {
    const { reader, log, processRagDocumentById, recordDocMutation } = setup(async () => {});
    expect(reader.enqueueVersion({ oldDoc, file, courseId: 'C' })).toBe(true);
    expect(reader.enqueueVersion({ oldDoc, file, courseId: 'C' })).toBe(false); // loopt al
    await settle();
    expect(processRagDocumentById).toHaveBeenCalledWith('d', 'nl', expect.objectContaining(file));
    expect(log).toEqual(['READ', 'SWITCH f/new.pdf', 'REMOVE f/old.pdf']);
    expect(reader.resultOf('d', 'C')).toEqual({ kind: 'version', ok: true, concepts: [{ id: 'c1', name: 'Bias' }] });
    expect(reader.resultOf('d', 'andere cursus').concepts).toEqual([]);
    expect(recordDocMutation).toHaveBeenCalledWith('C');
  });

  it('laat de oude versie in gebruik als de nieuwe niet te lezen is', async () => {
    const { reader, log } = setup(async () => { throw new Error('gescande pdf'); });
    reader.enqueueVersion({ oldDoc, file, courseId: 'C' });
    await settle();
    expect(log).toEqual(['READ', 'STATUS completed', 'REMOVE f/new.pdf']);
    expect(reader.resultOf('d', 'C')).toEqual({ kind: 'version', ok: false, concepts: [] });
  });

  it('laat het oude bestand staan als het document intussen is gewijzigd', async () => {
    const { reader, log } = setup(async () => {}, { updated: 0 });
    reader.enqueueVersion({ oldDoc, file, courseId: 'C' });
    await settle();
    expect(log).toEqual(['READ', 'SWITCH f/new.pdf', 'STATUS completed', 'REMOVE f/new.pdf']);
  });

  it('gewoon opnieuw inlezen gebruikt het huidige bestand; een fout zet de status op mislukt', async () => {
    const { reader, log, processRagDocumentById } = setup(async () => { throw new Error('kapot'); });
    reader.enqueue('d');
    await settle();
    expect(processRagDocumentById).toHaveBeenCalledWith('d', 'nl', undefined);
    expect(log).toEqual(['READ', 'STATUS failed']);
  });

  it('een bestand waarvan een route de plek wijzigt, kan intussen geen nieuwe versie krijgen', async () => {
    const { reader } = setup(async () => {});
    const release = reader.hold('d');
    expect(reader.hold('d')).toBeNull();
    expect(reader.isBusy('d')).toBe(true);
    release();
    reader.enqueueVersion({ oldDoc, file, courseId: 'C' });
    expect(reader.hold('d')).toBeNull(); // wordt ingelezen
    await settle();
    expect(reader.isBusy('d')).toBe(false);
  });

  it('meteen wisselen ruimt de nieuwe upload op als het document intussen is gewijzigd', async () => {
    const { reader, log } = setup(async () => {}, { updated: 0 });
    await expect(reader.replaceFile({ oldDoc, file })).rejects.toThrow(/intussen/);
    expect(log).toEqual(['SWITCH f/new.pdf', 'REMOVE f/new.pdf']);
  });

  it('vraagt om opnieuw inlezen als het bewijs niet kon worden bijgewerkt', async () => {
    const { reader, log } = setup(async () => {}, { relinkFails: true });
    reader.enqueueVersion({ oldDoc, file, courseId: 'C' });
    await settle();
    expect(log.at(-1)).toBe('STATUS failed');
    expect(log).not.toContain('REMOVE f/new.pdf');
  });
});

describe('de route voor een nieuwe versie', () => {
  function setup({ doc = {}, staff = true, projectRefs = [] } = {}) {
    const rows = {
      course_folder_assignments: [{ folder_id: 'F' }],
      document_folders: [{ id: 'F', name: 'Map', folder_type: 'general', parent_folder_id: null, is_root: false }, { id: 'X', name: 'Andere cursus', parent_folder_id: null }],
      documents: [{ id: 'd', title: 'a.pdf', filename: 'a.pdf', file_path: 'F/a.pdf', file_type: 'pdf', folder_id: 'F', bucket: 'docs_general', purpose: 'shared', processing_status: 'completed', ...doc }],
      project_documents: projectRefs,
    };
    const uploads = [];
    const from = (table) => {
      const b = { then: (ok) => ok({ data: rows[table] || [], error: null }), maybeSingle: async () => ({ data: (rows[table] || [])[0] || null }) };
      for (const m of ['select', 'eq', 'limit', 'update', 'upsert', 'insert', 'in', 'order']) b[m] = () => b;
      return b;
    };
    const pgPool = { query: vi.fn(async () => ({ rows: [], rowCount: 1 })) };
    const supabaseAdmin = { from, storage: { from: (bucket) => ({ upload: async (p) => { uploads.push(`${bucket}/${p}`); return { error: null }; }, remove: async () => ({ error: null }) }) } };
    const routes = {};
    const app = new Proxy({}, { get: (_t, method) => (p, ...h) => { routes[`${String(method)} ${p}`] = h.at(-1); } });
    registerCourseFilesRoutes(app, {
      supabaseAdmin, pgPool,
      requireAuthUser: async () => ({ user: { id: 'u' }, profile: {} }),
      isStaffForCourse: async () => staff,
      processRagDocumentById: async () => {},
      getFileMimeType: () => 'application/pdf',
    });
    const post = async (filename = 'b.pdf') => {
      const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
      await routes['post /api/admin/course-files/:courseId/documents/:docId/version'](
        { params: { courseId: 'C', docId: 'd' }, body: { filename, data: Buffer.from('nieuw').toString('base64') } }, res,
      );
      return res;
    };
    const switched = () => pgPool.query.mock.calls.find(([sql]) => sql.trim().startsWith('UPDATE documents'))?.[1];
    return { post, uploads, switched };
  }

  it('weigert wie geen docent is en een bestand uit een andere cursus', async () => {
    for (const [opts, code] of [[{ staff: false }, 403], [{ doc: { folder_id: 'X' } }, 404]]) {
      const { post, uploads, switched } = setup(opts);
      expect((await post()).code).toBe(code);
      expect(uploads).toEqual([]);
      expect(switched()).toBeUndefined();
    }
  });

  it('weigert projectbestanden, webpagina\'s en bestanden zonder plek in de opslag', async () => {
    for (const opts of [{ projectRefs: [{ id: 'p' }] }, { doc: { file_type: 'web' } }, { doc: { file_path: null } }]) {
      const { post, uploads } = setup(opts);
      expect((await post()).body.code).toBe('noVersion');
      expect(uploads).toEqual([]);
    }
  });

  it('gedeeld bestand: nieuwe upload in dezelfde opslag', async () => {
    const { post, uploads, switched } = setup();
    expect((await post()).body).toEqual({ documentId: 'd', processing: false });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatch(/^docs_general\/F\/.*b\.pdf$/);
    expect(switched()[1]).toBe('b.pdf');
  });

  it('"alleen docenten" komt nooit in de open opslag', async () => {
    const { post, uploads, switched } = setup({ doc: { purpose: 'teacher_only', bucket: 'documents', file_path: '' } });
    expect((await post()).code).toBe(200);
    expect(uploads).toEqual([]);
    expect(switched()[7].toString()).toBe('nieuw');
  });
});
