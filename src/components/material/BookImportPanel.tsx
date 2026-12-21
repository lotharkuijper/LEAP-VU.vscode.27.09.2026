import { useRef, useState } from 'react';
import { BookOpen, Loader2 } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { BOOK_MAX_BYTES, CourseFilesError, confirmBook, uploadBook, type BookChapter, type BookProposal } from '../../services/course-files.service';
import { AdminHint } from '../help/AdminHint';

// Ruwe schatting voor de docent: twee hoofdstukken tegelijk, een paar seconden per pagina.
const estimateMinutes = (pages: number) => Math.max(1, Math.round((pages * 2) / 60));

const ERROR_KEYS = {
  bookTooBig: 'material.book.error.tooBig',
  bookNotPdf: 'material.book.error.notPdf',
  bookUnreadable: 'material.book.error.unreadable',
  bookTooManyPages: 'material.book.error.tooManyPages',
  bookExpired: 'material.book.error.expired',
  booksUnavailable: 'material.book.error.unavailable',
  bookNothingChosen: 'material.book.error.nothingChosen',
  booksBusy: 'material.book.error.busy',
  bookFailed: 'material.book.error.failed',
} as const;

/**
 * Een boek (of een andere pdf met formules) per hoofdstuk inlezen. LEAP zoekt de
 * hoofdstukken, de docent kiest wat leerstof wordt, en elk hoofdstuk wordt
 * overgetypt ingelezen (server/documents/bookRoutes.js).
 */
export function BookImportPanel({ courseId, onImported }: { courseId: string; onImported: () => void }) {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [proposal, setProposal] = useState<BookProposal | null>(null);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [failed, setFailed] = useState<string[]>([]);

  const errorText = (err: unknown) => {
    const code = err instanceof CourseFilesError ? err.code : undefined;
    if (code && code in ERROR_KEYS) return t(ERROR_KEYS[code as keyof typeof ERROR_KEYS]);
    return err instanceof Error ? err.message : String(err);
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > BOOK_MAX_BYTES) { setError(t('material.book.error.tooBig')); return; }
    setProgress(0);
    try {
      const p = await uploadBook(courseId, file, setProgress);
      setProposal(p);
      setChapters(p.chapters);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProgress(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const chosen = chapters.filter((c) => c.on);
  const chosenPages = chosen.reduce((n, c) => n + c.end - c.start + 1, 0);

  const start = async () => {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    try {
      const r = await confirmBook(courseId, proposal.token, chapters.map((c) => ({ on: c.on, title: c.title })));
      setDone(r.documents.length);
      setFailed(r.failed ?? []);
      setProposal(null);
      onImported();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const update = (i: number, patch: Partial<BookChapter>) => setChapters((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  if (done != null) {
    return (
      <div className="space-y-3" data-testid="book-import-done">
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t('material.book.done', { n: String(done) })}</p>
        {failed.length > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert" data-testid="text-book-failed">{t('material.book.someFailed', { list: failed.join(', ') })}</p>
        )}
        <AdminHint variant="tip">{t('material.book.checkTip')}</AdminHint>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="panel-book-import">
      <AdminHint variant="intro">{t('material.book.intro')}</AdminHint>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-testid="text-book-error">{error}</p>}

      {!proposal && (
        <div>
          <input ref={inputRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => void choose(e.target.files?.[0])} data-testid="input-book-file" />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={progress != null}
            className="btn-primary px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"
            data-testid="button-choose-book"
          >
            {progress != null ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookOpen className="w-4 h-4" />}
            {progress == null
              ? t('material.book.choose')
              : progress < 1 ? t('material.book.uploading', { pct: String(Math.round(progress * 100)) }) : t('material.book.analyzing')}
          </button>
        </div>
      )}

      {proposal && (
        <div className="space-y-3">
          <p className="text-sm text-gray-700">
            {t(proposal.source === 'outline' ? 'material.book.foundOutline' : 'material.book.foundBlocks', { n: String(proposal.chapters.length), pages: String(proposal.pages) })}
          </p>
          <AdminHint variant="tip">{t('material.book.offNote')}</AdminHint>
          <ul className="max-h-80 overflow-y-auto divide-y divide-gray-100 rounded-xl border border-gray-200" data-testid="list-book-chapters">
            {chapters.map((c, i) => (
              <li key={`${c.start}-${i}`} className="flex items-center gap-3 px-3 py-2">
                <input
                  type="checkbox"
                  checked={c.on}
                  onChange={(e) => update(i, { on: e.target.checked })}
                  aria-label={t('material.book.include', { title: c.title })}
                  data-testid={`checkbox-chapter-${i}`}
                />
                <input
                  type="text"
                  value={c.title}
                  onChange={(e) => update(i, { title: e.target.value })}
                  disabled={!c.on}
                  className="flex-1 min-w-0 rounded-lg border border-gray-200 px-2 py-1 text-sm disabled:bg-gray-50 disabled:text-gray-400"
                  aria-label={t('material.book.chapterTitle')}
                  data-testid={`input-chapter-title-${i}`}
                />
                <span className="shrink-0 text-xs text-gray-500">{t('material.book.pages', { start: String(c.start), end: String(c.end) })}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">{t('material.book.estimate', { min: String(estimateMinutes(chosenPages)) })}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setProposal(null); setChapters([]); }} className="px-4 py-2 rounded-xl text-sm bg-gray-100 hover:bg-gray-200" data-testid="button-book-other">
              {t('material.book.other')}
            </button>
            <button
              type="button"
              onClick={() => void start()}
              disabled={busy || chosen.length === 0}
              className="btn-primary px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"
              data-testid="button-book-start"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {t('material.book.start', { n: String(chosen.length) })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
