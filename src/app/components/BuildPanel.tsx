import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Lang } from '../../core/types';
import { PHASES, v2FileUrl } from '../../core/buildRequestV2';
import { resultUrl, type BuildRecord } from '../build';
import { sourceById } from '../data';
import { isStale, useCurrentKey, useDerived } from '../derived';
import { getStore, useStore } from '../store';
import { usbSupport } from '../support';
import { findingText, tx } from '../texts';

const time = (ms: number, lang: Lang) =>
  new Date(ms).toLocaleTimeString(lang === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' });

/** "Build" panel: summary, start with warning dialog, state, result with flashing (CMP-03, 04, 25, 35) */
export function BuildPanel() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const store = getStore();
  const d = useDerived();
  const cfg = useStore((s) => s.cfg);
  const pio = useStore((s) => s.pio);
  const build = useStore((s) => s.build);
  const starting = useStore((s) => s.starting);
  const startError = useStore((s) => s.startError);
  const ticket = useStore((s) => s.ticket);
  const key = useCurrentKey();
  const dialog = useRef<HTMLDialogElement>(null);
  const priv = ticket?.state === 'ok';
  const running = build?.state === 'running';
  const stale = isStale(build, key);
  const ready = !!d.gen && pio.status === 'ok' && !!cfg.ref.name;
  const src = sourceById(cfg.source);

  const start = () => {
    if (!d.gen) return;
    dialog.current?.close();
    void store.build(d.gen.text);
  };
  const onBuild = () => {
    if (d.findings.length) dialog.current?.showModal();
    else start();
  };

  const verName = cfg.ref.type === 'release' ? cfg.ref.name.replace(/^v(?=\d)/, '') : cfg.ref.name;
  return (
    <section className="panel" id="build-panel" aria-labelledby="h-build">
      <h2 id="h-build">{t('app.build.title')}</h2>
      <div className="small mb-2">
        <span className="text-body-secondary">{t('app.build.builds')}</span> {tx(src.label, lang)} {verName} ·{' '}
        <span className="mono">{cfg.env}</span> · {t('app.build.changes', { count: d.changes.length })}
      </div>
      <button
        type="button"
        className="btn btn-primary w-100"
        onClick={onBuild}
        disabled={!ready || running || starting}
        aria-busy={starting}
      >
        {build && !running ? t('app.build.again') : t('app.build.start')}
        {priv ? ` (${t('app.build.private')})` : ''}
      </button>
      {startError && (
        <div className="warnbox danger small mt-2" role="alert">
          {t('app.build.startError', { error: startError })}
        </div>
      )}
      {build && <BuildState b={build} stale={stale} onRebuild={onBuild} />}

      <dialog ref={dialog} className="warn-dialog" aria-labelledby="warn-title">
        <h2 id="warn-title" className="fs-5">
          ⚠ {t('app.build.warnTitle')}
        </h2>
        <p className="mb-2">{t('app.build.warnText')}</p>
        <ul className="small" data-testid="warn-list">
          {d.findings.map((f, i) => (
            <li key={i}>{findingText(f, d.ds, lang, t)}</li>
          ))}
        </ul>
        <div className="d-flex gap-2 justify-content-end flex-wrap">
          <button type="button" className="btn btn-outline-secondary" onClick={() => dialog.current?.close()} autoFocus>
            {t('app.build.back')}
          </button>
          <button type="button" className="btn btn-warning" onClick={start}>
            {t('app.build.anyway')}
          </button>
        </div>
      </dialog>
    </section>
  );
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
    </>
  );
}

const STEPS = ['accepted', 'running', 'done'] as const;

function BuildState({ b, stale, onRebuild }: { b: BuildRecord; stale: boolean; onRebuild: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const at = time(b.startedAt, lang);
  // v2: the phases of the workflow (CMP-03); legacy: only accepted → running → done
  const list: readonly string[] = b.backend === 'v2' ? PHASES : STEPS;
  const step =
    b.backend === 'v2'
      ? b.state === 'done'
        ? list.length - 1
        : Math.min(PHASES.indexOf(b.phase ?? 'queue'), list.length - 2)
      : b.state === 'running'
        ? 1
        : 2;
  const steps = (
    <div className="steps" aria-hidden="true">
      {list.map((s, i) => (
        <span
          key={s}
          className={
            i < step || (i === step && b.state === 'done')
              ? 'done'
              : i === step
                ? b.state === 'failed' || b.state === 'timeout'
                  ? 'now bg-danger'
                  : 'now'
                : ''
          }
        >
          {t(`app.build.step.${s}`)}
        </span>
      ))}
    </div>
  );
  const staleBox = stale && (
    <div className="warnbox mb-2" role="status" data-testid="stale">
      <strong>⚠ {t('app.build.staleTitle', { time: at })}</strong> {t('app.build.staleText')}
      <button type="button" className="btn btn-warning btn-sm mt-1 w-100" onClick={onRebuild}>
        {t('app.build.rebuild')}
      </button>
    </div>
  );
  const log = (
    <a href={resultUrl(b, 'log.txt')} target="_blank" rel="noopener">
      {t('app.build.log')}
    </a>
  );

  return (
    <div className="mt-2" aria-live="polite" data-testid="build-state" data-state={b.state}>
      {steps}
      {b.state === 'running' && (
        <>
          <p className="small mb-1">
            {t('app.build.runningSince')} <Elapsed since={b.startedAt} /> min · {t('app.build.duration')}
          </p>
          <p className="small mb-0">
            <strong>{t('app.build.mayStayOpen')}</strong> {t('app.build.remembered')}
          </p>
        </>
      )}
      {b.state === 'done' && (
        <>
          {staleBox}
          <div className="warnbox ok mb-2">✅ {stale ? t('app.build.doneAt', { time: at }) : t('app.build.done')}</div>
          <div className={`d-grid gap-1${stale ? ' opacity-75' : ''}`}>
            <FlashButton
              manifest={b.backend === 'v2' ? undefined : resultUrl(b, 'manifest_file.json')}
              record={b}
              label={stale ? t('app.build.flashOld', { time: at }) : t('app.build.flash')}
              stale={stale}
            />
            <a className="btn btn-outline-secondary btn-sm" href={resultUrl(b, 'wled.bin')} download>
              {stale ? t('app.build.downloadOld', { time: at }) : t('app.build.download')}
            </a>
            <span className="small">{log}</span>
          </div>
          <p className="note mt-2 mb-0">{t('app.build.flashNote')}</p>
        </>
      )}
      {b.state === 'failed' && (
        <>
          {staleBox}
          <div className="warnbox danger mb-2">❌ {t('app.build.failed')}</div>
          {b.errorLine && <div className="log mono">{b.errorLine}</div>}
          <p className="small mt-2 mb-0">
            {t('app.build.failedHint')} {log}
          </p>
        </>
      )}
      {b.state === 'timeout' && (
        <>
          <div className="warnbox danger mb-2">{t('app.build.timeout')}</div>
          <p className="small mb-0">
            <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => void getStore().recheck(b.ident)}>
              {t('app.build.recheck')}
            </button>{' '}
            · {log}
          </p>
        </>
      )}
    </div>
  );
}

/** <esp-web-install-button>, loaded on demand (as in Install) */
function FlashButton({
  manifest: given,
  record,
  label,
  stale,
}: {
  manifest: string | undefined;
  record: BuildRecord;
  label: string;
  stale: boolean;
}) {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false);
  const [built, setBuilt] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const support = typeof navigator === 'undefined' ? 'none' : usbSupport();
  useEffect(() => {
    if (support === 'none') return;
    let alive = true;
    void import('esp-web-tools/dist/install-button.js').then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [support]);
  // v2: manifest from build-info.json, made in the browser as in the installer (CMP-07, INS-78)
  useEffect(() => {
    if (given !== undefined || support === 'none') return;
    let alive = true;
    let url: string | null = null;
    void manifestUrl(record).then(
      (u) => {
        url = u;
        if (alive) setBuilt(u);
      },
      () => alive && setBad(true),
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [given, record, support]);
  const manifest = given ?? built;
  if (bad) return <div className="warnbox danger small">{t('app.build.packageBad')}</div>;
  const cls = `btn ${stale ? 'btn-outline-success' : 'btn-success'} w-100`;
  if (support === 'none')
    return (
      <>
        <button type="button" className={cls} disabled>
          ⚡ {label}
        </button>
        <div className="small text-body-secondary">{t('app.browser.none')}</div>
      </>
    );
  if (!ready || !manifest)
    return (
      <button type="button" className={cls} disabled aria-busy="true">
        ⚡ {label}
      </button>
    );
  return (
    <>
      <esp-web-install-button manifest={manifest}>
        <button type="button" slot="activate" className={cls}>
          ⚡ {label}
        </button>
        <span slot="unsupported" />
        <span slot="not-allowed" />
      </esp-web-install-button>
      {support === 'firefox' && <div className="small text-warning-emphasis">{t('app.browser.firefox')}</div>}
    </>
  );
}

/** blob: URL of an ESP Web Tools manifest for a v2 result; parts point to the result files */
async function manifestUrl(r: BuildRecord): Promise<string> {
  const res = await fetch(resultUrl(r, 'build-info.json'), { cache: 'no-store' });
  if (!res.ok) throw new Error('build-info.json');
  const { validateBuildInfo } = await import('../../core/firmware/buildInfo');
  const v = validateBuildInfo(await res.json());
  if (!v.ok) throw new Error(v.errors.join('; '));
  const info = v.value;
  const m = {
    name: `WLED (${info.chip}${info.product_name ? `, ${info.product_name}` : ''})`,
    version: info.version,
    new_install_prompt_erase: false,
    new_install_improv_wait_time: 10,
    builds: [
      {
        chipFamily: info.chip,
        parts: [...info.parts]
          .sort((a, b) => a.offset - b.offset)
          .map((p) => ({ path: v2FileUrl(p.file, r.date, r.ident, r.private), offset: p.offset })),
      },
    ],
  };
  return URL.createObjectURL(new Blob([JSON.stringify(m)], { type: 'application/json' }));
}
