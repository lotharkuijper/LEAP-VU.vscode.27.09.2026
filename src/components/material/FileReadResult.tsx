import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useLanguage } from '../../i18n';
import type { CourseFile } from '../../services/course-files.service';

const MAX_NAMES = 8;

/**
 * Uitkomst van een nieuwe versie of opnieuw inlezen (server/documents/documentReader.js):
 * is het gelukt, en welke begrippen staan niet meer in dit bestand?
 */
export function FileReadResult({ file, onGoToConcepts }: { file: CourseFile; onGoToConcepts: () => void }) {
  const { t } = useLanguage();
  const r = file.lastRead;
  if (!r || file.processing_status === 'processing') return null;
  if (!r.ok) {
    return (
      <p className="flex w-full items-start gap-1.5 text-xs text-red-700" data-testid={`text-read-result-${file.id}`}>
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{t('material.version.failed')}
      </p>
    );
  }
  const names = r.concepts.map((c) => c.name);
  if (names.length === 0) {
    return r.kind === 'version' ? (
      <p className="flex w-full items-start gap-1.5 text-xs text-emerald-800" data-testid={`text-read-result-${file.id}`}>
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />{t('material.version.done')}
      </p>
    ) : null;
  }
  return (
    <div className="flex w-full items-start gap-1.5 text-xs text-amber-900" data-testid={`text-read-result-${file.id}`}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <p>
        {t('material.version.checkConcepts', { n: String(names.length) })}{' '}
        <strong className="font-medium">{names.slice(0, MAX_NAMES).join(', ')}{names.length > MAX_NAMES ? ', …' : ''}</strong>{' '}
        <button type="button" onClick={onGoToConcepts} className="whitespace-nowrap font-medium text-sky-700 hover:underline">
          {t('material.version.toConcepts')}
        </button>
      </p>
    </div>
  );
}
