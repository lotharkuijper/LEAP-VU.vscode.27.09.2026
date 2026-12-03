import { useEffect, useState } from 'react';
import { ClipboardList, Loader2 } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { useAuth } from '../../contexts/AuthContext';
import { useActiveCourse } from '../../contexts/ActiveCourseContext';
import { MAX_OVERVIEW_QUESTIONS, OVERVIEW_QUESTION_MAX_CHARS } from '../../lib/courseFeatures';

type TKey = Parameters<ReturnType<typeof useLanguage>['t']>[0];

// Leeroverzicht (opt-in, 2026-12-03): schakelaar plus hoogstens drie optionele
// gespreksvragen. De docent ziet nooit een overzicht; de student maakt het zelf
// en bepaalt of hij of zij het deelt (server/journal/learningOverview.js).

interface Props {
  on: boolean;
  journalOn: boolean;
  busy: string | null;
  onToggle: () => void;
}

export function CourseLearningOverviewSetting({ on, journalOn, busy, onToggle }: Props) {
  const { t } = useLanguage();
  const tk = (k: string) => t(k as TKey);
  const { session } = useAuth();
  const { activeCourseId, overviewQuestions, refreshActiveCourse } = useActiveCourse();
  const [draft, setDraft] = useState<string[]>(() => padded(overviewQuestions));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setDraft(padded(overviewQuestions)); }, [overviewQuestions]);

  const dirty = draft.map(q => q.trim()).filter(Boolean).join('\n') !== overviewQuestions.join('\n');

  const save = async () => {
    if (!session?.access_token || !activeCourseId) return;
    setSaving(true); setError(null); setSaved(false);
    try {
      const res = await fetch(`/api/courses/${activeCourseId}/features`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ overviewQuestions: draft.map(q => q.trim()).filter(Boolean) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      await refreshActiveCourse();
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-3" data-testid="row-feature-learningOverview">
      <div className="flex items-start gap-3">
        <ClipboardList className={`mt-0.5 h-5 w-5 flex-shrink-0 ${on ? 'text-blue-600' : 'text-gray-400'}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <label htmlFor="feature-learningOverview" className="block font-medium text-gray-900">{tk('courseFeatures.name.learningOverview')}</label>
          <p className="text-sm text-gray-600">{tk('courseFeatures.desc.learningOverview')}</p>
          {on && !journalOn && <p className="mt-1 text-xs text-amber-700">{tk('courseFeatures.learningOverview.needsJournal')}</p>}
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          {busy === 'learningOverview' && <Loader2 className="h-4 w-4 animate-spin text-gray-400" aria-hidden />}
          <span className={`whitespace-nowrap text-xs font-medium ${on ? 'text-accent-700' : 'text-gray-500'}`}>
            {on ? t('courseFeatures.admin.on') : t('courseFeatures.admin.off')}
          </span>
          <button
            id="feature-learningOverview"
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={tk('courseFeatures.name.learningOverview')}
            disabled={busy !== null}
            onClick={onToggle}
            className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-blue-600' : 'bg-gray-300'}`}
            data-testid="switch-feature-learningOverview"
          >
            <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
        </div>
      </div>

      {on && (
        <div className="mt-3 space-y-2 pl-8" data-testid="overview-questions-editor">
          <p className="text-sm font-medium text-gray-900">{tk('courseFeatures.learningOverview.questionsTitle')}</p>
          <p className="text-xs text-gray-600">{tk('courseFeatures.learningOverview.questionsHint')}</p>
          {draft.map((q, i) => (
            <input
              key={i}
              value={q}
              maxLength={OVERVIEW_QUESTION_MAX_CHARS}
              onChange={e => { setSaved(false); setDraft(d => d.map((x, j) => (j === i ? e.target.value : x))); }}
              placeholder={tk('courseFeatures.learningOverview.questionPlaceholder')}
              className="w-full px-3 py-1.5 text-sm chic-input"
              aria-label={`${tk('courseFeatures.learningOverview.questionsTitle')} ${i + 1}`}
              data-testid={`input-overview-question-${i}`}
            />
          ))}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={save}
              disabled={!dirty || saving}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
              data-testid="btn-save-overview-questions"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : tk('courseFeatures.learningOverview.save')}
            </button>
            {saved && !dirty && <span className="text-xs text-accent-700">{tk('courseFeatures.learningOverview.saved')}</span>}
            {error && <span className="text-xs text-red-600">{error}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function padded(questions: string[]): string[] {
  return Array.from({ length: MAX_OVERVIEW_QUESTIONS }, (_, i) => questions[i] || '');
}
