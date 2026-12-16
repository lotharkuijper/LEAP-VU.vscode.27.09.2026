// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 't' } } }) } },
}));

import { LanguageProvider } from '../../../i18n';
import { ResetMaterialPanel } from '../ResetMaterialPanel';

const fetchMock = vi.fn();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const preview = { courseName: 'Microbiologie', files: 3, webSources: 0, webPages: 0, concepts: 12, units: 2 };

describe('ResetMaterialPanel — opnieuw beginnen', () => {
  it('laat eerst zien wat weggaat en verwijdert pas na het typen van de cursusnaam', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => preview });
    const onDone = vi.fn();
    render(<LanguageProvider><ResetMaterialPanel courseId="c1" onDone={onDone} /></LanguageProvider>);
    fireEvent.click(screen.getByTestId('button-reset-material'));
    const list = await screen.findByTestId('list-reset-goes');
    expect(list.textContent).toMatch(/3/);
    expect(list.textContent).toMatch(/12/);
    const confirm = screen.getByTestId('button-confirm-reset') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId('input-reset-name'), { target: { value: 'microbiologie' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/api/admin/course-files/c1/reset');
    expect(JSON.parse(init.body)).toEqual({ confirmName: 'microbiologie' });
    expect(screen.getByTestId('text-reset-done')).toBeTruthy();
  });

  it('toont een fout en houdt het venster open', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => preview })
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'LEAP zoekt nu begrippen', code: 'conceptSearchRunning' }) });
    const onDone = vi.fn();
    render(<LanguageProvider><ResetMaterialPanel courseId="c1" onDone={onDone} /></LanguageProvider>);
    fireEvent.click(screen.getByTestId('button-reset-material'));
    fireEvent.change(await screen.findByTestId('input-reset-name'), { target: { value: 'Microbiologie' } });
    fireEvent.click(screen.getByTestId('button-confirm-reset'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/begrippen/);
    expect(onDone).not.toHaveBeenCalled();
  });
});
