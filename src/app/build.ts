import { legacyBuildRequest, legacyResultUrl, parseGateAnswer } from '../core/buildRequest';
import {
  parseV2Answer,
  phaseOf,
  v2BuildRequest,
  v2FileUrl,
  v2JobsUrl,
  v2RunsUrl,
  v2StatusUrl,
  type Phase,
  type StepInfo,
} from '../core/buildRequestV2';
import type { Fetch } from '../core/github';
import type { Ref, Source } from '../core/types';

/**
 * A build over the legacy endpoints (CMP-29) and the list "recently built" (CMP-22). The server only takes
 * the order; whether the build is ready is read from the result files (CMP-30): log.txt appears when the
 * workflow has finished, wled.bin only when it succeeded. Step-by-step progress (CMP-03) needs the unique
 * run name of the v2 workflow (K6).
 */

export type BuildState = 'running' | 'done' | 'failed' | 'timeout';

export interface BuildRecord {
  date: string;
  ident: string;
  private: boolean;
  /** ms since 1970 */
  startedAt: number;
  finishedAt?: number;
  source: string;
  ref: Ref;
  env: string;
  /** what was sent: compared with the current settings (CMP-35) */
  key: string;
  state: BuildState;
  /** most important line of the log when the build failed */
  errorLine?: string;
  /** backend v2 (K6): run name, run id once found, last known phase (CMP-03) */
  backend?: 'v2';
  runName?: string;
  runId?: number;
  phase?: Phase;
}

/** settings that make a build: same key = same firmware */
export const buildKey = (o: { source: string; ref: Ref; env: string; envText: string; hacks: readonly number[] }) =>
  JSON.stringify([o.source, o.ref.type, o.ref.name, o.env, o.envText, [...o.hacks].sort((a, b) => a - b)]);

export const resultUrl = (
  r: Pick<BuildRecord, 'date' | 'ident' | 'private' | 'backend'>,
  file: 'log.txt' | 'wled.bin' | 'manifest_file.json' | 'build-info.json' | 'result.json',
) => (r.backend === 'v2' ? v2FileUrl(file, r.date, r.ident, r.private) : legacyResultUrl(file as 'log.txt', r.date, r.ident, r.private));

export const POLL_MS = 30_000;
/** the legacy page gave up after 20 minutes; GitHub queues are sometimes slower */
export const TIMEOUT_MS = 30 * 60_000;

export type StartResult = { ok: true; record: BuildRecord } | { ok: false; error: string };

export async function startBuild(
  f: Fetch,
  o: {
    source: Source;
    ref: Ref;
    zipball?: string | undefined;
    env: string;
    envText: string;
    hacks: readonly number[];
    ticketQuery?: string | undefined;
    now?: number;
    backend?: 'legacy' | 'v2';
  },
): Promise<StartResult> {
  if (o.backend === 'v2') return startBuildV2(f, o);
  const req = legacyBuildRequest({
    source: o.source,
    ref: o.ref,
    ...(o.zipball ? { zipballUrl: o.zipball } : {}),
    envText: o.envText,
    hacks: o.hacks,
    ...(o.ticketQuery !== undefined ? { ticketQuery: o.ticketQuery } : {}),
  });
  let text: string;
  try {
    const res = await f(req.url, { method: 'POST', body: req.body, headers: { 'Content-Type': 'text/plain' } });
    text = await res.text();
  } catch {
    return { ok: false, error: 'network' };
  }
  const a = parseGateAnswer(text, o.ticketQuery !== undefined);
  if (!a.ok) return { ok: false, error: a.error };
  return {
    ok: true,
    record: {
      date: a.date,
      ident: a.ident,
      private: o.ticketQuery !== undefined,
      startedAt: o.now ?? Date.now(),
      source: o.source.id,
      ref: o.ref,
      env: o.env,
      key: buildKey({ source: o.source.id, ref: o.ref, env: o.env, envText: o.envText, hacks: o.hacks }),
      state: 'running',
    },
  };
}

/** the line of a PlatformIO log that explains a failure best */
export function mainErrorLine(log: string): string | undefined {
  const lines = log.split(/\r?\n/);
  return (
    lines.find((l) => /:\d+:\d+: (fatal )?error:/.test(l)) ??
    lines.find((l) => /\berror\b/i.test(l) && !/^\s*-D/.test(l)) ??
    lines.find((l) => /\[FAILED\]/.test(l))
  )?.trim();
}

async function exists(f: Fetch, url: string): Promise<boolean | undefined> {
  try {
    const res = await f(url, { method: 'HEAD', cache: 'no-store' });
    if (res.ok) return true;
    return res.status === 404 ? false : undefined;
  } catch {
    return undefined;
  }
}

/** one check of a running build; returns the record unchanged while nothing is there yet */
export async function checkBuild(f: Fetch, r: BuildRecord, now = Date.now()): Promise<BuildRecord> {
  if (r.state !== 'running' && r.state !== 'timeout') return r;
  if (r.backend === 'v2') return checkBuildV2(f, r, now);
  const log = await exists(f, resultUrl(r, 'log.txt'));
  if (log !== true) return now - r.startedAt > TIMEOUT_MS ? { ...r, state: 'timeout' } : r;
  const bin = await exists(f, resultUrl(r, 'wled.bin'));
  if (bin === true) return { ...r, state: 'done', finishedAt: now };
  if (bin === undefined) return r;
  let errorLine: string | undefined;
  try {
    const res = await f(resultUrl(r, 'log.txt'), { cache: 'no-store' });
    if (res.ok) errorLine = mainErrorLine(await res.text());
  } catch {
    /* the link to the log is still shown */
  }
  return { ...r, state: 'failed', finishedAt: now, ...(errorLine ? { errorLine } : {}) };
}

/* ---------- backend v2 (K6) ---------- */

type StartOptions = Parameters<typeof startBuild>[1];

async function startBuildV2(f: Fetch, o: StartOptions): Promise<StartResult> {
  const priv = o.ticketQuery !== undefined;
  const req = v2BuildRequest({ source: o.source.id, ref: o.ref, env: o.env, envText: o.envText, hacks: [...o.hacks] }, o.ticketQuery);
  let text: string;
  try {
    const res = await f(req.url, { method: 'POST', body: req.body, headers: { 'Content-Type': 'text/plain' } });
    text = await res.text();
  } catch {
    return { ok: false, error: 'network' };
  }
  const a = parseV2Answer(text, priv);
  if (!a.ok) return { ok: false, error: a.error };
  return {
    ok: true,
    record: {
      date: a.date,
      ident: a.ident,
      private: priv,
      startedAt: o.now ?? Date.now(),
      source: o.source.id,
      ref: o.ref,
      env: o.env,
      key: buildKey({ source: o.source.id, ref: o.ref, env: o.env, envText: o.envText, hacks: o.hacks }),
      state: 'running',
      backend: 'v2',
      runName: a.runName,
      phase: 'queue',
    },
  };
}

async function getJson<T>(f: Fetch, url: string): Promise<{ status: number; json?: T; remaining?: number }> {
  try {
    const res = await f(url, { cache: 'no-store' });
    const rem = res.headers.get('x-ratelimit-remaining');
    const out: { status: number; json?: T; remaining?: number } = { status: res.status };
    if (rem !== null) out.remaining = Number(rem);
    if (res.ok) out.json = (await res.json()) as T;
    return out;
  } catch {
    return { status: 0 };
  }
}

/** GitHub API requests without login are limited (60 per hour): keep a reserve, then only wait for the result */
const API_RESERVE = 5;
let apiRemaining = Infinity;

/**
 * One check of a v2 build: result.json decides done/failed (free, raw or file.php); until then the phase
 * from the job steps (public: GitHub API, private: status.php).
 */
async function checkBuildV2(f: Fetch, r: BuildRecord, now: number): Promise<BuildRecord> {
  const res = await getJson<{ ok?: boolean }>(f, resultUrl(r, 'result.json'));
  if (res.status === 200 && res.json) {
    if (res.json.ok) return { ...r, state: 'done', phase: 'done', finishedAt: now };
    let errorLine: string | undefined;
    try {
      const log = await f(resultUrl(r, 'log.txt'), { cache: 'no-store' });
      if (log.ok) errorLine = mainErrorLine(await log.text());
    } catch {
      /* the link to the log is still shown */
    }
    return { ...r, state: 'failed', finishedAt: now, ...(errorLine ? { errorLine } : {}) };
  }
  let next: BuildRecord = r;
  if (r.private) {
    const st = await getJson<{ found?: boolean; status?: string; steps?: StepInfo[] }>(f, v2StatusUrl(r.date, r.ident));
    if (st.json?.found) next = { ...r, phase: phaseOf(st.json.status, st.json.steps ?? []) };
  } else if (apiRemaining > API_RESERVE && r.runName) {
    let runId = r.runId;
    let runStatus: string | undefined;
    if (runId === undefined) {
      const runs = await getJson<{ workflow_runs?: { id: number; display_title?: string; status?: string }[] }>(f, v2RunsUrl(r.date));
      if (runs.remaining !== undefined) apiRemaining = runs.remaining;
      const run = runs.json?.workflow_runs?.find((x) => x.display_title === r.runName);
      runId = run?.id;
      runStatus = run?.status;
    }
    if (runId !== undefined && apiRemaining > API_RESERVE) {
      const jobs = await getJson<{ jobs?: { status?: string; steps?: StepInfo[] }[] }>(f, v2JobsUrl(runId));
      if (jobs.remaining !== undefined) apiRemaining = jobs.remaining;
      const job = jobs.json?.jobs?.[0];
      if (job) next = { ...r, runId, phase: phaseOf(job.status ?? runStatus, job.steps ?? []) };
      else next = { ...r, runId };
    }
  }
  return now - r.startedAt > TIMEOUT_MS ? { ...next, state: 'timeout' } : next;
}

/** test helper: forget the remembered rate limit */
export const resetApiBudget = () => {
  apiRemaining = Infinity;
};

/* ---------- "recently built" (CMP-22): written only when the user starts a build, never sent anywhere ---------- */

export const RECENT_KEY = 'wled-compile:builds';
const MAX_RECENT = 20;

export function readRecent(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): BuildRecord[] {
  try {
    const v = JSON.parse(storage?.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as BuildRecord[]).filter((r) => typeof r?.ident === 'string' && typeof r?.date === 'string') : [];
  } catch {
    return [];
  }
}

export function writeRecent(list: readonly BuildRecord[], storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = safeStorage()) {
  try {
    if (!list.length) storage?.removeItem(RECENT_KEY);
    else storage?.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch {
    /* storage blocked or full: the list lives for this visit only */
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
