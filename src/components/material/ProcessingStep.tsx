import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, FileText, Info, Loader2, RotateCcw } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { fetchChunkStats, reprocessFiles, type CourseFile } from '../../services/course-files.service';
import { isRagFile, missesPages, needsAttention } from '../../lib/courseFileRules';
import { formatBytes } from './purposeUi';
import { Tooltip } from '../help/Tooltip';

// Stap 2 "Verwerking": is alle leerstof goed ingelezen? Hier kijk je en lees je
// opnieuw in; vervangen, verplaatsen en verwijderen doe je in stap 1.

export function ProcessingStep({ courseId, files, onChanged }: { courseId: string; files: CourseFile[]; onChanged: () => void }) {
  const { t } = useLanguage();
  const [stats, setStats] = useState<Map<string, { chunks: number; hasPageData: boolean }> | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // De aantallen telt de database (de API geeft een browser hoogstens 1000 rijen per verzoek).
  useEffect(() => {
    let cancelled = false;
    fetchChunkStats(courseId)
      .then((r) => { if (!cancelled) setStats(new Map(r.documents.map((d) => [d.id, d]))); })
      .catch((e) => { if (!cancelled) setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) }); });
    return () => { cancelled = true; };
  }, [courseId, files]);

  const rag = files.filter(isRagFile);
  const chunksOf = (f: CourseFile) => stats?.get(f.id)?.chunks ?? f.total_chunks ?? 0;
  const problems = rag.filter((f) => needsAttention(f, chunksOf(f)));
  const repairable = problems.filter((f) => !f.isWeb);
  const noPages = rag.filter((f) => missesPages(f, stats?.get(f.id)));
  const shown = onlyProblems ? problems : rag;

  const reread = async (docs: CourseFile[]) => {
    setBusy(true);
    try {
      const r = await reprocessFiles(courseId, docs.map((d) => d.id));
      setNotice({ ok: true, text: t('material.files.retryQueued', { n: String(r.queued) }) });
      onChanged();
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  if (rag.length === 0) {
    return (
      <div className="py-12 text-center text-gray-500" data-testid="text-no-rag-files">
        <Info className="mx-auto mb-3 h-12 w-12 text-gray-400" />
        <p>{t('ragStatus.panel.noDocumentsTitle')}</p>
        <p className="mt-1 text-sm">{t('ragStatus.panel.assignRagFolderHint')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-700">
          {t('material.files.count', { n: String(rag.length) })}
          {problems.length > 0 && <span className="ml-2 font-medium text-amber-700">• {t('ragStatus.panel.needAttention', { n: String(problems.length) })}</span>}
        </p>
        <button
          type="button"
          onClick={() => setOnlyProblems((v) => !v)}
          className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${onlyProblems ? 'bg-amber-100 font-medium text-amber-800' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
          data-testid="button-filter-problems"
        >
          {onlyProblems ? t('ragStatus.panel.showAll') : t('ragStatus.panel.showProblems', { n: String(problems.length) })}
        </button>
      </div>

      {notice && (
        <p className={`rounded-lg px-3 py-2 text-sm ${notice.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`} role="status" data-testid="text-processing-notice">{notice.text}</p>
      )}

      {repairable.length > 0 && (
        <div className="flex flex-wrap items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <p className="min-w-[12rem] flex-1 text-sm text-gray-800">{t('material.processing.problems', { n: String(repairable.length) })}</p>
          <button type="button" onClick={() => void reread(repairable)} disabled={busy} className="whitespace-nowrap rounded-lg bg-amber-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-50" data-testid="button-reread-problems">
            {t('material.files.retryAll', { n: String(repairable.length) })}
          </button>
        </div>
      )}

      {noPages.length > 0 && (
        <div className="flex flex-wrap items-start gap-3 rounded-lg border border-indigo-200 bg-indigo-50 p-4">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-indigo-700" />
          <p className="min-w-[12rem] flex-1 text-sm text-gray-800">{t('material.processing.noPages', { n: String(noPages.length) })}</p>
          <button type="button" onClick={() => void reread(noPages)} disabled={busy} className="whitespace-nowrap rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50" data-testid="button-reprocess-missing-pages">
            {t('material.files.retryAll', { n: String(noPages.length) })}
          </button>
        </div>
      )}

      {shown.length === 0 ? (
        <div className="py-12 text-center text-gray-500">
          <CheckCircle className="mx-auto mb-3 h-10 w-10 text-emerald-500" />
          <p className="font-medium text-gray-700">{t('ragStatus.panel.noProblemsTitle')}</p>
          <p className="mt-1 text-sm">{t('ragStatus.panel.noProblemsDesc')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200">
          {shown.map((f) => {
            const chunks = chunksOf(f);
            const attention = needsAttention(f, chunks);
            return (
              <li key={f.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${attention ? 'bg-amber-50' : 'bg-white'}`} data-testid={`row-processing-${f.id}`}>
                <FileText className={`h-5 w-5 shrink-0 ${attention ? 'text-amber-600' : 'text-gray-400'}`} />
                <div className="min-w-[12rem] flex-1">
                  <p className="break-words text-sm font-medium text-gray-900">{f.title}</p>
                  {f.file_size ? <p className="text-xs text-gray-500">{formatBytes(f.file_size)}</p> : null}
                </div>
                <ReadStatus file={f} chunks={chunks} />
                {!f.isWeb && (
                  <Tooltip label={t('material.files.retry')}>
                    <button type="button" onClick={() => void reread([f])} disabled={busy} className="rounded-lg p-2 text-gray-600 hover:bg-gray-100 disabled:opacity-50" data-testid={`button-reprocess-doc-${f.id}`}>
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  </Tooltip>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ReadStatus({ file, chunks }: { file: CourseFile; chunks: number }) {
  const { t } = useLanguage();
  const chip = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs';
  if (file.processing_status === 'processing' || file.processing_status === 'pending') {
    return <span className={`${chip} bg-sky-100 text-sky-800`}><Loader2 className="h-3 w-3 animate-spin" />{t('material.files.status.processing')}</span>;
  }
  if (file.processing_status === 'failed') {
    return <span className={`${chip} bg-red-100 text-red-800`}><AlertTriangle className="h-3 w-3" />{t('material.files.status.failed')}</span>;
  }
  const tone = chunks > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800';
  return <span className={`${chip} ${tone}`}>{chunks > 0 && <CheckCircle className="h-3 w-3" />}{t('material.files.chunks', { n: String(chunks) })}</span>;
}
