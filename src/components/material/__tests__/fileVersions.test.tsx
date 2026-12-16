// @vitest-environment jsdom
// Bestanden vervangen en opnieuw inlezen in Cursusmateriaal (2026-12-16).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 't' } } }) } },
}));

import { LanguageProvider } from '../../../i18n';
import { findExisting, missesPages, needsAttention } from '../../../lib/courseFileRules';
import type { CourseFile } from '../../../services/course-files.service';
import { FilesStep } from '../FilesStep';
import { ProcessingStep } from '../ProcessingStep';

const file = (over: Partial<CourseFile> = {}): CourseFile => ({
  id: 'd1', title: 'week1.pdf', filename: 'week1.pdf', file_type: 'pdf', file_size: 1000, created_at: '',
  processing_status: 'completed', total_chunks: 5, isWeb: false, folderName: 'RAG',
  purpose: 'course_material', purposeConfirmed: true, suggestion: null, ...over,
});

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ processing: true, documentId: 'd1', queued: 1, documents: [] }) });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const wrap = (ui: React.ReactNode) => render(<LanguageProvider>{ui}</LanguageProvider>);
const step = (files: CourseFile[], over = {}) => wrap(
  <FilesStep courseId="c1" files={files} projects={[]} onChanged={() => {}} onGoToProjects={() => {}} onGoToConcepts={() => {}} {...over} />,
);
const urls = () => fetchMock.mock.calls.map(([u]) => u as string);

describe('regels', () => {
  it('herkent hetzelfde bestand op naam en doel, nooit een webpagina', () => {
    const files = [file(), file({ id: 'd2', filename: 'info.pdf', purpose: 'shared' }), file({ id: 'w', filename: 'web.pdf', isWeb: true })];
    expect(findExisting(files, 'Week1.PDF', 'course_material')?.id).toBe('d1');
    expect(findExisting(files, 'info.pdf', 'course_material')).toBeUndefined();
    expect(findExisting(files, 'web.pdf', 'course_material')).toBeUndefined();
  });

  it('ziet welke bestanden aandacht nodig hebben', () => {
    expect(needsAttention(file(), 5)).toBe(false);
    expect(needsAttention(file(), 0)).toBe(true);
    expect(needsAttention(file({ processing_status: 'failed' }), 5)).toBe(true);
    expect(missesPages(file(), { chunks: 5, hasPageData: false })).toBe(true);
    expect(missesPages(file(), { chunks: 5, hasPageData: true })).toBe(false);
  });
});

describe('stap 1: bestanden', () => {
  it('stuurt een nieuwe versie naar het bestaande bestand', async () => {
    step([file()]);
    fireEvent.change(screen.getByTestId('input-new-version-d1'), { target: { files: [new File(['x'], 'week1-v2.pdf')] } });
    await waitFor(() => expect(urls()).toContain('/api/admin/course-files/c1/documents/d1/version'));
    expect(screen.queryByText(/material\.version/)).toBeNull();
  });

  it('vraagt bij een bekend bestand: vervangen (standaard) of ernaast zetten', async () => {
    step([file()]);
    fireEvent.change(screen.getByTestId('input-course-files'), { target: { files: [new File(['x'], 'week1.pdf'), new File(['y'], 'week2.pdf')] } });
    expect((screen.getByTestId('select-duplicate-week1.pdf') as HTMLSelectElement).value).toBe('replace');
    expect(screen.queryByTestId('select-duplicate-week2.pdf')).toBeNull();
    fireEvent.click(screen.getByTestId('button-upload-course-files'));
    await waitFor(() => expect(urls()).toEqual(expect.arrayContaining([
      '/api/admin/course-files/c1/documents/d1/version', '/api/admin/course-files/c1/upload',
    ])));
  });

  it('zet het ernaast als de docent dat kiest', async () => {
    step([file()]);
    fireEvent.change(screen.getByTestId('input-course-files'), { target: { files: [new File(['x'], 'week1.pdf')] } });
    fireEvent.change(screen.getByTestId('select-duplicate-week1.pdf'), { target: { value: 'add' } });
    fireEvent.click(screen.getByTestId('button-upload-course-files'));
    await waitFor(() => expect(urls()).toContain('/api/admin/course-files/c1/upload'));
    expect(urls()).not.toContain('/api/admin/course-files/c1/documents/d1/version');
  });

  it('noemt begrippen die niet meer in het bestand staan, met een weg naar Begrippen', () => {
    const onGoToConcepts = vi.fn();
    step([file({ lastRead: { kind: 'version', ok: true, concepts: [{ id: 'k', name: 'Bias' }] } })], { onGoToConcepts });
    const result = screen.getByTestId('text-read-result-d1');
    expect(result.textContent).toMatch(/Bias/);
    fireEvent.click(result.querySelector('button')!);
    expect(onGoToConcepts).toHaveBeenCalled();
  });

  it('één bestand verwijderen laat eerst de gevolgen zien', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ files: 1, webSources: 0, webPages: 0, chunks: 5, conceptsLosingEvidence: 2, needsName: false, courseName: 'C' }) });
    step([file()]);
    fireEvent.click(screen.getByTestId('button-delete-file-d1'));
    await waitFor(() => expect(screen.getByTestId('list-bulk-delete-summary').textContent).toMatch(/2/));
    expect(urls()).toEqual(['/api/admin/course-files/c1/delete-preview']);
  });
});

describe('stap 2: verwerking', () => {
  it('leest precies de gekozen bestanden opnieuw in en toont alleen leerstof', async () => {
    wrap(<ProcessingStep courseId="c1" files={[file(), file({ id: 'bad', processing_status: 'failed' }), file({ id: 's', purpose: 'shared' })]} onChanged={() => {}} />);
    expect(screen.queryByTestId('row-processing-s')).toBeNull();
    fireEvent.click(screen.getByTestId('button-reread-problems'));
    await waitFor(() => expect(urls()).toContain('/api/admin/course-files/c1/reprocess'));
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/reprocess'))!;
    expect(JSON.parse(call[1].body)).toEqual({ docIds: ['bad'] });
  });
});
