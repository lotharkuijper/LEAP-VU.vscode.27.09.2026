// @vitest-environment jsdom
// Een casus met vervolgvragen op de quizpagina: één verhaal, één vraag tegelijk,
// en de volgende vraag komt pas binnen met het antwoord.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../../i18n';

const start = vi.fn();
const answer = vi.fn();
const topics = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `Begrip ${i}`, source: 'course' }));

vi.mock('../../lib/supabase', () => {
  const q: any = new Proxy({}, { get: (_t, k) => (k === 'then' ? (r: any) => r({ data: [], error: null }) : () => q) });
  return { supabase: { from: () => q, auth: { getSession: async () => ({ data: { session: null } }) } } };
});
vi.mock('../../contexts/AuthContext', () => {
  const profile = { id: 'u1', role: 'student' };
  return { useAuth: () => ({ profile, user: profile, session: null }) };
});
vi.mock('../../contexts/ActiveCourseContext', () => ({ useActiveCourse: () => ({ activeCourseId: 'course-1', activeCourse: { id: 'course-1', name: 'Cursus' } }) }));
vi.mock('../../hooks/useCourseFeatures', () => ({ useCourseFeatures: () => ({ visible: () => true }) }));
vi.mock('../../hooks/useConceptOrder', () => ({ useConceptOrder: () => null }));
vi.mock('../../hooks/useLearningLevel', () => ({ useLearningLevel: () => ({ level: null, loaded: false }) }));
vi.mock('../../components/PromptDebugBadge', () => ({ PromptDebugBadge: () => null }));
vi.mock('../../components/RAGStatusIndicator', () => ({ RAGStatusIndicator: () => null }));
vi.mock('../../components/formula/FormulaButton', () => ({ FormulaButton: () => null }));
vi.mock('../../components/QuizCheckLLMButton', () => ({ QuizCheckLLMButton: ({ question }: any) => <div data-testid="check-context">{question.context}</div> }));
vi.mock('../../services/quiz-topic.service', () => ({ getQuizTopics: async () => topics }));
vi.mock('../../services/quiz-context.service', () => ({ retrieveQuizContext: async () => ({ chunks: [], stats: { threshold: 0.65, matchCount: 5, maxSimilarity: 0, candidatesConsidered: 0, searchPerformed: true } }) }));
vi.mock('../../services/quiz-session.service', async (orig) => ({
  ...(await orig<typeof import('../../services/quiz-session.service')>()),
  startQuizSession: (...a: unknown[]) => start(...a),
  answerQuizQuestion: (...a: unknown[]) => answer(...a),
}));

import { QuizPage } from '../QuizPage';
import { fromPublicQuestion } from '../../services/quiz-session.service';

const STORY = 'Het verhaal van het team.';
const evaluation = { score: 80, feedback: 'Goed', feedforward: 'Verder zo' };

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('concept-availability')
    ? new Response(JSON.stringify({ availability: { c0: { passage_count: 5, file_count: 2, itembank_question_count: 0 } } }), { status: 200 })
    : new Response('{}', { status: 404 }))));
  start.mockReset().mockResolvedValue({
    status: 'ok', sessionId: 's1', leftOut: ['Begrip 2'],
    counts: { rag: 2, itembank: 0, llm: 0 }, verification: { accepted: 2, repaired: 0, rejected: 1, failed: 0 },
    contextStats: { used: 0, total: 0, charTrimmed: false },
    questions: [
      fromPublicQuestion({ index: 0, type: 'casus', source: 'rag', context: STORY, step: 0, newInfo: 'Eerste feit.', question: 'Eerste vraag?' }),
      fromPublicQuestion({ index: 1, type: 'casus', source: 'rag', context: STORY, step: 1, question: '', locked: true }),
    ],
  });
  answer.mockReset().mockResolvedValue({
    answer: { type: 'casus', text: 'Mijn antwoord', evaluation },
    reveal: { modelAnswer: 'Model', rubric: '- punt' },
    next: { index: 1, type: 'casus', source: 'rag', context: STORY, step: 1, newInfo: 'Tweede feit.', question: 'Tweede vraag?' },
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function chooseCase(n: number) {
  render(<MemoryRouter><LanguageProvider><QuizPage /></LanguageProvider></MemoryRouter>);
  await screen.findByTestId('checkbox-topic-c0');
  for (let i = 0; i < n; i++) fireEvent.click(screen.getByTestId(`checkbox-topic-c${i}`));
  fireEvent.click(screen.getByTestId('button-question-type-casus'));
}

describe('casus met vervolgvragen', () => {
  it('vraagt geen aantal, en houdt bij meer dan vijf begrippen tegen met uitleg', async () => {
    await chooseCase(6);
    expect(screen.queryByTestId('input-num-questions')).toBeNull();
    expect(screen.getByTestId('text-casus-size').textContent).toContain('5');
    expect((screen.getByTestId('button-generate-quiz') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('checkbox-topic-c5'));
    expect((screen.getByTestId('button-generate-quiz') as HTMLButtonElement).disabled).toBe(false);
  });

  it('toont één vraag tegelijk; het verhaal en de eerdere informatie blijven staan', async () => {
    await chooseCase(3);
    fireEvent.click(screen.getByTestId('button-generate-quiz'));
    const notice = await screen.findByTestId('text-casus-left-out');
    expect(notice.textContent).toContain('Begrip 2');
    expect(start.mock.calls[0][0]).not.toHaveProperty('numQuestions');

    fireEvent.click(screen.getByTestId('button-start-quiz'));
    expect(screen.getByTestId('text-current-question').textContent).toBe('Eerste vraag?');
    expect(screen.getByTestId('block-casus-new-info').textContent).toContain('Eerste feit.');
    expect(screen.queryByTestId('block-casus-earlier')).toBeNull();
    expect(document.body.textContent).not.toContain('Tweede');

    fireEvent.change(screen.getByTestId('textarea-free-answer'), { target: { value: 'Mijn antwoord' } });
    fireEvent.click(screen.getByTestId('button-submit-free-answer'));
    await waitFor(() => expect((screen.getByTestId('button-next-question') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId('button-next-question'));

    expect(screen.getByTestId('text-current-question').textContent).toBe('Tweede vraag?');
    expect(screen.getByTestId('block-casus-context').textContent).toContain(STORY);
    expect(screen.getByTestId('block-casus-earlier').textContent).toContain('Eerste feit.');
    expect(screen.getByTestId('block-casus-new-info').textContent).toContain('Tweede feit.');
    expect((screen.getByTestId('textarea-free-answer') as HTMLTextAreaElement).value).toBe('');
  });

  it('toont per begrip de vastgelegde passages, zonder RAG- of LLM-label', async () => {
    await chooseCase(1);
    const chip = await screen.findByTestId('avail-passages-c0', undefined, { timeout: 2000 });
    expect(chip.textContent).toMatch(/5.*2/);
    expect(screen.queryByTestId('avail-itembank-c0')).toBeNull();
  });
});
