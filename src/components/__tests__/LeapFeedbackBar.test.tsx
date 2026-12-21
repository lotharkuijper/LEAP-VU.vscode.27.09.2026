// @vitest-environment jsdom
// "Hoe vind je LEAP?" op het Dashboard (src/components/feedback/LeapFeedbackBar.tsx).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  loadFeedbackStatus: vi.fn(),
  sendMood: vi.fn(),
  sendDetails: vi.fn(),
}));
vi.mock('../../lib/leapFeedback', async (orig) => ({ ...(await orig<typeof import('../../lib/leapFeedback')>()), ...api }));
vi.mock('../../lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null } }), onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })) } },
}));

import { LanguageProvider } from '../../i18n';
import { LeapFeedbackBar } from '../feedback/LeapFeedbackBar';

const show = () => render(<LanguageProvider><LeapFeedbackBar /></LanguageProvider>);

beforeEach(() => {
  try { localStorage.setItem('lair-vu-lang', 'nl'); } catch { /* noop */ }
  for (const f of Object.values(api)) f.mockReset();
});
afterEach(() => cleanup());

describe('mening over LEAP', () => {
  it('toont drie smileys; het venster opent pas na een klik, nooit vanzelf', async () => {
    api.loadFeedbackStatus.mockResolvedValue({ available: true, role: 'student', canVote: true, current: null });
    api.sendMood.mockResolvedValue({ id: 'f1', role: 'student' });
    show();
    expect(await screen.findByTestId('button-mood-happy')).toBeTruthy();
    expect(screen.queryByTestId('dialog-leap-feedback')).toBeNull();
    fireEvent.click(screen.getByTestId('button-mood-happy'));
    await waitFor(() => expect(api.sendMood).toHaveBeenCalledWith(3));
    expect(await screen.findByTestId('dialog-leap-feedback')).toBeTruthy();
    fireEvent.click(screen.getByTestId('button-leap-feedback-no'));
    expect(screen.queryByTestId('dialog-leap-feedback')).toBeNull();
    expect(screen.getByTestId('text-leap-feedback-thanks')).toBeTruthy();
  });

  it('de vragenlijst stuurt de antwoorden; studenten krijgen de studentenvragen', async () => {
    api.loadFeedbackStatus.mockResolvedValue({ available: true, role: 'student', canVote: true, current: null });
    api.sendMood.mockResolvedValue({ id: 'f1', role: 'student' });
    api.sendDetails.mockResolvedValue({ ok: true });
    show();
    fireEvent.click(await screen.findByTestId('button-mood-neutral'));
    fireEvent.click(await screen.findByTestId('button-leap-feedback-yes'));
    expect(screen.getByTestId('question-think')).toBeTruthy();
    expect(screen.queryByTestId('question-setup')).toBeNull();
    fireEvent.click(screen.getByTestId('feature-quiz'));
    fireEvent.change(screen.getByTestId('input-leap-feedback-comment'), { target: { value: 'Fijn' } });
    fireEvent.click(screen.getByTestId('checkbox-leap-feedback-quote'));
    fireEvent.click(screen.getByTestId('button-leap-feedback-send'));
    await waitFor(() => expect(api.sendDetails).toHaveBeenCalledWith({ answers: {}, features: ['quiz'], comment: 'Fijn', quoteOk: true }));
    expect(await screen.findByTestId('text-leap-feedback-sent')).toBeTruthy();
  });

  it('niets als het (nog) niet beschikbaar is, of als je deze maand alles al gaf', async () => {
    api.loadFeedbackStatus.mockResolvedValue({ available: false });
    const a = show();
    await waitFor(() => expect(api.loadFeedbackStatus).toHaveBeenCalled());
    expect(screen.queryByTestId('section-leap-feedback')).toBeNull();
    a.unmount();
    api.loadFeedbackStatus.mockResolvedValue({ available: true, role: 'teacher', canVote: false, current: { id: 'f1', mood: 2, hasDetails: true } });
    show();
    await waitFor(() => expect(api.loadFeedbackStatus).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('section-leap-feedback')).toBeNull();
  });

  it('al gestemd maar nog geen uitleg: een link om meer te vertellen', async () => {
    api.loadFeedbackStatus.mockResolvedValue({ available: true, role: 'teacher', canVote: false, current: { id: 'f1', mood: 2, hasDetails: false } });
    show();
    fireEvent.click(await screen.findByTestId('button-leap-feedback-more'));
    expect(screen.getByTestId('question-grounding')).toBeTruthy();
  });
});
