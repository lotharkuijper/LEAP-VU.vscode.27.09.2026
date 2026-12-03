import { useMemo, useState } from 'react';
import { FileDown, Printer, Loader2, X, RotateCcw, ClipboardList } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { intlLocale } from '../../i18n/languages';
import { useAuth } from '../../contexts/AuthContext';
import { useActiveCourse } from '../../contexts/ActiveCourseContext';
import { useContentTranslation } from '../../hooks/useContentTranslation';
import { AutoTranslatedNotice } from '../AutoTranslatedNotice';
import {
  OVERVIEW_ACTIVITIES,
  OVERVIEW_BLOCKS,
  buildOverviewDocModel,
  downloadBlob,
  editAnswer,
  editPattern,
  editTopic,
  editTopicItem,
  initialEdits,
  overviewDocToDocx,
  overviewDocToHtml,
  overviewFileName,
  type OverviewActivity,
  type OverviewBlock,
  type OverviewEdits,
  type OverviewItem,
  type OverviewLabels,
  type OverviewResponse,
} from '../../lib/learningOverviewDoc';

// "Maak een leeroverzicht" (2026-12-03): de student maakt zelf een gerubriceerd
// overzicht van het eigen leerdagboek, past het aan en downloadt het (Word of PDF).
// LEAP bewaart het niet en stuurt het nergens heen. Zie
// docs/decisions/leren-met-ai.md ("Learning overview").

type TKey = Parameters<ReturnType<typeof useLanguage>['t']>[0];
// Dezelfde namen als de vakken in het leerdagboek.
const ACTIVITY_KEY: Record<OverviewActivity, string> = {
  chat: 'feedback.groupChat', explain: 'feedback.groupExplain', quiz: 'feedback.groupQuiz', project: 'feedback.groupProject', other: 'feedback.groupOther',
};

interface Props {
  /** Activiteiten die in deze cursus aan staan (de rest is niet te kiezen). */
  availableActivities: OverviewActivity[];
  onClose: () => void;
}

export function LearningOverview({ availableActivities, onClose }: Props) {
  const { t, lang } = useLanguage();
  const tk = (k: string, vars?: Record<string, string>) => t(k as TKey, vars);
  const { session, profile } = useAuth();
  const { activeCourseId, activeCourse, overviewQuestions } = useActiveCourse();
  const locale = intlLocale(lang);

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [activities, setActivities] = useState<OverviewActivity[]>(availableActivities);
  const [busy, setBusy] = useState<null | 'make' | 'docx' | 'pdf'>(null);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [edits, setEdits] = useState<OverviewEdits | null>(null);

  // Gespreksvragen van de docent in de taal van de student.
  const questions = data ? data.questions : overviewQuestions;
  const qItems = useMemo(() => Object.fromEntries(questions.map((q, i) => [`q${i}`, { text: q, format: 'plain' as const }])), [questions]);
  const qTr = useContentTranslation(qItems);
  const shownQuestions = questions.map((q, i) => qTr.values[`q${i}`] || q);

  const labels: OverviewLabels = {
    title: tk('overview.doc.title'),
    madeBy: tk('overview.doc.madeBy'),
    aiNote: tk('overview.doc.aiNote'),
    course: tk('overview.doc.course'),
    period: tk('overview.doc.period'),
    periodAll: tk('overview.doc.periodAll'),
    madeOn: tk('overview.doc.madeOn'),
    index: tk('overview.doc.index'),
    topic: tk('overview.doc.topic'),
    dates: tk('overview.doc.dates'),
    activity: Object.fromEntries(OVERVIEW_ACTIVITIES.map(a => [a, tk(ACTIVITY_KEY[a])])) as Record<OverviewActivity, string>,
    otherTopic: tk('overview.doc.otherTopic'),
    wentWell: tk('overview.doc.wentWell'),
    difficulties: tk('overview.doc.difficulties'),
    nextSteps: tk('overview.doc.nextSteps'),
    patterns: tk('overview.doc.patterns'),
    reflection: tk('overview.doc.reflection'),
    ownReflection: tk('overview.doc.ownReflection'),
    questionsIntro: tk('overview.doc.questionsIntro'),
  };

  const make = async () => {
    if (!session?.access_token || !activeCourseId) return;
    setBusy('make'); setError(null);
    try {
      const res = await fetch('/api/journal/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ courseId: activeCourseId, from: from || null, to: to || null, activities, lang }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (d.code === 'tooMany') throw new Error(tk('overview.error.tooMany', { count: String(d.count), max: String(d.max) }));
        if (d.code === 'rateLimited') throw new Error(tk('overview.error.rateLimited'));
        if (d.code === 'badPeriod') throw new Error(tk('overview.error.badPeriod'));
        throw new Error(tk('overview.error.failed'));
      }
      setData(d as OverviewResponse);
      setEdits(initialEdits(d as OverviewResponse));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const model = () => (data && edits
    ? buildOverviewDocModel(data, edits, labels, { studentName: profile?.full_name || '', locale, madeOn: new Date(), questions: shownQuestions })
    : null);

  const downloadDocx = async () => {
    const m = model(); if (!m || !data) return;
    setBusy('docx'); setError(null);
    try {
      downloadBlob(await overviewDocToDocx(m), overviewFileName(labels.title, data.course.name, new Date(), 'docx'));
    } catch {
      setError(tk('overview.error.download'));
    } finally {
      setBusy(null);
    }
  };

  const printPdf = () => {
    const m = model(); if (!m) return;
    const win = window.open('', '_blank');
    if (!win) { setError(t('myData.popupBlocked')); return; }
    win.document.open();
    win.document.write(overviewDocToHtml(m, lang));
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  };

  const dateOf = (n: number) => data?.entries.find(e => e.n === n)?.date;
  const fmtDate = (iso?: string) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '');
  const refsText = (item: OverviewItem) => [...new Set(item.refs.map(dateOf).filter(Boolean) as string[])].sort().map(fmtDate).join(', ');

  const setTopic = (i: number, patch: Partial<OverviewEdits['topics'][number]>) => setEdits(e => e && editTopic(e, i, patch));
  const setItem = (i: number, block: OverviewBlock, j: number, text: string | null) => setEdits(e => e && editTopicItem(e, i, block, j, text));
  const setPattern = (j: number, text: string | null) => setEdits(e => e && editPattern(e, j, text));

  const itemEditor = (item: OverviewItem, onText: (v: string | null) => void, testId: string) => (
    <li className="flex items-start gap-2" data-testid={testId}>
      <div className="min-w-0 flex-1">
        <textarea
          value={item.text}
          onChange={e => onText(e.target.value)}
          rows={Math.min(4, Math.max(1, Math.ceil(item.text.length / 90)))}
          className="w-full resize-y px-3 py-1.5 text-sm chic-input"
          aria-label={tk('overview.editItem')}
        />
        {refsText(item) && <p className="mt-0.5 text-[11px] text-gray-500">{tk('overview.fromNotes', { dates: refsText(item) })}</p>}
      </div>
      <button type="button" onClick={() => onText(null)} title={tk('overview.removeItem')} aria-label={tk('overview.removeItem')} className="mt-1 rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600">
        <X className="h-4 w-4" />
      </button>
    </li>
  );

  return (
    <div className="chic-card space-y-5 p-6" data-testid="learning-overview">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-gray-900">
            <ClipboardList className="h-5 w-5 text-teal-600" aria-hidden />
            {tk('overview.title')}
          </h2>
          <p className="mt-1 text-sm text-gray-600">{tk('overview.intro', { course: activeCourse?.name || '' })}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={tk('overview.close')} className="rounded p-1 text-gray-500 hover:bg-gray-100" data-testid="btn-overview-close">
          <X className="h-5 w-5" />
        </button>
      </div>

      {error && <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="overview-error">{error}</div>}

      {!data && (
        <div className="space-y-4" data-testid="overview-options">
          <fieldset>
            <legend className="mb-1 text-sm font-semibold text-gray-700">{tk('overview.periodLabel')}</legend>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-1.5">{tk('overview.from')}
                <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} className="px-2 py-1 chic-input" data-testid="input-overview-from" />
              </label>
              <label className="flex items-center gap-1.5">{tk('overview.to')}
                <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} className="px-2 py-1 chic-input" data-testid="input-overview-to" />
              </label>
            </div>
            <p className="mt-1 text-xs text-gray-500">{tk('overview.periodHint')}</p>
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-sm font-semibold text-gray-700">{tk('overview.activitiesLabel')}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {availableActivities.map(a => (
                <label key={a} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={activities.includes(a)}
                    onChange={e => setActivities(prev => (e.target.checked ? [...prev, a] : prev.filter(x => x !== a)))}
                    data-testid={`check-overview-${a}`}
                  />
                  {tk(ACTIVITY_KEY[a])}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={make}
              disabled={busy !== null || activities.length === 0}
              className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-teal-500 to-teal-600 px-5 py-2 font-semibold text-white shadow-lg disabled:opacity-50"
              data-testid="btn-overview-make"
            >
              {busy === 'make' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {busy === 'make' ? tk('overview.making') : tk('overview.make')}
            </button>
          </div>
        </div>
      )}

      {data && edits && data.entries.length === 0 && (
        <div className="space-y-3" data-testid="overview-empty">
          <p className="text-sm text-gray-600">{tk('overview.empty')}</p>
          <button type="button" onClick={() => { setData(null); setEdits(null); }} className="flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:underline">
            <RotateCcw className="h-4 w-4" aria-hidden />{tk('overview.again')}
          </button>
        </div>
      )}

      {data && edits && data.entries.length > 0 && (
        <div className="space-y-6" data-testid="overview-preview">
          <div className="rounded-xl border-l-4 border-teal-300 bg-teal-50 px-4 py-3 text-sm text-teal-900">
            <p>{tk('overview.editHint')}</p>
            <p className="mt-1 text-teal-800/80">{labels.aiNote}</p>
          </div>

          <section>
            <h3 className="mb-2 text-lg font-bold text-gray-900">{labels.index}</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="overview-index">
                <thead>
                  <tr className="border-b border-gray-200 text-left text-gray-600">
                    <th className="py-1 pr-2">{labels.topic}</th>
                    {data.activities.map(a => <th key={a} className="px-2 py-1 text-center">{labels.activity[a]}</th>)}
                    <th className="py-1 pl-2">{labels.dates}</th>
                  </tr>
                </thead>
                <tbody>
                  {edits.topics.map((tp, i) => tp.included && (
                    <tr key={i} className="border-b border-gray-100">
                      <td className="py-1 pr-2">{tp.name?.trim() || labels.otherTopic}</td>
                      {data.activities.map(a => <td key={a} className="px-2 py-1 text-center">{data.index[i]?.counts[a] || '–'}</td>)}
                      <td className="whitespace-nowrap py-1 pl-2 text-gray-600">
                        {fmtDate(data.index[i]?.first ?? undefined)}{data.index[i]?.last && data.index[i]?.last !== data.index[i]?.first ? ` – ${fmtDate(data.index[i]?.last ?? undefined)}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {edits.topics.map((tp, i) => (
            <section key={i} className={`rounded-xl border p-4 ${tp.included ? 'border-gray-200 bg-white' : 'border-dashed border-gray-300 bg-gray-50 opacity-70'}`} data-testid={`overview-topic-${i}`}>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  value={tp.name ?? ''}
                  placeholder={labels.otherTopic}
                  onChange={e => setTopic(i, { name: e.target.value })}
                  className="min-w-0 flex-1 px-3 py-1.5 font-semibold chic-input"
                  aria-label={labels.topic}
                />
                <label className="flex items-center gap-1.5 text-sm text-gray-700">
                  <input type="checkbox" checked={tp.included} onChange={e => setTopic(i, { included: e.target.checked })} data-testid={`check-overview-topic-${i}`} />
                  {tk('overview.include')}
                </label>
              </div>
              <p className="mt-1 text-xs text-gray-500">{tk('overview.notesCount', { count: String(tp.entries.length) })}</p>
              {tp.included && OVERVIEW_BLOCKS.map(b => tp[b].length > 0 && (
                <div key={b} className="mt-3">
                  <h4 className="mb-1 text-sm font-semibold text-gray-700">{labels[b]}</h4>
                  <ul className="space-y-1.5">{tp[b].map((it, j) => itemEditor(it, v => setItem(i, b, j, v), `overview-item-${i}-${b}-${j}`))}</ul>
                </div>
              ))}
            </section>
          ))}

          {edits.patterns.length > 0 && (
            <section>
              <h3 className="mb-2 text-lg font-bold text-gray-900">{labels.patterns}</h3>
              <ul className="space-y-1.5">{edits.patterns.map((it, j) => itemEditor(it, v => setPattern(j, v), `overview-pattern-${j}`))}</ul>
            </section>
          )}

          <section className="space-y-3">
            <div>
              <h3 className="text-lg font-bold text-gray-900">{labels.reflection}</h3>
              <p className="text-sm text-gray-600">{tk('overview.reflectionHint')}</p>
            </div>
            {shownQuestions.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs text-gray-500">{labels.questionsIntro}</p>
                {shownQuestions.map((q, i) => (
                  <label key={i} className="block">
                    <span className="mb-1 block text-sm font-semibold text-gray-700">{q}</span>
                    <textarea
                      value={edits.answers[i] || ''}
                      onChange={e => setEdits(x => x && editAnswer(x, i, e.target.value))}
                      rows={3}
                      className="w-full resize-y px-3 py-2 text-sm chic-input"
                      data-testid={`input-overview-answer-${i}`}
                    />
                  </label>
                ))}
                <AutoTranslatedNotice isTranslating={qTr.isTranslating} isTranslated={qTr.isTranslated} showOriginal={qTr.showOriginal} onToggle={qTr.setShowOriginal} />
              </div>
            )}
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-gray-700">{labels.ownReflection}</span>
              <textarea
                value={edits.reflection}
                onChange={e => setEdits(x => x && ({ ...x, reflection: e.target.value }))}
                rows={4}
                className="w-full resize-y px-3 py-2 text-sm chic-input"
                data-testid="input-overview-reflection"
              />
            </label>
          </section>

          <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
            <button type="button" onClick={downloadDocx} disabled={busy !== null} className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-teal-500 to-teal-600 px-4 py-2 font-semibold text-white shadow disabled:opacity-50" data-testid="btn-overview-docx">
              {busy === 'docx' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileDown className="h-4 w-4" aria-hidden />}
              {tk('overview.downloadWord')}
            </button>
            <button type="button" onClick={printPdf} disabled={busy !== null} className="flex items-center gap-2 rounded-lg border border-teal-200 bg-white px-4 py-2 font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50" data-testid="btn-overview-pdf">
              <Printer className="h-4 w-4" aria-hidden />
              {tk('overview.printPdf')}
            </button>
            <button type="button" onClick={() => { setData(null); setEdits(null); }} className="flex items-center gap-1.5 text-sm font-semibold text-gray-600 hover:underline" data-testid="btn-overview-again">
              <RotateCcw className="h-4 w-4" aria-hidden />{tk('overview.again')}
            </button>
          </div>
          <p className="text-xs text-gray-500">{tk('overview.notStored')}</p>
        </div>
      )}
    </div>
  );
}
