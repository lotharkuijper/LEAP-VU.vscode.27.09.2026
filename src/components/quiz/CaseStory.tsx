import { useLanguage } from '../../i18n';
import { caseInfoBefore } from '../../lib/caseStory';
import type { QuizQuestion } from '../../services/llm.service';

/** Het verhaal van een casus, met wat er bij eerdere vragen is bijgekomen en wat nieuw is bij deze vraag. */
export function CaseStory({ questions, index }: { questions: QuizQuestion[]; index: number }) {
  const { t } = useLanguage();
  const q = questions[index];
  if (q?.type !== 'casus') return null;
  const earlier = caseInfoBefore(questions, index);
  return (
    <div className="space-y-3">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900" data-testid="block-casus-context">
        <div className="font-semibold mb-1 text-amber-800">{t('quiz.casusLabel')}</div>
        <p className="whitespace-pre-wrap">{q.context}</p>
        {earlier.length > 0 && (
          <div className="mt-3 pt-3 border-t border-amber-200" data-testid="block-casus-earlier">
            <div className="font-semibold mb-1 text-amber-800">{t('quiz.casus.knownSoFar')}</div>
            <ul className="list-disc pl-4 space-y-1">
              {earlier.map((info, i) => <li key={i} className="whitespace-pre-wrap">{info}</li>)}
            </ul>
          </div>
        )}
      </div>
      {q.newInfo && (
        <div className="bg-white border-2 border-amber-300 rounded-xl p-4 text-sm text-gray-900" data-testid="block-casus-new-info">
          <div className="font-semibold mb-1 text-amber-800">{t('quiz.casus.newInfo')}</div>
          <p className="whitespace-pre-wrap">{q.newInfo}</p>
        </div>
      )}
    </div>
  );
}
