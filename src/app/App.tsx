import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppFooter, AppHeader, pick, RainbowTitle, type Lang } from '../shared';
import { HeadCard } from './components/HeadCard';
import { ModeBanner } from './components/ModeBanner';
import { Sections } from './components/Sections';
import { Side } from './components/Side';
import { isStale, useCurrentKey, useDerived } from './derived';
import { getStore, useStore } from './store';
import { disclaimerHtml, site, titleColors } from './site';

/** Compile page (CMP-02): one page with collapsible areas, header with source/version/environment, side column. */
export function App() {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<Set<string>>(() => new Set(['leds']));
  useEffect(() => getStore().init(), []);
  const openSection = useCallback((id: string) => setOpen((s) => new Set(s).add(id)), []);
  return (
    <>
      <AppHeader site={site} />
      <main id="main" className="container-xxl compile-page">
        <div className="d-flex flex-wrap align-items-baseline gap-2 mb-2">
          <RainbowTitle text={pick(site.title, i18n.language as Lang)} colors={titleColors} />
          <span className="text-body-secondary small">{t('app.subtitle')}</span>
        </div>
        <ModeBanner />
        <HeadCard />
        <div className="layout">
          <div className="min-w-0">
            <Sections open={open} setOpen={setOpen} />
          </div>
          <Side openSection={openSection} />
        </div>
        <details className="mt-5 small">
          <summary className="text-body-secondary">{t('app.disclaimerTitle')}</summary>
          <p className="mt-2" dangerouslySetInnerHTML={{ __html: disclaimerHtml(i18n.language as Lang) }} />
        </details>
      </main>
      <MobileBar />
      <AppFooter site={site} />
    </>
  );
}

/** bottom bar on phones: counts, "build outdated" (CMP-35) and a jump to the build panel */
function MobileBar() {
  const { t } = useTranslation();
  const d = useDerived();
  const build = useStore((s) => s.build);
  const key = useCurrentKey();
  return (
    <div className="mobilebar" data-testid="mobilebar">
      <span className="small">
        <span className="count">{d.changes.length}</span> {t('app.mobile.changed')} ·{' '}
        <span className="count warn">{d.findings.length}</span> {t('app.mobile.warnings')}
        {isStale(build, key) && (
          <>
            {' '}
            · <strong className="text-warning-emphasis">{t('app.mobile.stale')}</strong>
          </>
        )}
      </span>
      <button
        type="button"
        className="btn btn-primary btn-sm ms-auto"
        onClick={() => document.getElementById('build-panel')?.scrollIntoView({ behavior: 'smooth' })}
      >
        {t('app.mobile.build')}
      </button>
    </div>
  );
}
