import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Eraser, Loader2 } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { fetchResetPreview, resetCourseMaterial, type ResetPreview } from '../../services/course-files.service';

// "Opnieuw beginnen": al het cursusmateriaal en alle begrippen weg, de cursus
// zelf blijft (server/courses/courseReset.js). De docent ziet eerst wat weggaat
// en wat blijft, en typt de cursusnaam; de server controleert die ook.

const sameName = (a: string, b: string) => {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  return norm(a) === norm(b);
};

export function ResetMaterialPanel({ courseId, onDone }: { courseId: string; onDone: () => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<ResetPreview | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function start() {
    setOpen(true);
    setPreview(null);
    setTyped('');
    setError(null);
    setDone(false);
    try {
      setPreview(await fetchResetPreview(courseId));
    } catch (e) {
      setError(message(e));
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await resetCourseMaterial(courseId, typed);
      setOpen(false);
      setDone(true);
      onDone();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-gray-200 bg-white px-4 py-3" data-testid="panel-reset-material">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-gray-900">{t('material.reset.title')}</h3>
          <p className="text-sm text-gray-600">{t('material.reset.intro')}</p>
        </div>
        <button
          type="button"
          onClick={() => void start()}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50"
          data-testid="button-reset-material"
        >
          <Eraser className="h-4 w-4" />{t('material.reset.action')}
        </button>
      </div>
      {done && (
        <p className="mt-2 flex items-center gap-2 text-sm text-emerald-800" role="status" data-testid="text-reset-done">
          <CheckCircle2 className="h-4 w-4 shrink-0" />{t('material.reset.done')}
        </p>
      )}

      {open && createPortal(
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="title-reset-material" data-testid="dialog-reset-material">
          <div className="chic-card max-h-full w-full max-w-lg space-y-4 overflow-y-auto p-6">
            <h3 id="title-reset-material" className="flex items-center gap-2 text-lg font-semibold text-gray-900">
              <Eraser className="h-5 w-5 text-red-600" />{t('material.reset.confirmTitle')}
            </h3>
            {!preview && !error && <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" />{t('common.loading')}</p>}
            {preview && (
              <>
                <div className="text-sm text-gray-800">
                  <p className="font-medium">{t('material.reset.goes')}</p>
                  <ul className="list-disc space-y-1 pl-5" data-testid="list-reset-goes">
                    <li>{t('material.bulk.sumFiles', { n: String(preview.files) })}</li>
                    {preview.webSources > 0 && <li>{t('material.bulk.sumWeb', { n: String(preview.webSources), pages: String(preview.webPages) })}</li>}
                    <li>{t('material.reset.sumConcepts', { n: String(preview.concepts) })}</li>
                    {preview.units > 0 && <li>{t('material.reset.sumUnits', { n: String(preview.units) })}</li>}
                    <li>{t('material.reset.sumSettings')}</li>
                  </ul>
                </div>
                <div className="text-sm text-gray-800">
                  <p className="font-medium">{t('material.reset.stays')}</p>
                  <p>{t('material.reset.staysList')}</p>
                </div>
                <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t('material.reset.warning')}
                </p>
                <label className="block space-y-1 text-sm">
                  <span className="text-gray-700">{t('material.bulk.typeName', { name: preview.courseName })}</span>
                  <input
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    autoFocus
                    className="w-full rounded-lg border border-gray-300 px-3 py-2"
                    data-testid="input-reset-name"
                  />
                </label>
              </>
            )}
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} disabled={busy} className="rounded-lg px-4 py-2 text-gray-700 hover:bg-gray-100 disabled:opacity-40">{t('common.cancelAction')}</button>
              <button
                type="button"
                disabled={busy || !preview || !sameName(typed, preview.courseName)}
                onClick={() => void confirm()}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-40"
                data-testid="button-confirm-reset"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eraser className="h-4 w-4" />}{t('material.reset.confirm')}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
