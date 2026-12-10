import { useTranslation } from 'react-i18next';
import type { Lang } from '../../core/types';
import { useDerived } from '../derived';
import { useStore } from '../store';
import { chipLabel, tx } from '../texts';

/** "What the base environment already sets" (CMP-31, CMP-34), live from the platformio.ini */
export function EnvInfo() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const view = useStore((s) => s.view);
  const mcu = useStore((s) => s.mcu);
  const env = useStore((s) => s.cfg.env);
  const { ds, base } = useDerived();
  const list = (a: readonly string[]) =>
    a.length ? (
      a.map((x, i) => (
        <div key={i} className="mono">
          {x}
        </div>
      ))
    ) : (
      <span className="text-body-secondary">{t('app.env.none')}</span>
    );
  const umNames = base.ids.map((id) => {
    const um = ds?.usermods.find((u) => u.id === id);
    return um ? `${tx(um.label, lang)} (${um.folder ?? um.id})` : id;
  });
  return (
    <details className="mt-2" data-testid="env-info">
      <summary className="small fw-semibold">
        {t('app.env.title')} <span className="mono">{env}</span>
      </summary>
      {!view ? (
        <p className="small text-body-secondary mb-0 mt-1">{t('app.head.loading')}</p>
      ) : (
        <dl className="envinfo small mb-0 mt-1">
          <dt>{t('app.env.board')}</dt>
          <dd>
            {view.board ? (
              <>
                <span className="mono">{view.board}</span>
                {mcu && <> · {chipLabel(mcu)}</>} (
                <a href={view.boardUrl} target="_blank" rel="noopener">
                  {t('app.env.boardLink')}
                </a>
                )
              </>
            ) : (
              <span className="text-body-secondary">{t('app.env.unknown')}</span>
            )}
            {view.board && !mcu && <div className="text-body-secondary">{t('app.env.chipUnknown')}</div>}
          </dd>
          <dt>{t('app.env.boardOptions')}</dt>
          <dd>{list(view.boardOptions.map(([k, v]) => `${k} = ${v}`))}</dd>
          <dt>{t('app.env.flags')}</dt>
          <dd>{list(view.buildFlags)}</dd>
          <dt>{t('app.env.removed')}</dt>
          <dd>{list(view.removedFlags)}</dd>
          <dt>{t('app.env.usermods')}</dt>
          <dd>
            {list([...umNames, ...base.other])}
            {base.all && <div className="text-body-secondary">{t('app.env.allUsermods')}</div>}
          </dd>
          <dt>{t('app.env.libs')}</dt>
          <dd>{list(view.libDeps)}</dd>
          <dt>{t('app.env.chain')}</dt>
          <dd className="mono">{view.chain.map((c) => `[${c}]`).join(' → ')}</dd>
          {view.problems.length > 0 && (
            <>
              <dt className="text-danger">{t('app.env.problems')}</dt>
              <dd>
                {view.problems.map((p, i) => (
                  <div key={i} className="mono text-danger">
                    [{p.section}] {p.option ?? ''}: {p.detail ?? p.kind}
                  </div>
                ))}
              </dd>
            </>
          )}
          <dd className="note mt-1">{t('app.env.note')}</dd>
        </dl>
      )}
    </details>
  );
}
