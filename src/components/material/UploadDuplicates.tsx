import { useLanguage } from '../../i18n';

/** Vraagt per bestand dat er al staat: vervangen of ernaast zetten? (zie findExisting) */
export function UploadDuplicates({ names, keepBoth, onChange }: {
  names: string[];
  keepBoth: Set<string>;
  onChange: (name: string, keep: boolean) => void;
}) {
  const { t } = useLanguage();
  if (names.length === 0) return null;
  return (
    <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950" data-testid="panel-upload-duplicates">
      <p className="font-medium">{t('material.version.existsTitle')}</p>
      <ul className="space-y-1.5">
        {names.map((name) => (
          <li key={name} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 break-all">{name}</span>
            <select
              value={keepBoth.has(name) ? 'add' : 'replace'}
              onChange={(e) => onChange(name, e.target.value === 'add')}
              aria-label={name}
              className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-sm"
              data-testid={`select-duplicate-${name}`}
            >
              <option value="replace">{t('material.version.replace')}</option>
              <option value="add">{t('material.version.add')}</option>
            </select>
          </li>
        ))}
      </ul>
      <p className="text-xs">{t('material.version.hint')}</p>
    </div>
  );
}
