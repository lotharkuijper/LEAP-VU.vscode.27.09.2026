import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { intlLocale } from '../../i18n/languages';
import { AdminHint } from '../../components/help/AdminHint';
import { FEATURES, QUESTIONS, loadFeedbackSummary, type FeedbackRole, type FeedbackSummary, type RoleSummary } from '../../lib/leapFeedback';

// Beheer → Feedback (alleen de beheerder van LEAP): de mening van studenten en
// docenten over LEAP, zonder namen (server/feedback/leapFeedback.js).

type TKey = Parameters<ReturnType<typeof useLanguage>['t']>[0];
const k = (s: string) => s as TKey;
const FACES = { 1: '☹️', 2: '😐', 3: '🙂' } as const;

function MoodBar({ s }: { s: RoleSummary }) {
  const total = s.votes || 1;
  const parts: Array<[1 | 2 | 3, string]> = [[1, 'bg-rose-400'], [2, 'bg-amber-300'], [3, 'bg-emerald-400']];
  return (
    <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
      {parts.map(([m, cls]) => <div key={m} className={cls} style={{ width: `${(s.moods[String(m) as '1'] / total) * 100}%` }} />)}
    </div>
  );
}

function RoleBlock({ role, s }: { role: FeedbackRole; s: RoleSummary }) {
  const { t } = useLanguage();
  const pct = (n: number) => (s.votes ? Math.round((n / s.votes) * 100) : 0);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4" data-testid={`feedback-summary-${role}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-900">{t(k(`leapFeedback.admin.${role}s`))}</h3>
        <p className="text-sm text-slate-600">{t(k('leapFeedback.admin.votes'), { n: String(s.votes), d: String(s.detailed) })}</p>
      </div>
      {s.votes > 0 && (
        <>
          <MoodBar s={s} />
          <p className="text-sm text-slate-700">
            {([1, 2, 3] as const).map((m) => `${FACES[m]} ${s.moods[String(m) as '1']} (${pct(s.moods[String(m) as '1'])}%)`).join('   ')}
          </p>
          <table className="w-full text-sm">
            <caption className="text-left text-sm font-medium text-slate-800 pb-1">{t(k('leapFeedback.admin.perMonth'))}</caption>
            <tbody>
              {s.months.map((m) => (
                <tr key={m.period} className="border-t border-slate-100">
                  <td className="py-1 text-slate-600">{m.period}</td>
                  {([1, 2, 3] as const).map((x) => <td key={x} className="py-1">{FACES[x]} {m[String(x) as '1']}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <p className="text-sm font-medium text-slate-800">{t(k('leapFeedback.admin.averages'))}</p>
            <ul className="mt-1 space-y-1 text-sm text-slate-700">
              {QUESTIONS[role].map((q) => (
                <li key={q} className="flex justify-between gap-4">
                  <span>{t(k(`leapFeedback.q.${role}.${q}`))}</span>
                  <span className="whitespace-nowrap font-medium">{s.averages[q]?.avg ?? '–'} <span className="font-normal text-slate-500">(n={s.averages[q]?.n ?? 0})</span></span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-sm font-medium text-slate-800">{t(k(`leapFeedback.q.${role}.features`))}</p>
            <p className="mt-1 text-sm text-slate-700">
              {FEATURES[role].map((f) => `${t(k(`leapFeedback.feature.${f}`))}: ${s.features[f] ?? 0}`).join(' · ')}
            </p>
          </div>
        </>
      )}
    </section>
  );
}

export function LeapFeedbackAdminTab() {
  const { t, lang } = useLanguage();
  const [data, setData] = useState<FeedbackSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyQuotable, setOnlyQuotable] = useState(false);

  useEffect(() => {
    loadFeedbackSummary().then(setData).catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>;
  if (!data) return <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-label={t(k('leapFeedback.admin.loading'))} />;

  const comments = data.comments.filter((c) => !onlyQuotable || c.quoteOk);
  const fmt = new Intl.DateTimeFormat(intlLocale(lang), { year: 'numeric', month: 'long' });

  return (
    <div className="space-y-5" data-testid="tab-leap-feedback">
      <AdminHint variant="intro">{t(k('leapFeedback.admin.intro'))}</AdminHint>
      <div className="grid gap-5 lg:grid-cols-2">
        <RoleBlock role="student" s={data.student} />
        <RoleBlock role="teacher" s={data.teacher} />
      </div>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-900">{t(k('leapFeedback.admin.comments'))} ({comments.length})</h3>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={onlyQuotable} onChange={(e) => setOnlyQuotable(e.target.checked)} data-testid="checkbox-only-quotable" />
            {t(k('leapFeedback.admin.onlyQuotable'))}
          </label>
        </div>
        {comments.length === 0 && <p className="text-sm text-slate-500">{t(k('leapFeedback.admin.noComments'))}</p>}
        <ul className="space-y-3">
          {comments.map((c, i) => (
            <li key={i} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
              <p className="text-xs text-slate-500">
                {FACES[c.mood]} · {t(k(`leapFeedback.admin.${c.role}`))} · {fmt.format(new Date(`${c.period}-01T12:00:00Z`))}
                {c.quoteOk && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-800">{t(k('leapFeedback.admin.quotable'))}</span>}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{c.comment}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
