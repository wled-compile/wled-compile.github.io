import { useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { Trans, useTranslation } from 'react-i18next';
import type { LegacyIssue } from '../../core/legacyConfig';
import type { Config, Lang } from '../../core/types';
import { parseRefKey, refKey, type VersionItem } from '../../core/versions';
import { hacks, loadAllDatasets, loadLegacyMap, loadPreset, presets, sourceById, sources } from '../data';
import { getStore, useStore } from '../store';
import { tx } from '../texts';
import { EnvInfo } from './EnvInfo';

const DATASET_NAME: Record<string, string> = {
  '0.14': 'WLED 0.14.x',
  '0.15': 'WLED 0.15.x',
  '16': 'WLED 16.0.x',
  '16.1': 'WLED 16.1',
  main: 'WLED main',
  mdev: 'MoonModules mdev',
};

function versionLabel(v: VersionItem, recommended: boolean, t: TFunction) {
  const name = v.ref.type === 'release' ? v.ref.name.replace(/^v(?=\d)/, '') : v.ref.name;
  return `${name}${v.prerelease ? ` (${t('app.head.prerelease')})` : ''}${recommended ? ` (${t('app.head.recommended')})` : ''}`;
}

/** source, version, base environment, preset; loading and saving (CMP-01, CMP-12, CMP-21) */
export function HeadCard() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const store = getStore();
  const cfg = useStore((s) => s.cfg);
  const groups = useStore((s) => s.groups);
  const refs = useStore((s) => s.refs);
  const pio = useStore((s) => s.pio);
  const presetId = useStore((s) => s.presetId);
  const fileInput = useRef<HTMLInputElement>(null);
  const [loadMsg, setLoadMsg] = useState<{ ok: boolean; issues: string[] } | null>(null);
  const src = sourceById(cfg.source);
  const item = store.versionItem();
  const envs = pio.status === 'ok' ? pio.value.envs : [];
  const recEnvs = [src.recommended.esp32, src.recommended.esp8266].filter((e) => envs.includes(e));
  const envMissing = pio.status === 'ok' && !pio.value.config.envs().includes(cfg.env);
  const curKey = cfg.ref.name ? refKey(cfg.ref) : '';
  const inList = [...groups.featured, ...groups.moreReleases, ...groups.moreBranches].some((v) => refKey(v.ref) === curKey);

  const onPreset = async (id: string) => {
    setLoadMsg(null);
    if (!id) {
      store.resetAll();
      return;
    }
    store.applyConfig(await loadPreset(id), { presetId: id });
  };

  const onFile = async (file: File) => {
    setLoadMsg(null);
    try {
      const json = JSON.parse(await file.text()) as unknown;
      const { isLegacyConfig, loadLegacyConfig } = await import('../../core/legacyConfig');
      if (isLegacyConfig(json)) {
        const [datasets, map] = await Promise.all([loadAllDatasets(), loadLegacyMap()]);
        const r = loadLegacyConfig(json, { sources, map, datasets, hackIds: hacks.map((h) => h.id) });
        store.applyConfig(r.config, { file: true });
        setLoadMsg({ ok: true, issues: r.issues.map((i) => issueText(i, lang, t)) });
        return;
      }
      const { configSchema } = await import('../../core/schema');
      const parsed = configSchema.safeParse(json);
      if (!parsed.success) throw new Error('format');
      store.applyConfig(parsed.data as Config, { file: true });
      setLoadMsg({ ok: true, issues: [] });
    } catch {
      setLoadMsg({ ok: false, issues: [] });
    }
  };

  const onSave = () => {
    const blob = new Blob([JSON.stringify(cfg, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `wled-compile-${cfg.env || 'config'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <section className="head-card" aria-label={t('app.head.aria')}>
      <div className="head-grid">
        <div>
          <label className="lbl" htmlFor="src">
            {t('app.head.source')}
          </label>
          <select id="src" className="form-select form-select-sm" value={cfg.source} onChange={(e) => store.setSource(e.target.value)}>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {tx(s.label, lang)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="lbl" htmlFor="ver">
            {t('app.head.version')} <span className="badge-soft">{t('app.head.live')}</span>
          </label>
          <select
            id="ver"
            className="form-select form-select-sm"
            value={curKey}
            onChange={(e) => store.selectRef(parseRefKey(e.target.value) ?? null)}
            aria-busy={refs.status === 'loading'}
          >
            {!curKey && <option value="">{t('app.head.loading')}</option>}
            {curKey && !inList && <option value={curKey}>{cfg.ref.name}</option>}
            {groups.featured.length > 0 && (
              <optgroup label={t('app.head.featured')}>
                {groups.featured.map((v) => (
                  <option key={refKey(v.ref)} value={refKey(v.ref)}>
                    {versionLabel(v, v === groups.recommended, t)}
                  </option>
                ))}
              </optgroup>
            )}
            {groups.moreReleases.length > 0 && (
              <optgroup label={t('app.head.moreReleases')}>
                {groups.moreReleases.map((v) => (
                  <option key={refKey(v.ref)} value={refKey(v.ref)}>
                    {versionLabel(v, false, t)}
                  </option>
                ))}
              </optgroup>
            )}
            {groups.moreBranches.length > 0 && (
              <optgroup label={t('app.head.moreBranches')}>
                {groups.moreBranches.map((v) => (
                  <option key={refKey(v.ref)} value={refKey(v.ref)}>
                    {v.ref.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <div>
          <label className="lbl" htmlFor="env">
            {t('app.head.env')} <span className="badge-soft">{t('app.head.envLive')}</span>
          </label>
          <select
            id="env"
            className="form-select form-select-sm"
            value={cfg.env}
            onChange={(e) => store.setEnv(e.target.value)}
            disabled={pio.status !== 'ok'}
            aria-busy={pio.status === 'loading'}
          >
            {pio.status !== 'ok' && <option value={cfg.env}>{pio.status === 'loading' ? t('app.head.loading') : cfg.env}</option>}
            {envMissing && <option value={cfg.env}>{t('app.head.envMissingOption', { env: cfg.env })}</option>}
            {recEnvs.length > 0 && (
              <optgroup label={t('app.head.recommendedEnvs')}>
                {recEnvs.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t('app.head.allEnvs')}>
              {envs
                .filter((e) => !recEnvs.includes(e))
                .map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
            </optgroup>
          </select>
        </div>
        <div>
          <label className="lbl" htmlFor="preset">
            {t('app.head.preset')}
          </label>
          <select id="preset" className="form-select form-select-sm" value={presetId} onChange={(e) => void onPreset(e.target.value)}>
            <option value="">{t('app.head.noPreset')}</option>
            <optgroup label="ABC! WLED Controller">
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {tx(p.label, lang)}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
        <div className="head-actions d-flex gap-1">
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => fileInput.current?.click()}
            title={t('app.head.loadTitle')}
          >
            {t('app.head.load')}
          </button>
          <button type="button" className="btn btn-sm btn-secondary" onClick={onSave} title={t('app.head.saveTitle')}>
            {t('app.head.save')}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            className="d-none"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onFile(file);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {refs.status === 'error' && (
        <div className="small mt-2 warnbox" role="status">
          {refs.error instanceof Error && 'kind' in refs.error && refs.error.kind === 'rate-limit'
            ? t('app.head.rateLimit')
            : t('app.head.refsError')}
        </div>
      )}
      {item && !item.exact && (
        <div className="small mt-2 warnbox" role="status" data-testid="ver-hint">
          <Trans
            i18nKey="app.head.nearest"
            values={{ ref: cfg.ref.name, dataset: DATASET_NAME[item.dataset] }}
            components={{ code: <span className="mono" />, b: <strong /> }}
          />
        </div>
      )}
      {item?.exact && item.dataset === '0.14' && <div className="small mt-2 text-body-secondary">{t('app.head.old014')}</div>}
      {pio.status === 'error' && (
        <div className="small mt-2 warnbox danger" role="alert">
          {t('app.head.pioError', { ref: cfg.ref.name })}
        </div>
      )}
      {envMissing && (
        <div className="small mt-2 warnbox danger" role="alert">
          {t('app.head.envMissing', { env: cfg.env })}
        </div>
      )}
      {loadMsg && (
        <div
          className={`small mt-2 warnbox ${loadMsg.ok ? (loadMsg.issues.length ? '' : 'ok') : 'danger'}`}
          role="status"
          data-testid="load-msg"
        >
          {!loadMsg.ok ? (
            t('app.head.loadFailed')
          ) : loadMsg.issues.length ? (
            <>
              <strong>{t('app.head.loadedWithIssues')}</strong>
              <ul className="mb-0 ps-3">
                {loadMsg.issues.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </>
          ) : (
            t('app.head.loaded')
          )}
          <button type="button" className="btn-close btn-sm float-end" aria-label={t('app.close')} onClick={() => setLoadMsg(null)} />
        </div>
      )}
      <EnvInfo />
    </section>
  );
}

function issueText(i: LegacyIssue, lang: Lang, t: TFunction): string {
  const name = 'name' in i && i.name ? i.name.trim() : '';
  switch (i.kind) {
    case 'source-unsupported':
      return t('app.issue.source', { id: i.sourceId });
    case 'unknown-entry':
      return t('app.issue.unknown', { name: name || `#${i.id}` });
    case 'dropped':
      return t('app.issue.dropped', { name: name || `#${i.id}`, note: tx(i.note, lang) });
    case 'not-in-version':
      return t('app.issue.notInVersion', { name: i.newId });
    case 'hack-unknown':
      return t('app.issue.hack', { id: i.id });
  }
}
