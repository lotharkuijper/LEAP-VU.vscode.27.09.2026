import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { allServerSource, routeSource } from './helpers/serverSource.js';
import { STUDENT_PERSONA_FIELDS } from '../projects/studentPersonaView.js';
import {
  isDataDocument, canBeKnowledge, knowledgeFieldsFrom, copyKnowledgeFields, filterKnowledgeIds,
  buildEvaluatorMaterial, buildProjectKnowledgeContext, knownByMap, splitByBudget,
  CHAT_WHOLE_DOCS_MAX_CHARS, EVALUATOR_TOTAL_MAX_CHARS,
} from '../projects/personaKnowledge.js';

// "Wat kent deze persona?" (2026-10-27). Per persona kiest de docent welke
// cursusbestanden en projectdocumenten de persona kent; nieuwe persona's kennen
// niets; databestanden zijn nooit kennis; studenten zien de keuze niet.

const root = path.resolve(__dirname, '..', '..');
// Alle servercode (de routes staan sinds de opsplitsing in domeinmodules). De
// tellingen hieronder zijn gelijk aan die in het oude server/index.js: geen van
// de al eerder losse modules bevat deze aanroepen.
const idx = allServerSource();
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

describe('databestanden zijn nooit kennis van een persona', () => {
  it('soort data, of een data-extensie zonder andere soort', () => {
    expect(isDataDocument({ filename: 'monitor.omv' })).toBe(true);
    expect(isDataDocument({ filename: 'monitor.xlsx' })).toBe(true);
    expect(isDataDocument({ filename: 'verslag.docx', material_kind: 'data' })).toBe(true);
    expect(isDataDocument({ filename: 'verslag.docx' })).toBe(false);
    // Een uitdrukkelijk gekozen andere soort gaat voor de extensie (bijv. een woordenlijst als csv).
    expect(isDataDocument({ filename: 'begrippen.csv', material_kind: 'literature' })).toBe(false);
  });
  it('kennis vraagt tekst en geen data', () => {
    expect(canBeKnowledge({ filename: 'briefing.docx', content_text: 'De opdracht…' })).toBe(true);
    expect(canBeKnowledge({ filename: 'briefing.docx', content_text: '   ' })).toBe(false);
    expect(canBeKnowledge({ filename: 'monitor.csv', content_text: 'a;b;c' })).toBe(false);
  });
});

describe('velden', () => {
  it('nieuw = kent niets; onbekende waarden worden niets', () => {
    expect(knowledgeFieldsFrom({})).toEqual({ course_knowledge: 'none', course_knowledge_doc_ids: [], project_knowledge_doc_ids: [] });
    expect(knowledgeFieldsFrom({ course_knowledge: 'alles' }).course_knowledge).toBe('none');
  });
  it('alleen geldige, unieke ids', () => {
    expect(knowledgeFieldsFrom({ project_knowledge_doc_ids: [A, A, 'x', 5, B] }).project_knowledge_doc_ids).toEqual([A, B]);
  });
  it('PATCH: alleen meegestuurde velden; een sjabloon heeft geen projectdocumenten', () => {
    expect(knowledgeFieldsFrom({ name: 'x' }, { partial: true })).toEqual({});
    expect(knowledgeFieldsFrom({ project_knowledge_doc_ids: [A] }, { project: false })).not.toHaveProperty('project_knowledge_doc_ids');
  });
  it('kopiëren: cursuskennis mee, projectdocumenten niet', () => {
    const src = { course_knowledge: 'selected', course_knowledge_doc_ids: [A], project_knowledge_doc_ids: [B] };
    expect(copyKnowledgeFields(src)).toEqual({ course_knowledge: 'selected', course_knowledge_doc_ids: [A], project_knowledge_doc_ids: [] });
    expect(copyKnowledgeFields(src, { project: false })).toEqual({ course_knowledge: 'selected', course_knowledge_doc_ids: [A] });
  });
  it('filter: alleen documenten van deze cursus/dit project, nooit data; gekozen bestanden alleen bij "selected"', () => {
    const { fields, dropped } = filterKnowledgeIds(
      { course_knowledge: 'selected', course_knowledge_doc_ids: [A, B], project_knowledge_doc_ids: [A, B, C] },
      { courseDocIds: [A], projectDocs: [
        { id: A, filename: 'briefing.docx', content_text: 'x' },
        { id: B, filename: 'monitor.xlsx', content_text: 'x' },
      ] },
    );
    expect(fields.course_knowledge_doc_ids).toEqual([A]);
    expect(fields.project_knowledge_doc_ids).toEqual([A]);
    expect(dropped.project).toEqual([B, C]);
    expect(filterKnowledgeIds({ course_knowledge: 'all', course_knowledge_doc_ids: [A] }).fields.course_knowledge_doc_ids).toEqual([]);
  });
});

describe('beoordelaar en chat-persona', () => {
  it('een beoordelaar leest zijn documenten in hun geheel, met een plafond, zonder data', () => {
    const text = buildEvaluatorMaterial([
      { filename: 'rubric.docx', material_kind: 'rubric', content_text: 'Criterium 1 … Criterium 9' },
      { filename: 'monitor.xlsx', content_text: 'cijfers' },
    ]);
    expect(text).toContain('[Rubric: rubric.docx]');
    expect(text).toContain('Criterium 9');
    expect(text).not.toContain('cijfers');
    // Wat studenten niet zien, mag de beoordelaar niet citeren of verklappen (2026-11-10).
    const secret = buildEvaluatorMaterial([{ filename: 'model.docx', content_text: 'x', is_visible_to_students: false }, { filename: 'open.docx', content_text: 'y', is_visible_to_students: true }]);
    expect(secret).toContain('[Document, vertrouwelijk: studenten zien dit niet, niet citeren of verklappen: model.docx]');
    expect(secret).toContain('[Document: open.docx]');
    const big = buildEvaluatorMaterial([1, 2, 3].map((i) => ({ filename: `d${i}.txt`, content_text: 'x'.repeat(30000) })));
    expect(big.length).toBeLessThanOrEqual(EVALUATOR_TOTAL_MAX_CHARS);
  });
  it('zichtbaar document → bronnummer; verborgen → achtergrond zonder bron; niet doorzoekbaar → begin gaat mee', () => {
    const docs = [
      { id: A, filename: 'casus.pdf', is_visible_to_students: true, document_ref_id: 'r1' },
      { id: B, filename: 'notitie-corporatie.docx', is_visible_to_students: false, document_ref_id: 'r2' },
      { id: C, filename: 'nieuw.docx', is_visible_to_students: true, document_ref_id: null, content_text: 'Begin van het document' },
    ];
    const out = buildProjectKnowledgeContext({
      matched: [{ document_id: 'r1', content: 'Het winkelcentrum…', similarity: 0.7 }, { document_id: 'r2', content: 'Interne cijfers…' }],
      docs, unindexed: [docs[2]], startIndex: 3,
    });
    expect(out.sources.map((s) => [s.index, s.documentRef, s.kind])).toEqual([[3, A, 'project_document'], [4, C, 'project_document']]);
    expect(out.citedContext).toContain('[3] casus.pdf');
    expect(out.citedContext).toContain('Begin van het document');
    expect(out.backgroundContext).toContain('Interne cijfers');
    expect(out.citedContext).not.toContain('Interne cijfers');
  });
  it('wat past gaat in zijn geheel mee, alleen een te lang document wordt doorzocht', () => {
    const opdracht = { id: A, filename: 'opdracht.pdf', is_visible_to_students: true, document_ref_id: 'r1', content_text: `Start ${'x'.repeat(18000)} Lever een verslag in.` };
    const boek = { id: B, filename: 'boek.pdf', is_visible_to_students: true, document_ref_id: 'r2', content_text: 'y'.repeat(CHAT_WHOLE_DOCS_MAX_CHARS) };
    const notitie = { id: C, filename: 'notitie.docx', is_visible_to_students: false, document_ref_id: 'r3', content_text: 'Alleen voor de persona' };
    const { whole, tooLong } = splitByBudget([opdracht, boek, notitie]);
    expect(whole).toEqual([opdracht, notitie]);
    expect(tooLong).toEqual([boek]);
    const out = buildProjectKnowledgeContext({ docs: [opdracht, boek, notitie], whole, matched: [{ document_id: 'r2', content: 'Passage uit het boek' }] });
    expect(out.citedContext).toContain('Lever een verslag in.');
    expect(out.citedContext).toContain('[2] boek.pdf\nPassage uit het boek');
    expect(out.backgroundContext).toContain('Alleen voor de persona');
    expect(out.sources.map((x) => x.title)).toEqual(['opdracht.pdf', 'boek.pdf']);
  });
  it('geen enkel gekozen document valt stil weg, ook niet bij veel korte documenten', () => {
    const docs = Array.from({ length: 8 }, (_, i) => ({ id: `d${i}`, filename: `d${i}.docx`, is_visible_to_students: true, content_text: `tekst ${i}` }));
    expect(buildProjectKnowledgeContext({ docs, whole: docs }).sources).toHaveLength(8);
  });
  it('overzicht wie welk document kent', () => {
    expect(knownByMap([{ id: 'p1', name: 'Ambtenaar', project_knowledge_doc_ids: [A] }, { id: 'p2', name: 'Bewoner', project_knowledge_doc_ids: [] }]))
      .toEqual({ [A]: [{ id: 'p1', name: 'Ambtenaar' }] });
  });
});

describe('koppeling in de server', () => {
  it('elke plek die een rol kopieert, kopieert ook de kennis', () => {
    const roleCopies = (idx.match(/\.\.\.copyRoleFields\(\w+\),/g) || []).length;
    const knowledgeCopies = (idx.match(/\.\.\.copyKnowledgeFields\(\w+(, \{ project: false \})?\),/g) || []).length;
    expect(roleCopies).toBeGreaterThan(0);
    expect(knowledgeCopies).toBe(roleCopies);
  });
  it('aanmaken en bewerken schonen de kennis op (sjablonen en projectkopieën)', () => {
    expect((idx.match(/sanitizePersonaKnowledge\(knowledgeFieldsFrom\(req\.body/g) || []).length).toBe(4);
  });
  it('het persona-gesprek leest niet meer álle projectdocumenten, en niet rag_enabled', () => {
    const route = routeSource("app.post('/api/projects/persona-chat'");
    expect(route).not.toMatch(/from\('project_documents'\)/);
    expect(route).not.toMatch(/persona\.rag_enabled/);
    expect(route).toMatch(/loadPersonaProjectDocs\(supabaseAdmin, persona\)/);
    // De docent koos het document: geen gelijkenisdrempel die het alsnog weglaat.
    expect(route).toMatch(/splitByBudget\(docs\)/);
    expect(route).toMatch(/message, 0, cfg\.match_count/);
    expect(route).toMatch(/persona\.course_knowledge/);
  });
  it('beoordelaars lezen hun kennis, niet meer de oude rubric-uploads of alle projectdocumenten', () => {
    expect(idx).not.toMatch(/\.eq\('is_hidden_rubric', true\);\n\s*const rubricBlock/);
    expect((idx.match(/await loadEvaluatorMaterial\(supabaseAdmin, \w+\)/g) || []).length).toBe(2);
    const pre = fs.readFileSync(path.join(root, 'server', 'projects', 'preassessment.js'), 'utf8');
    expect(pre).not.toMatch(/is_hidden_rubric/);
    expect(pre).toMatch(/buildEvaluatorMaterial\(rubricDocs\)/);
  });
  it('studenten krijgen de kennisinstellingen niet mee in de projectkamer', () => {
    // Studenten krijgen een vaste lijst velden (studentPersonaView); kennis zit daar niet in.
    expect(routeSource("app.get('/api/projects/:projectId/room'")).toMatch(/: \{ \.\.\.studentPersonaView\(p\), _source: 'project' \}/);
    for (const k of ['course_knowledge', 'course_knowledge_doc_ids', 'project_knowledge_doc_ids', 'rag_folder_ids', 'system_prompt', 'process_focus', 'conduct_rules']) {
      expect(STUDENT_PERSONA_FIELDS).not.toContain(k);
    }
  });
  it('verwijderen of omzetten naar data haalt het document weg uit wat persona\'s kennen', () => {
    expect(routeSource("app.patch('/api/projects/:projectId/documents/:docId'")).toMatch(/update\.material_kind === 'data' \? await forgetProjectDocKnowledge\(projectId, docId\)/);
    const del = routeSource("app.delete('/api/projects/:projectId/documents/:docId'");
    expect(del.slice(0, 1500)).toMatch(/await forgetProjectDocKnowledge\(projectId, docId\)/);
  });
  it('migratie met terugdraaiscript', () => {
    expect(fs.existsSync(path.join(root, 'supabase', 'migrations', '20261027120000_persona_knowledge.sql'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'supabase', 'rollback', '20261027120000_persona_knowledge_down.sql'))).toBe(true);
  });
});
