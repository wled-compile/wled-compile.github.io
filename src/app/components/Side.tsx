import { useTranslation } from 'react-i18next';
import type { Dataset, Lang, Value } from '../../core/types';
import { severity } from '../../core/validate';
import { type Change, useDerived } from '../derived';
import { getStore, useStore } from '../store';
import { jumpTo } from '../jump';
import { changeLabel, findingText, rowId, settingOf } from '../texts';
import { BuildPanel } from './BuildPanel';
import { Recent } from './Recent';

function shownValue(c: Change, ds: Dataset | null, cfgValue: Value | undefined, on: string): string {
  if (c.kind !== 'option' && c.kind !== 'define') return '';
  if (cfgValue === true) return on;
  const s = settingOf(ds, c);
  if (s?.secret) return '••••';
  return cfgValue ?? '';
}

/** right column: changes (CMP-02), warnings (CMP-26, 27), build, recently built (CMP-22) */
export function Side({ openSection }: { openSection: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const d = useDerived();
  const cfg = useStore((s) => s.cfg);
  const valueOf = (c: Change): Value | undefined =>
    c.kind === 'option' ? cfg.options[c.id] : c.kind === 'define' ? cfg.usermods[c.usermod]?.values[c.id] : undefined;
  const reset = (c: Change) => {
    const s = getStore();
    if (c.kind === 'option') s.setOption(c.id, undefined);
    else if (c.kind === 'define') s.setDefine(c.usermod, c.id, undefined);
    else if (c.kind === 'usermod') s.setUsermod(c.id, false, false);
    else if (c.kind === 'remove') s.setUsermod(c.id, true, true);
    else if (c.kind === 'hack') s.setHack(c.id, false);
    else s.setExpert(c.field, '');
  };

  return (
    <aside className="side" aria-label={t('app.side.aria')}>
      <section className="panel" aria-labelledby="h-chg">
        <h2 id="h-chg">
          {t('app.side.changed')} <span className="count">{d.changes.length}</span>
        </h2>
        {d.changes.length === 0 ? (
          <div className="small text-body-secondary">{t('app.side.nothingChanged')}</div>
        ) : (
          <ul className="list-unstyled mb-0" data-testid="changes">
            {d.changes.map((c, i) => {
              const label = changeLabel(c, d.ds, lang, t);
              return (
                <li key={i} className="chg">
                  <a href={`#${rowId(c)}`} onClick={(e) => (e.preventDefault(), jumpTo(c, d.ds, openSection))}>
                    {label}
                  </a>
                  <span className="text-nowrap">
                    <span className="mono">{shownValue(c, d.ds, valueOf(c), t('app.opt.on'))}</span>
                    <button
                      type="button"
                      onClick={() => reset(c)}
                      aria-label={t('app.side.resetOne', { name: label })}
                      title={t('app.side.reset')}
                    >
                      ✕
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {d.changes.length > 0 && (
          <button type="button" className="btn btn-link btn-sm p-0 mt-1" onClick={() => getStore().resetAll()}>
            {t('app.side.resetAll')}
          </button>
        )}
      </section>

      {d.findings.length > 0 && (
        <section className="panel" aria-labelledby="h-warn">
          <h2 id="h-warn">
            {t('app.side.warnings')} <span className="count warn">{d.findings.length}</span>
          </h2>
          <div className="d-grid gap-1" data-testid="warnings">
            {d.findings.map((f, i) => (
              <a
                key={i}
                href={`#${rowId(f.target)}`}
                className={`warnbox ${severity(f) === 'danger' ? 'danger' : ''} text-decoration-none`}
                onClick={(e) => (e.preventDefault(), jumpTo(f.target, d.ds, openSection))}
              >
                ⚠ {findingText(f, d.ds, lang, t)}
              </a>
            ))}
          </div>
        </section>
      )}

      <BuildPanel />
      <Recent />
    </aside>
  );
}
