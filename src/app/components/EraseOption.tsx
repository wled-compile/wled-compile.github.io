import { useTranslation } from 'react-i18next';
import { getStore, useStore } from '../store';

/** "Erase the whole flash first" (CMP-38): one choice for the build panel and "Recently built" */
export function EraseOption({ id, label }: { id: string; label: string }) {
  const { t } = useTranslation();
  const erase = useStore((s) => s.erase);
  return (
    <div className="form-check small mb-1">
      <input
        className="form-check-input"
        type="checkbox"
        id={id}
        aria-describedby={`${id}-hint`}
        checked={erase}
        onChange={(e) => getStore().setErase(e.target.checked)}
      />
      <label className="form-check-label" htmlFor={id}>
        {label}
      </label>
      <div className="text-body-secondary" id={`${id}-hint`}>
        {t(erase ? 'app.erase.on' : 'app.erase.off')}
      </div>
    </div>
  );
}
