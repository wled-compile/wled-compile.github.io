import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

/**
 * Runs the legacy compiler page (tests/fixtures/legacy/index.html, unchanged copy of gh-pages 8cd29e0)
 * in jsdom. Network requests (dataset.json, GitHub branches/releases, platformio.ini) are answered
 * from fixtures; timers and requests run in one FIFO queue so the legacy polling (setTimeout 500 ms)
 * finishes immediately and deterministically. Used by the parity test (CMP-01).
 */
const FIXTURES = join(process.cwd(), 'tests/fixtures/legacy');
export const LEGACY_HTML = readFileSync(join(FIXTURES, 'index.html'), 'utf8');
export const LEGACY_DATASET = readFileSync(join(FIXTURES, 'dataset.json'), 'utf8');

export interface LegacyRunInput {
  /** legacy config file content (envtextfield removed, so the page regenerates) */
  config: Record<string, unknown>;
  /** owner/repo of the source as the legacy dataset names it */
  owner: string;
  repo: string;
  /** environments offered by the platformio.ini answer */
  envs: string[];
}

export interface LegacyRunOutput {
  envText: string;
  /** jsonConfig of the page after loading (what "save" would write) */
  saved: Record<string, unknown>;
  alerts: string[];
  /** the build request the page would send (GeneratorJob) */
  request?: { url: string; body: string };
}

type Win = Record<string, unknown> & { eval: (s: string) => unknown; document: Document };

export function createLegacy(search = '?lang=en') {
  const html = LEGACY_HTML.replace(/<script\b[^>]*\bsrc=[^>]*>\s*<\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: `https://wled-compile.github.io/${search}` });
  const w = dom.window as unknown as Win;
  const queue: (() => void)[] = [];
  const alerts: string[] = [];
  let answers: (url: string) => { status: number; body: unknown } = () => ({ status: 404, body: '' });
  const sent: { method: string; url: string; body: string }[] = [];

  w.setTimeout = (fn: () => void) => {
    queue.push(fn);
    return 0;
  };
  w.setInterval = () => 0;
  w.alert = (m: string) => alerts.push(m);
  w.fetch = () => Promise.resolve();
  w.console = { ...console, log: () => {} };
  const modal = class {
    show() {}
  };
  const tooltip = class {};
  w.bootstrap = { Modal: modal, Tooltip: tooltip };
  w.XMLHttpRequest = class {
    readyState = 0;
    status = 0;
    response: unknown = null;
    responseText = '';
    responseType = '';
    onreadystatechange: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    private url = '';
    private method = '';
    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader() {}
    send(body?: string) {
      sent.push({ method: this.method, url: this.url, body: body ?? '' });
      queue.push(() => {
        const a = answers(this.url);
        this.readyState = 4;
        this.status = a.status;
        this.response = a.body;
        this.responseText = typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
        this.onreadystatechange?.call(this);
      });
    }
  };
  const drain = () => {
    for (let i = 0; queue.length && i < 10000; i++) queue.shift()!();
    if (queue.length) throw new Error('legacy page did not settle');
  };
  const script = /<script>([\s\S]*?)<\/script>/.exec(LEGACY_HTML)![1]!;
  answers = (url) => (url === 'dataset.json' ? { status: 200, body: LEGACY_DATASET } : { status: 404, body: '' });
  w.eval(script);
  (w.onload as () => void)();
  drain();
  const doc = w.document;

  function run(input: LegacyRunInput): LegacyRunOutput {
    alerts.length = 0;
    const branch = input.config.branch as { type: string; bname: string };
    answers = (url) => {
      if (url === 'dataset.json') return { status: 200, body: LEGACY_DATASET };
      if (url.includes('/branches'))
        return { status: 200, body: [{ name: 'main' }, ...(branch.type === 'branch' ? [{ name: branch.bname }] : [])] };
      if (url.includes('/releases'))
        return {
          status: 200,
          body:
            branch.type === 'release'
              ? [
                  {
                    tag_name: branch.bname,
                    zipball_url: `https://api.github.com/repos/${input.owner}/${input.repo}/zipball/${branch.bname}`,
                  },
                ]
              : [],
        };
      if (url.endsWith('/platformio.ini')) return { status: 200, body: input.envs.map((e) => `[env:${e}]\nboard = x\n`).join('\n') };
      return { status: 404, body: '' };
    };
    const cfg = { ...input.config };
    delete cfg.envtextfield;
    (w.LoadSetString as (s: string) => void)(JSON.stringify(cfg));
    drain();
    const envText = (doc.getElementById('env-text') as HTMLTextAreaElement).value;
    const saved = JSON.parse(JSON.stringify(w.jsonConfig)) as Record<string, unknown>;
    return { envText, saved, alerts: [...alerts] };
  }

  /**
   * Sets the form like a user (all boxes off, then the given entries) on the already loaded version and
   * regenerates. Much faster than run(), which reloads the whole page state. Returns env text and the
   * file "save" would write (jsonConfig), so the new loader can be checked against it.
   */
  function apply(entries: {
    details?: { id: number; value?: string | undefined }[];
    settings?: { id: number; value?: string | undefined }[];
    usermods?: { id: number; options?: { id: number; value?: string | undefined }[] }[];
  }): LegacyRunOutput {
    alerts.length = 0;
    const ds = JSON.parse(LEGACY_DATASET) as {
      details: { id: number; type: string }[];
      settings: { id: number; type: string }[];
      usermods: { id: number; options?: { id: number; type: string }[] }[];
    };
    for (const cb of doc.querySelectorAll<HTMLInputElement>('input[type=checkbox][id^=checkbox-set]')) cb.checked = false;
    const setVal = (suffix: string, type: string, value: string | undefined) => {
      if (value === undefined) return;
      const num = doc.getElementById(`input-number-${suffix}`) as HTMLInputElement | null;
      const str = doc.getElementById(`input-string-${suffix}`) as HTMLInputElement | HTMLSelectElement | null;
      if ((type === 'number' || type === 'number_float') && num) num.value = value;
      else if (str) {
        if ('options' in str && ![...str.options].some((o) => o.value === value))
          throw new Error(`legacy select ${suffix} has no option ${value}`);
        str.value = value;
      } else throw new Error(`legacy input ${suffix} missing`);
    };
    const check = (id: string) => {
      const cb = doc.getElementById(id) as HTMLInputElement | null;
      if (!cb) throw new Error(`legacy checkbox ${id} missing (entry not offered for this source)`);
      cb.checked = true;
    };
    for (const e of entries.details ?? []) {
      const i = ds.details.findIndex((d) => d.id === e.id);
      check(`checkbox-setDet${i}`);
      setVal(`Det${i}`, ds.details[i]!.type, e.value);
    }
    for (const e of entries.settings ?? []) {
      const i = ds.settings.findIndex((d) => d.id === e.id);
      check(`checkbox-set${i}`);
      setVal(String(i), ds.settings[i]!.type, e.value);
    }
    for (const e of entries.usermods ?? []) {
      const i = ds.usermods.findIndex((d) => d.id === e.id);
      check(`checkbox-setum${i}`);
      for (const o of e.options ?? []) {
        const j = ds.usermods[i]!.options!.findIndex((d) => d.id === o.id);
        check(`checkbox-setUMopt${i}_${j}`);
        setVal(`UMopt${i}_${j}`, ds.usermods[i]!.options![j]!.type, o.value);
      }
    }
    (w.GenerateEnvText as () => void)();
    const envText = (doc.getElementById('env-text') as HTMLTextAreaElement).value;
    const saved = JSON.parse(JSON.stringify(w.jsonConfig)) as Record<string, unknown>;
    return { envText, saved, alerts: [...alerts] };
  }

  /** the request GeneratorJob() sends for the loaded configuration (public or private mode) */
  function buildRequest(privateMode: boolean): { url: string; body: string } {
    sent.length = 0;
    w.generator_state = 'start';
    answers = () => ({ status: 500, body: '' });
    (w.GeneratorJob as (p: boolean) => void)(privateMode);
    const post = sent.find((s) => s.method === 'POST')!;
    queue.length = 0;
    w.generator_state = 'waiting';
    return { url: post.url, body: post.body };
  }

  /** check a hack checkbox like the user would */
  function setHack(index: number, on: boolean) {
    (doc.getElementById(`checkbox-setHack${index}`) as HTMLInputElement).checked = on;
  }

  return { run, apply, buildRequest, setHack, window: w, document: doc };
}
