import { useRef } from 'react';
import { ArrowRightLeft, Download, FileUp, RotateCcw, Trash2 } from 'lucide-react';
import { useLanguage } from '../../i18n';
import { Tooltip } from '../help/Tooltip';
import type { CourseFile } from '../../services/course-files.service';

/** De acties bij één bestand: nieuwe versie, doel wijzigen, opnieuw inlezen, downloaden, verwijderen. */
export function FileActions({ file, isRag, busy, onNewVersion, onMove, onReread, onDownload, onDelete }: {
  file: CourseFile;
  /** Leerstof of cursusinformatie: wordt ingelezen. */
  isRag: boolean;
  busy: boolean;
  onNewVersion: (chosen: File) => void;
  onMove: () => void;
  onReread: () => void;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const reading = file.processing_status === 'processing';
  const labelled = 'inline-flex items-center gap-1 whitespace-nowrap text-xs px-2 py-1 rounded-lg border border-gray-200 hover:bg-gray-50 disabled:opacity-50';
  const icon = 'p-1.5 rounded-lg hover:bg-gray-100 disabled:opacity-50';
  return (
    <div className="flex flex-wrap items-center gap-1">
      {!file.isWeb && (
        <>
          <Tooltip label={t('material.version.hint')}>
            <button type="button" disabled={busy || reading} onClick={() => inputRef.current?.click()} className={labelled} data-testid={`button-new-version-${file.id}`}>
              <FileUp className="w-3.5 h-3.5" />{t('material.version.action')}
            </button>
          </Tooltip>
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onNewVersion(f); }}
            data-testid={`input-new-version-${file.id}`}
          />
        </>
      )}
      <button type="button" disabled={busy} onClick={onMove} className={labelled} data-testid={`button-change-purpose-${file.id}`}>
        <ArrowRightLeft className="w-3.5 h-3.5" />{t('material.files.changePurpose')}
      </button>
      {!file.isWeb && isRag && (
        <Tooltip label={t('material.files.retry')}>
          <button type="button" disabled={busy} onClick={onReread} className={icon} data-testid={`button-retry-file-${file.id}`}>
            <RotateCcw className="w-4 h-4 text-gray-600" />
          </button>
        </Tooltip>
      )}
      {!file.isWeb && (
        <Tooltip label={t('material.files.download')}>
          <button type="button" onClick={onDownload} className={icon}><Download className="w-4 h-4 text-gray-600" /></button>
        </Tooltip>
      )}
      <Tooltip label={t('material.files.delete')}>
        <button type="button" disabled={busy} onClick={onDelete} className="p-1.5 rounded-lg hover:bg-red-50 disabled:opacity-50" data-testid={`button-delete-file-${file.id}`}>
          <Trash2 className="w-4 h-4 text-red-600" />
        </button>
      </Tooltip>
    </div>
  );
}
