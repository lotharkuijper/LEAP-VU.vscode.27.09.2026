import type { QuizQuestion } from '../services/llm.service';

/** De informatie die bij eerdere vragen van deze casus in beeld is gekomen. */
export function caseInfoBefore(questions: QuizQuestion[], index: number): string[] {
  return questions.slice(0, index).flatMap(q => (q.type === 'casus' && q.newInfo ? [q.newInfo] : []));
}

/** De vraag met het hele verhaal tot nu toe, om los te bespreken ("Klopt dit wel?"). */
export function standaloneQuestion(questions: QuizQuestion[], index: number): QuizQuestion {
  const q = questions[index];
  if (q.type !== 'casus') return q;
  return { ...q, context: [q.context, ...caseInfoBefore(questions, index), q.newInfo].filter(Boolean).join('\n\n') };
}
