// @vitest-environment jsdom
// Restanten van verwijderde cursussen opruimen (Beheer → Cursussen, 2026-12-16).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 't' } } }) } },
}));

import { LanguageProvider } from '../../../i18n';
import { CourseLeftoversPanel } from '../CourseLeftoversPanel';

const fetchMock = vi.fn();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const urls = () => fetchMock.mock.calls.map(([u]) => u as string);

describe('restanten van verwijderde cursussen', () => {
  it('telt eerst, kiest niets vooraf en verwijdert pas na bevestiging', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ files: 0, folders: 2, concepts: 3, conversations: 0, quizAttempts: 0, settings: 0, journalEntries: 4, sharedConcepts: 7, folderNames: ['Oud'], conceptNames: ['Bias'] }) });
    render(<LanguageProvider><CourseLeftoversPanel /></LanguageProvider>);
    fireEvent.click(screen.getByTestId('button-count-leftovers'));
    await waitFor(() => screen.getByTestId('checkbox-leftover-concepts'));
    expect(screen.getByTestId('checkbox-leftover-files')).toBeTruthy(); // lege mappen tellen mee
    expect(screen.queryByTestId('checkbox-leftover-conversations')).toBeNull();
    expect(screen.getByTestId('text-leftover-journal').textContent).toMatch(/4/);
    expect(screen.getByTestId('text-leftover-shared').textContent).toMatch(/7/);
    expect((screen.getByTestId('button-clean-leftovers') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('checkbox-leftover-concepts'));
    fireEvent.click(screen.getByTestId('button-clean-leftovers'));
    expect(urls()).not.toContain('/api/admin/course-leftovers/clean');
    fireEvent.click(screen.getByTestId('button-confirm-leftovers'));
    await waitFor(() => expect(urls()).toContain('/api/admin/course-leftovers/clean'));
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/clean'))!;
    expect(JSON.parse(call[1].body)).toEqual({ kinds: ['concepts'] });
  });
});
