import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Eraser, Loader2, Search } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { cleanCourseLeftovers, fetchCourseLeftovers, LEFTOVER_KINDS, type CourseLeftovers, type LeftoverKind } from '../../services/course-leftovers.service';

type TKey = Parameters<ReturnType<typeof useLanguage>['t']>[0];

// Restanten van cursussen die vóór 2026-12-16 zijn verwijderd
// (server/courses/courseLeftovers.js). Eerst tellen, dan per soort kiezen.
export function CourseLeftoversPanel() {
  const { t } = useLanguage();
  const tk = (k: string, v?: Record<string, string>) => t(k as TKey, v);
  const [found, setFound] = useState<CourseLeftovers | null>(null);
  const [chosen, setChosen] = useState<Set<LeftoverKind>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const present = found ? LEFTOVER_KINDS.filter((k) => found[k] > 0 || (k === 'files' && found.folders > 0)) : [];
  const names = (k: LeftoverKind, f: CourseLeftovers) => (k === 'files' ? f.folderNames : k === 'concepts' ? f.conceptNames : []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const recount = async () => {
    setConfirming(false);
    setChosen(new Set());
    setFound(await fetchCourseLeftovers());
  };
  const count = () => run(async () => { setDone(false); await recount(); });
  const clean = () => run(async () => { await cleanCourseLeftovers([...chosen]); setDone(true); await recount(); });
  const toggle = (k: LeftoverKind, on: boolean) => {
    setConfirming(false);
    setChosen((prev) => { const next = new Set(prev); if (on) next.add(k); else next.delete(k); return next; });
  };

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 bg-white px-4 py-3" data-testid="panel-course-leftovers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-[14rem] flex-1">
          <h3 className="text-sm font-semibold text-gray-900">{t('coursesAdmin.leftovers.title')}</h3>
          <p className="text-sm text-gray-600">{t('coursesAdmin.leftovers.intro')}</p>
        </div>
        <button type="button" onClick={() => void count()} disabled={busy} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50" data-testid="button-count-leftovers">
          {busy && !confirming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{t('coursesAdmin.leftovers.count')}
        </button>
      </div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{error}</p>}
      {done && <p className="flex items-center gap-2 text-sm text-emerald-800" role="status"><CheckCircle2 className="h-4 w-4" />{t('coursesAdmin.leftovers.done')}</p>}
      {found && present.length === 0 && <p className="text-sm text-gray-700" data-testid="text-no-leftovers">{t('coursesAdmin.leftovers.none')}</p>}
      {found && present.length > 0 && (
        <>
          <ul className="space-y-2">
            {present.map((k) => (
              <li key={k} className="text-sm text-gray-800">
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={chosen.has(k)} disabled={busy} onChange={(e) => toggle(k, e.target.checked)} data-testid={`checkbox-leftover-${k}`} />
                  <span>{tk(`coursesAdmin.leftovers.kind.${k}`, { n: String(found[k]), folders: String(found.folders) })}</span>
                </label>
                {names(k, found).length > 0 && (
                  <details className="ml-6 text-xs text-gray-600">
                    <summary className="cursor-pointer">{t('coursesAdmin.leftovers.showNames')}</summary>
                    <p className="mt-1 break-words">{names(k, found).join(', ')}</p>
                  </details>
                )}
              </li>
            ))}
          </ul>
          {confirming ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="min-w-[12rem] flex-1">{t('coursesAdmin.leftovers.warning')}</span>
              <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="rounded-lg px-3 py-1.5 text-gray-700 hover:bg-white">{t('common.cancelAction')}</button>
              <button type="button" onClick={() => void clean()} disabled={busy} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50" data-testid="button-confirm-leftovers">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}{t('coursesAdmin.leftovers.confirm')}
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirming(true)} disabled={busy || chosen.size === 0} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-40" data-testid="button-clean-leftovers">
              <Eraser className="h-4 w-4" />{t('coursesAdmin.leftovers.clean')}
            </button>
          )}
        </>
      )}
      {found && found.sharedConcepts > 0 && (
        <p className="text-xs text-gray-600" data-testid="text-leftover-shared">{t('coursesAdmin.leftovers.shared', { n: String(found.sharedConcepts) })}</p>
      )}
      {found && found.journalEntries > 0 && (
        <p className="text-xs text-gray-600" data-testid="text-leftover-journal">{t('coursesAdmin.leftovers.journal', { n: String(found.journalEntries) })}</p>
      )}
    </section>
  );
}
