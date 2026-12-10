import { useTranslation } from 'react-i18next';
import type { Lang, Setting, Value } from '../../core/types';
import { tx } from '../texts';

/** input of one option or usermod define, by its type in the dataset */
export function Control({
  s,
  value,
  onChange,
  id,
  label,
  placeholder,
}: {
  s: Setting;
  value: Value | undefined;
  onChange: (v: Value | undefined) => void;
  id: string;
  label: string;
  /** text of the default value ("Standard: 16") */
  placeholder: string;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;

  if (s.type === 'flag')
    return (
      <div className="form-check form-switch m-0">
        <input
          className="form-check-input"
          type="checkbox"
          role="switch"
          id={id}
          checked={value === true}
          onChange={(e) => onChange(e.target.checked ? true : undefined)}
          aria-label={label}
        />
      </div>
    );

  if (s.type === 'enum' || s.type === 'flagChoice') {
    const values = s.type === 'flagChoice' ? (s.choices ?? []) : (s.values ?? []).map((v) => (typeof v === 'string' ? v : v.value));
    const names = values.map((v, i) => {
      const own = s.valueLabels?.[lang]?.[i];
      const ev = s.values?.[i];
      const name = own ?? (typeof ev === 'object' ? ev.name : undefined);
      return name && name !== v ? `${name} (${v})` : v;
    });
    const cur = typeof value === 'string' ? value : '';
    return (
      <select
        className="form-select form-select-sm"
        id={id}
        value={cur}
        onChange={(e) => onChange(e.target.value || undefined)}
        aria-label={label}
      >
        <option value="">{placeholder}</option>
        {cur && !values.includes(cur) && <option value={cur}>{t('app.opt.unknownValue', { value: cur })}</option>}
        {values.map((v, i) => (
          <option key={v} value={v}>
            {names[i]}
          </option>
        ))}
      </select>
    );
  }

  const numeric = s.type === 'int' || s.type === 'float' || s.type === 'pin';
  return (
    <input
      className="form-control form-control-sm"
      type="text"
      inputMode={numeric ? (s.type === 'float' ? 'decimal' : 'numeric') : undefined}
      id={id}
      value={typeof value === 'string' ? value : ''}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      title={s.help ? tx(s.help, lang) : undefined}
    />
  );
}
