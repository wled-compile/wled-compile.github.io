import { useTranslation } from 'react-i18next';
import type { Lang } from '../../core/types';
import { resultUrl } from '../build';
import { getStore, useStore } from '../store';

/** "Recently built" (CMP-22): only in this browser, written when a build starts */
export function Recent() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const recent = useStore((s) => s.recent);
  const fmt = (ms: number) =>
    new Date(ms).toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  const icon = { running: '⏳', done: '✅', failed: '❌', timeout: '⌛' } as const;
  return (
    <section className="panel" aria-labelledby="h-recent">
      <h2 id="h-recent">
        {t('app.recent.title')} <span className="badge-soft">{t('app.recent.local')}</span>
      </h2>
      {recent.length === 0 ? (
        <div className="small text-body-secondary">{t('app.recent.none')}</div>
      ) : (
        <ul className="list-unstyled small mb-0" data-testid="recent">
          {recent.map((r) => (
            <li key={r.ident} className="d-flex justify-content-between gap-2 py-1 border-top">
              <span>
                <span aria-label={t(`app.recent.state.${r.state}`)} role="img">
                  {icon[r.state]}
                </span>{' '}
                <span className="mono">{r.env}</span> · {r.ref.type === 'release' ? r.ref.name.replace(/^v(?=\d)/, '') : r.ref.name}
                {r.private && ` · ${t('app.build.private')}`}
                <br />
                <span className="text-body-secondary">{fmt(r.startedAt)}</span>
              </span>
              <span className="text-nowrap">
                {r.state === 'done' && (
                  <>
                    <a href={resultUrl(r, 'wled.bin')} download>
                      wled.bin
                    </a>{' '}
                    ·{' '}
                  </>
                )}
                {r.state === 'timeout' && (
                  <>
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 align-baseline"
                      onClick={() => void getStore().recheck(r.ident)}
                    >
                      {t('app.build.recheck')}
                    </button>{' '}
                    ·{' '}
                  </>
                )}
                <a href={resultUrl(r, 'log.txt')} target="_blank" rel="noopener">
                  {t('app.recent.log')}
                </a>
              </span>
            </li>
          ))}
        </ul>
      )}
      {recent.length > 0 && (
        <button type="button" className="btn btn-link btn-sm p-0 mt-1" onClick={() => getStore().clearRecent()}>
          {t('app.recent.clear')}
        </button>
      )}
    </section>
  );
}
