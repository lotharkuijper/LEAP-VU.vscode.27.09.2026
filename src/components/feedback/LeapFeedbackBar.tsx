import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useLanguage } from '../../i18n';
import {
  COMMENT_MAX, FEATURES, QUESTIONS, loadFeedbackStatus, sendDetails, sendMood,
  type FeedbackRole, type FeedbackStatus, type Mood,
} from '../../lib/leapFeedback';

// Dashboard, linksonder: "Hoe vind je LEAP?" met drie smileys, één keer per maand.
// Na een klik kan, als de gebruiker wil, een korte vragenlijst volgen. Het venster
// komt alleen na een klik, nooit vanzelf (LEAP is altijd de keuze van de gebruiker).

type TKey = Parameters<ReturnType<typeof useLanguage>['t']>[0];
const k = (s: string) => s as TKey;

const MOOD_FACES: Array<{ mood: Mood; face: string; key: string }> = [
  { mood: 1, face: '☹️', key: 'sad' },
  { mood: 2, face: '😐', key: 'neutral' },
  { mood: 3, face: '🙂', key: 'happy' },
];

type Step = 'closed' | 'ask' | 'form' | 'sent';

export function LeapFeedbackBar() {
  const { t } = useLanguage();
  const [status, setStatus] = useState<FeedbackStatus | null>(null);
  const [step, setStep] = useState<Step>('closed');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [features, setFeatures] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const [quoteOk, setQuoteOk] = useState(false);

  useEffect(() => {
    let alive = true;
    loadFeedbackStatus().then((s) => { if (alive) setStatus(s); }).catch(() => { /* geen balk */ });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (step === 'closed') return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setStep('closed'); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  if (!status?.available || !status.role) return null;
  const role: FeedbackRole = status.role;
  const done = status.current?.hasDetails;
  if (!status.canVote && done && step === 'closed') return null;

  const vote = async (mood: Mood) => {
    setBusy(true);
    setError(null);
    try {
      const r = await sendMood(mood);
      setStatus({ ...status, canVote: false, current: { id: r.id, mood, hasDetails: false } });
      setStep('ask');
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'alreadyVoted') setStatus({ ...status, canVote: false });
      else setError(t(k('leapFeedback.error')));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await sendDetails({ answers, features, comment, quoteOk });
      setStatus({ ...status, current: status.current ? { ...status.current, hasDetails: true } : null });
      setStep('sent');
    } catch {
      setError(t(k('leapFeedback.error')));
    } finally {
      setBusy(false);
    }
  };

  const scaleLabels = (q: string) => (q === 'recommend'
    ? [t(k('leapFeedback.scale.recommendLow')), t(k('leapFeedback.scale.recommendHigh'))]
    : [t(k('leapFeedback.scale.low')), t(k('leapFeedback.scale.high'))]);

  return (
    <>
      <section
        className="w-full sm:w-fit rounded-2xl border border-slate-200/70 bg-white/70 backdrop-blur-md px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-slate-100/60"
        aria-label={t(k('leapFeedback.question'))}
        data-testid="section-leap-feedback"
      >
        {status.canVote ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm font-medium text-slate-800">{t(k('leapFeedback.question'))}</p>
            <div className="flex items-center gap-2" role="group" aria-label={t(k('leapFeedback.question'))}>
              {MOOD_FACES.map(({ mood, face, key }) => (
                <button
                  key={mood}
                  type="button"
                  disabled={busy}
                  onClick={() => void vote(mood)}
                  className="flex flex-col items-center rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50"
                  data-testid={`button-mood-${key}`}
                >
                  <span className="text-2xl leading-none" aria-hidden="true">{face}</span>
                  <span className="mt-1 text-xs">{t(k(`leapFeedback.mood.${key}`))}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-sm text-slate-700" data-testid="text-leap-feedback-thanks">
            {t(k('leapFeedback.thanksMonth'))}{' '}
            {!done && (
              <button type="button" onClick={() => setStep('form')} className="font-medium text-sky-700 underline hover:text-sky-900" data-testid="button-leap-feedback-more">
                {t(k('leapFeedback.tellMore'))}
              </button>
            )}
          </p>
        )}
        {error && step === 'closed' && <p className="mt-2 text-xs text-red-700" role="alert">{error}</p>}
      </section>

      {step !== 'closed' && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="title-leap-feedback" data-testid="dialog-leap-feedback">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <h2 id="title-leap-feedback" className="text-base font-semibold text-slate-900">
                {step === 'form' ? t(k('leapFeedback.formTitle')) : t(k('leapFeedback.thanks'))}
              </h2>
              <button type="button" onClick={() => setStep('closed')} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label={t(k('leapFeedback.close'))} data-testid="button-leap-feedback-close">
                <X className="h-5 w-5" />
              </button>
            </div>

            {step === 'ask' && (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-slate-700">{t(k('leapFeedback.askMore'))}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setStep('form')} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700" data-testid="button-leap-feedback-yes">
                    {t(k('leapFeedback.yes'))}
                  </button>
                  <button type="button" onClick={() => setStep('closed')} className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50" data-testid="button-leap-feedback-no">
                    {t(k('leapFeedback.no'))}
                  </button>
                </div>
              </div>
            )}

            {step === 'form' && (
              <form className="mt-3 space-y-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
                {QUESTIONS[role].map((q) => {
                  const [low, high] = scaleLabels(q);
                  return (
                    <fieldset key={q} data-testid={`question-${q}`}>
                      <legend className="text-sm font-medium text-slate-800">{t(k(`leapFeedback.q.${role}.${q}`))}</legend>
                      <div className="mt-2 flex items-center gap-2">
                        <span className="w-24 text-right text-xs text-slate-500">{low}</span>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <label key={n} className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border text-sm ${answers[q] === n ? 'border-sky-600 bg-sky-600 text-white' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>
                            <input type="radio" name={q} value={n} checked={answers[q] === n} onChange={() => setAnswers((a) => ({ ...a, [q]: n }))} className="sr-only" />
                            {n}
                          </label>
                        ))}
                        <span className="w-24 text-xs text-slate-500">{high}</span>
                      </div>
                    </fieldset>
                  );
                })}

                <fieldset>
                  <legend className="text-sm font-medium text-slate-800">{t(k(`leapFeedback.q.${role}.features`))}</legend>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    {FEATURES[role].map((f) => (
                      <label key={f} className="flex items-center gap-1.5 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          checked={features.includes(f)}
                          onChange={(e) => setFeatures((fs) => (e.target.checked ? [...fs, f] : fs.filter((x) => x !== f)))}
                          data-testid={`feature-${f}`}
                        />
                        {t(k(`leapFeedback.feature.${f}`))}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div>
                  <label htmlFor="leap-feedback-comment" className="text-sm font-medium text-slate-800">{t(k('leapFeedback.commentLabel'))}</label>
                  <textarea
                    id="leap-feedback-comment"
                    value={comment}
                    onChange={(e) => setComment(e.target.value.slice(0, COMMENT_MAX))}
                    rows={4}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
                    data-testid="input-leap-feedback-comment"
                  />
                  <p className="text-xs text-slate-500">{t(k('leapFeedback.commentHint'))}</p>
                  {comment.trim() && (
                    <label className="mt-2 flex items-start gap-2 text-sm text-slate-700">
                      <input type="checkbox" checked={quoteOk} onChange={(e) => setQuoteOk(e.target.checked)} className="mt-0.5" data-testid="checkbox-leap-feedback-quote" />
                      {t(k('leapFeedback.quoteOk'))}
                    </label>
                  )}
                </div>

                {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50" data-testid="button-leap-feedback-send">
                    {t(k('leapFeedback.send'))}
                  </button>
                  <button type="button" onClick={() => setStep('closed')} className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
                    {t(k('leapFeedback.later'))}
                  </button>
                </div>
              </form>
            )}

            {step === 'sent' && (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-slate-700" data-testid="text-leap-feedback-sent">{t(k('leapFeedback.sent'))}</p>
                <button type="button" onClick={() => setStep('closed')} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700">
                  {t(k('leapFeedback.close'))}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
