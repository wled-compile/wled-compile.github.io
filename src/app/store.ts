import { useSyncExternalStore } from 'react';
import { LEGACY_BASE_PRIVATE } from '../core/buildRequest';
import { mcuOf } from '../core/chip';
import { envView, type EnvView } from '../core/envView';
import { createGithubClient, GithubError, type Fetch, type GithubClient } from '../core/github';
import { parsePio, type PioConfig } from '../core/pioIni';
import { datasetFor } from '../core/sources';
import { emptyConfig, type Config, type Dataset, type DatasetId, type Ref, type Value } from '../core/types';
import { findVersion, refKey, versionGroups, type VersionGroups, type VersionItem } from '../core/versions';
import { checkBuild, POLL_MS, readRecent, startBuild, writeRecent, type BuildRecord } from './build';
import { boards, loadDataset, sourceById, sources } from './data';

/**
 * State of the page and everything that talks to the outside: GitHub (live lists, platformio.ini), the
 * legacy backend (ticket check, build order) and the browser storage for "recently built". Components
 * read it with useStore() and change it only through the actions below.
 */

export type TicketState = 'checking' | 'ok' | 'expired' | 'error' | 'server-error';
export interface Ticket {
  /** the ticket parameters in a fixed order, passed to cs-api (CMP-18) */
  query: string;
  login: string;
  enddate: string;
  state: TicketState;
}

export type Loadable<T> =
  { status: 'idle' } | { status: 'loading' } | { status: 'ok'; value: T } | { status: 'error'; error: GithubError | Error };

export interface PioState {
  key: string;
  config: PioConfig;
  envs: string[];
}

export interface State {
  ticket: Ticket | null;
  cfg: Config;
  refs: Loadable<VersionGroups>;
  /** groups shown while the live list is missing (only the branches named in the rules) */
  groups: VersionGroups;
  dataset: Loadable<{ id: DatasetId; data: Dataset }>;
  pio: Loadable<PioState>;
  /** mcu of the base environment; undefined while unknown */
  mcu: string | undefined;
  view: EnvView | null;
  presetId: string;
  /** the build of this visit (or a running one from before a reload) */
  build: BuildRecord | null;
  starting: boolean;
  startError: string | null;
  recent: BuildRecord[];
  /** erase the whole flash before installing (CMP-38); not stored, every visit starts with "yes" */
  erase: boolean;
}

const TICKET_PARAMS = ['login', 'startdate', 'enddate', 'pwd'] as const;

/**
 * Which backend builds (CMP-29): v2 since it is uploaded and tested (K7, 2026-12-04); "?backend=legacy" still
 * reaches the legacy endpoints while they run in parallel.
 */
export const DEFAULT_BACKEND: 'legacy' | 'v2' = 'v2';
export function backendFromUrl(search: string): 'legacy' | 'v2' {
  const b = new URLSearchParams(search).get('backend');
  return b === 'v2' || b === 'legacy' ? b : DEFAULT_BACKEND;
}

export function ticketFromUrl(search: string): Ticket | null {
  const p = new URLSearchParams(search);
  if (!TICKET_PARAMS.some((k) => p.has(k))) return null;
  const q = new URLSearchParams();
  for (const k of TICKET_PARAMS) q.set(k, p.get(k) ?? '');
  return { query: q.toString(), login: p.get('login') ?? '', enddate: p.get('enddate') ?? '', state: 'checking' };
}

export interface StoreOptions {
  fetch?: Fetch;
  github?: GithubClient;
  search?: string;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
}

export function createStore(opts: StoreOptions = {}) {
  const f: Fetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const gh = opts.github ?? createGithubClient({ fetch: f });
  const now = opts.now ?? (() => Date.now());
  const src0 = sources[0]!;
  const search = opts.search ?? (typeof location === 'undefined' ? '' : location.search);
  const backend = backendFromUrl(search);
  const recent = readRecent();
  const running = recent.find((r) => r.state === 'running') ?? null;

  let state: State = {
    ticket: ticketFromUrl(search),
    cfg: emptyConfig(src0.id, { type: 'branch', name: '' }, src0.recommended.esp32),
    refs: { status: 'idle' },
    groups: versionGroups(src0, null),
    dataset: { status: 'idle' },
    pio: { status: 'idle' },
    mcu: undefined,
    view: null,
    presetId: '',
    build: running,
    starting: false,
    startError: null,
    recent,
    erase: true,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<State> | ((s: State) => Partial<State>)) => {
    state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
    for (const l of listeners) l();
  };
  const get = () => state;

  /* ---------- ticket (CMP-18) ---------- */
  async function checkTicket() {
    const t = state.ticket;
    if (!t) return;
    let result: TicketState = 'server-error';
    try {
      const res = await f(`${LEGACY_BASE_PRIVATE}validate.php?${t.query}`);
      const text = res.ok ? (await res.text()).trim() : '';
      result = text === 'OK' ? 'ok' : text === 'EXPIRED' ? 'expired' : text === 'ERROR' ? 'error' : 'server-error';
    } catch {
      result = 'server-error';
    }
    set((s) => ({ ticket: s.ticket ? { ...s.ticket, state: result } : null }));
  }
  const privateMode = () => state.ticket?.state === 'ok';

  /* ---------- source and version ---------- */
  let refsToken = 0;
  async function loadRefs(keepRef: boolean) {
    const src = sourceById(state.cfg.source);
    const token = ++refsToken;
    set({ refs: { status: 'loading' }, groups: versionGroups(src, null) });
    try {
      const list = await gh.refs(src);
      if (token !== refsToken) return;
      const groups = versionGroups(src, list);
      set({ refs: { status: 'ok', value: groups }, groups });
      if (!keepRef || !state.cfg.ref.name) selectRef(groups.recommended?.ref ?? groups.featured[0]?.ref ?? null);
    } catch (e) {
      if (token !== refsToken) return;
      set({ refs: { status: 'error', error: e instanceof Error ? e : new Error(String(e)) } });
      // without the live list: the branches the rules name still work (raw.githubusercontent.com has no limit)
      if (!keepRef || !state.cfg.ref.name) selectRef(state.groups.featured[0]?.ref ?? null);
    }
  }

  function setSource(id: string) {
    const src = sourceById(id);
    set((s) => ({
      cfg: { ...s.cfg, source: src.id, ref: { type: 'branch', name: '' }, env: src.recommended.esp32 },
      pio: { status: 'idle' },
      view: null,
      mcu: undefined,
      presetId: '',
    }));
    void loadRefs(false);
  }

  /** the entry of the version list (dataset, zipball) for the current ref */
  function versionItem(): VersionItem | undefined {
    const src = sourceById(state.cfg.source);
    const ref = state.cfg.ref;
    if (!ref.name) return undefined;
    return findVersion(state.groups, ref) ?? { ref, ...datasetFor(src, ref) };
  }

  let pioToken = 0;
  function selectRef(ref: Ref | null) {
    if (!ref) return;
    set((s) => ({ cfg: { ...s.cfg, ref } }));
    const item = versionItem();
    if (item) void ensureDataset(item.dataset);
    void loadPio();
  }

  async function ensureDataset(id: DatasetId) {
    if (state.dataset.status === 'ok' && state.dataset.value.id === id) return;
    set({ dataset: { status: 'loading' } });
    try {
      const data = await loadDataset(id);
      if (versionItem()?.dataset !== id) return;
      set({ dataset: { status: 'ok', value: { id, data } } });
      updateEnv();
    } catch (e) {
      set({ dataset: { status: 'error', error: e instanceof Error ? e : new Error(String(e)) } });
    }
  }

  /** platformio.ini and its extra_configs of the chosen version, always live (CMP-34) */
  async function loadPio() {
    const src = sourceById(state.cfg.source);
    const ref = state.cfg.ref;
    const key = `${src.id}:${refKey(ref)}`;
    if (state.pio.status === 'ok' && state.pio.value.key === key) return updateEnv();
    const token = ++pioToken;
    set({ pio: { status: 'loading' }, view: null, mcu: undefined });
    try {
      const main = await gh.rawFile(src, ref, 'platformio.ini');
      if (main === null) throw new GithubError('not-found', 404);
      const files = [{ name: 'platformio.ini', text: main }];
      const first = parsePio(files);
      for (const name of first.extraConfigs()) {
        // glob patterns cannot be listed without the API; plain names are fetched, missing files are skipped like PlatformIO does
        if (/[*?[]/.test(name)) continue;
        const text = await gh.rawFile(src, ref, name);
        if (text !== null) files.push({ name, text });
      }
      if (token !== pioToken) return;
      const config = files.length > 1 ? parsePio(files) : first;
      const hidden = src.hiddenEnvs ?? [];
      const envs = config.envs().filter((e) => !hidden.some((h) => e.includes(h)));
      set({ pio: { status: 'ok', value: { key, config, envs } } });
      if (!config.envs().includes(state.cfg.env)) {
        const rec = [src.recommended.esp32, src.recommended.esp8266].find((e) => envs.includes(e)) ?? envs[0];
        // a loaded file keeps its environment (shown as missing); the default follows the version
        if (!state.presetId && !loadedFromFile && rec) set((s) => ({ cfg: { ...s.cfg, env: rec } }));
      }
      updateEnv();
    } catch (e) {
      if (token !== pioToken) return;
      set({ pio: { status: 'error', error: e instanceof Error ? e : new Error(String(e)) } });
    }
  }

  let loadedFromFile = false;
  let boardToken = 0;
  function updateEnv() {
    if (state.pio.status !== 'ok') return;
    const ds = state.dataset.status === 'ok' ? state.dataset.value.data : null;
    const folders = ds ? ds.usermods.map((u) => u.folder ?? u.id) : [];
    const cfg = state.pio.value.config;
    const view = envView(cfg, state.cfg.env, folders);
    const mcu = mcuOf(cfg.get(`env:${state.cfg.env}`, 'board_build.mcu'), view.board, boards);
    set({ view, mcu });
    if (!mcu && view.board) void boardFromRepo(view.board);
  }

  /** boards defined by WLED itself (boards/<id>.json of the version) */
  async function boardFromRepo(board: string) {
    const token = ++boardToken;
    try {
      const text = await gh.rawFile(sourceById(state.cfg.source), state.cfg.ref, `boards/${board}.json`);
      const mcu = text ? (JSON.parse(text) as { build?: { mcu?: string } }).build?.mcu : undefined;
      if (token === boardToken && mcu && state.view?.board === board) set({ mcu: mcu.toLowerCase() });
    } catch {
      /* chip stays unknown: no chip checks */
    }
  }

  function setEnv(env: string) {
    set((s) => ({ cfg: { ...s.cfg, env } }));
    updateEnv();
  }

  /* ---------- settings ---------- */
  const edit = (fn: (c: Config) => void) =>
    set((s) => {
      const c = structuredClone(s.cfg);
      fn(c);
      return { cfg: c };
    });

  function setOption(id: string, v: Value | undefined) {
    edit((c) => {
      if (v === undefined || v === '') delete c.options[id];
      else c.options[id] = v;
    });
  }

  /** usermod switch; base = the usermod is already part of the base environment (D9) */
  function setUsermod(id: string, on: boolean, base: boolean) {
    edit((c) => {
      if (base) {
        c.removeUsermods = c.removeUsermods.filter((x) => x !== id);
        if (!on) c.removeUsermods.push(id);
        const ch = c.usermods[id];
        if (ch) ch.add = false;
        if (!on) delete c.usermods[id];
      } else if (on) c.usermods[id] = { add: true, values: c.usermods[id]?.values ?? {} };
      else delete c.usermods[id];
    });
  }

  function setDefine(usermod: string, id: string, v: Value | undefined) {
    edit((c) => {
      const ch = (c.usermods[usermod] ??= { add: false, values: {} });
      if (v === undefined || v === '') delete ch.values[id];
      else ch.values[id] = v;
    });
  }

  function setHack(id: number, on: boolean) {
    edit((c) => {
      c.hacks = c.hacks.filter((h) => h !== id);
      if (on) c.hacks.push(id);
      c.hacks.sort((a, b) => a - b);
    });
  }

  function setExpert(field: 'buildFlags' | 'libDeps', text: string) {
    edit((c) => {
      c.expert[field] = text;
    });
  }

  function resetAll() {
    set((s) => ({ cfg: emptyConfig(s.cfg.source, s.cfg.ref, s.cfg.env), presetId: '' }));
  }

  /** a whole configuration (preset or file): source, version and environment follow it */
  function applyConfig(cfg: Config, from: { presetId?: string; file?: boolean }) {
    loadedFromFile = !!from.file;
    const sourceChanged = cfg.source !== state.cfg.source;
    set({ cfg: structuredClone(cfg), presetId: from.presetId ?? '' });
    if (sourceChanged) void loadRefs(true);
    selectRef(cfg.ref);
  }

  /* ---------- build ---------- */
  let timer: unknown = null;
  const every = opts.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));

  function saveRecord(r: BuildRecord) {
    const list = [r, ...state.recent.filter((x) => x.ident !== r.ident)];
    writeRecent(list);
    set((s) => ({ recent: list, build: s.build?.ident === r.ident || !s.build ? r : s.build }));
  }

  async function pollOnce() {
    for (const r of state.recent.filter((x) => x.state === 'running')) {
      const next = await checkBuild(f, r, now());
      if (next !== r) saveRecord(next);
    }
  }
  function ensurePolling() {
    if (timer !== null) return;
    timer = every(() => void pollOnce(), POLL_MS);
  }

  async function build(envText: string) {
    const item = versionItem();
    if (!item || state.starting) return;
    set({ starting: true, startError: null });
    const r = await startBuild(f, {
      source: sourceById(state.cfg.source),
      ref: state.cfg.ref,
      zipball: item.zipball,
      env: state.cfg.env,
      envText,
      hacks: state.cfg.hacks,
      ticketQuery: privateMode() ? state.ticket!.query : undefined,
      now: now(),
      backend,
    });
    if (!r.ok) {
      set({ starting: false, startError: r.error });
      return;
    }
    set({ starting: false, build: r.record });
    saveRecord(r.record);
    ensurePolling();
  }

  /** check a build again (after a timeout or from the list) */
  async function recheck(ident: string) {
    const r = state.recent.find((x) => x.ident === ident);
    if (!r) return;
    const next = await checkBuild(f, { ...r, state: 'running', startedAt: Math.max(r.startedAt, now() - 60_000) }, now());
    saveRecord(next.state === 'running' ? { ...r, state: 'running', startedAt: now() } : next);
    ensurePolling();
  }

  const setErase = (erase: boolean) => set({ erase });

  function clearRecent() {
    writeRecent([]);
    set({ recent: [] });
  }

  function init() {
    void checkTicket();
    void loadRefs(false);
    if (state.recent.some((r) => r.state === 'running')) {
      ensurePolling();
      void pollOnce();
    }
  }

  return {
    get,
    backend,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    init,
    privateMode,
    versionItem,
    setSource,
    selectRef,
    setEnv,
    setOption,
    setUsermod,
    setDefine,
    setHack,
    setExpert,
    resetAll,
    applyConfig,
    build,
    recheck,
    clearRecent,
    setErase,
    /** after the dataset arrives the usermod folders are known: resolve the environment again */
    refreshEnv: updateEnv,
  };
}

export type Store = ReturnType<typeof createStore>;

let current: Store | null = null;
export const getStore = () => (current ??= createStore());
/** tests: start with a fresh store */
export const setStore = (s: Store | null) => {
  current = s;
};

export function useStore<T>(select: (s: State) => T): T {
  const store = getStore();
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
