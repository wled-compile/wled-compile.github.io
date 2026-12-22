import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { BuildRecord } from '../build';
import { skipEraseQuestion } from '../eraseQuestion';
import { manifestUrl, ResultGoneError } from '../manifest';

/** browsers accept the port dialog for about 5 s after a click */
const AUTO_OPEN_MS = 4000;
/** only the entry clicked last may open the dialog by itself */
let lastClicked: HTMLButtonElement | null = null;

const release = (url: string) => URL.revokeObjectURL(url);

/**
 * "Install" for one entry of "Recently built" (CMP-37). Nothing is loaded before the first click; that click
 * fetches the package description and then opens the port dialog of ESP Web Tools. The browser only allows
 * that for a few seconds after a click, so on a slow connection the button asks for a second one.
 * `erase` is part of the loaded manifest: render with a key that changes with it.
 */
export function RecentInstall({ record, name, erase }: { record: BuildRecord; name: string; erase: boolean }) {
  const { t } = useTranslation();
  const button = useRef<HTMLButtonElement>(null);
  const [manifest, setManifest] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'again' | 'gone' | 'error'>('idle');

  const clickedAt = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // manifest is set now: the next click reaches <esp-web-install-button>
  useLayoutEffect(() => {
    if (!manifest) return;
    const fresh = lastClicked === button.current && Date.now() - clickedAt.current < AUTO_OPEN_MS;
    if (fresh && navigator.userActivation?.isActive) button.current?.click();
    else setState('again');
    return () => release(manifest);
  }, [manifest]);

  const load = async () => {
    try {
      skipEraseQuestion();
      await import('esp-web-tools/dist/install-button.js');
      const url = await manifestUrl(record, erase);
      if (alive.current) setManifest(url);
      else release(url);
    } catch (e) {
      setState(e instanceof ResultGoneError ? 'gone' : 'error');
    }
  };

  const onClick = (e: MouseEvent) => {
    lastClicked = button.current;
    if (manifest) {
      setState('idle');
      return;
    }
    e.stopPropagation(); // not ready: keep the click away from the install element
    if (state === 'loading') return;
    clickedAt.current = Date.now();
    setState('loading');
    void load();
  };

  return (
    <>
      <esp-web-install-button {...(manifest ? { manifest } : {})} onClickCapture={onClick}>
        <button
          ref={button}
          type="button"
          slot="activate"
          className="btn btn-success btn-sm py-0"
          aria-label={t('app.recent.installOne', { name })}
          aria-busy={state === 'loading'}
          disabled={state === 'gone'}
        >
          ⚡ {t('app.recent.install')}
        </button>
        <span slot="unsupported" />
        <span slot="not-allowed" />
      </esp-web-install-button>
      <span role="status" className="recent-msg">
        {(state === 'again' || state === 'gone' || state === 'error') && t(`app.recent.${state}`)}
      </span>
    </>
  );
}
