import { LEGACY_BASE_PRIVATE, LEGACY_BASE_PUBLIC } from './buildRequest';
import type { Ref } from './types';

/**
 * Backend v2 (CMP-11, CMP-30; server code and workflow in wled-compile-backend): POST v2/build.php with a JSON
 * order, answer { ok, date, ident, runName }. Public results and progress come straight from GitHub, private
 * ones through cs-api/v2/status.php and file.php.
 */

export const V2_BUILD_PUBLIC = `${LEGACY_BASE_PUBLIC}v2/build.php`;
export const V2_BASE_PRIVATE = `${LEGACY_BASE_PRIVATE}v2/`;
export const V2_RESULTS_REPO = 'wled-compile1/myrepo1';
export const V2_WORKFLOW = 'wled-compile-v2.yaml';

export interface V2Order {
  source: string;
  ref: Ref;
  env: string;
  envText: string;
  hacks: number[];
}

export function v2BuildRequest(order: V2Order, ticketQuery?: string): { url: string; body: string } {
  return {
    url: ticketQuery !== undefined ? `${V2_BASE_PRIVATE}build.php?${ticketQuery}` : V2_BUILD_PUBLIC,
    // sent as text/plain: a "simple" request without CORS preflight
    body: JSON.stringify({ source: order.source, ref: order.ref, env: order.env, envText: order.envText, hacks: order.hacks }),
  };
}

export type V2Answer = { ok: true; date: string; ident: string; runName: string } | { ok: false; error: string };

export function parseV2Answer(text: string, privateMode: boolean): V2Answer {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { ok: false, error: text.trim().slice(0, 40) || 'empty' };
  }
  const a = j as Partial<{ ok: boolean; date: string; ident: string; runName: string; error: string }>;
  const identOk = privateMode ? /^01\d{14}[A-Za-z0-9]{10}[0-9a-f]{64}$/ : /^\d{14}[A-Za-z0-9]{10}$/;
  if (
    a.ok === true &&
    typeof a.date === 'string' &&
    /^\d{8}$/.test(a.date) &&
    typeof a.ident === 'string' &&
    identOk.test(a.ident) &&
    typeof a.runName === 'string'
  )
    return { ok: true, date: a.date, ident: a.ident, runName: a.runName };
  return { ok: false, error: typeof a.error === 'string' ? a.error : 'answer' };
}

export type V2File =
  'log.txt' | 'result.json' | 'build-info.json' | 'pio-config.json' | 'bootloader.bin' | 'partitions.bin' | 'boot_app0.bin' | 'wled.bin';

/** where a result file is: public repo over raw (CORS allowed), private over file.php with the signed ident */
export function v2FileUrl(file: V2File | string, date: string, ident: string, privateMode: boolean): string {
  return privateMode
    ? `${V2_BASE_PRIVATE}file.php?name=${encodeURIComponent(file)}&resultdate=${date}&resultid=${ident}`
    : `https://raw.githubusercontent.com/${V2_RESULTS_REPO}/refs/heads/main/${date}/${ident}/${file}`;
}

export function v2StatusUrl(date: string, ident: string): string {
  return `${V2_BASE_PRIVATE}status.php?resultdate=${date}&resultid=${ident}`;
}

/** runs of the day of the public workflow (the run is found by its run-name, CMP-30) */
export function v2RunsUrl(date: string): string {
  const day = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  return `https://api.github.com/repos/${V2_RESULTS_REPO}/actions/workflows/${V2_WORKFLOW}/runs?event=workflow_dispatch&per_page=100&created=%3E%3D${day}`;
}
export const v2JobsUrl = (runId: number) => `https://api.github.com/repos/${V2_RESULTS_REPO}/actions/runs/${runId}/jobs`;

/** progress shown on the page (CMP-03) */
export const PHASES = ['queue', 'prepare', 'source', 'compile', 'store', 'done'] as const;
export type Phase = (typeof PHASES)[number];

/** named steps of wled-compile-v2.yaml → phase; keep in sync with the workflow */
const STEP_PHASE: Record<string, Phase> = {
  'Set up job': 'prepare',
  Prepare: 'prepare',
  'Check order': 'prepare',
  'Set up Python': 'prepare',
  'Install PlatformIO': 'prepare',
  'Set up Node.js': 'prepare',
  'Fetch source': 'source',
  Compile: 'compile',
  Package: 'store',
  'Store result': 'store',
};

export interface StepInfo {
  name: string;
  status: string;
  conclusion?: string | null;
}

/** phase of a run from its job steps: the step in progress, else the one after the last completed */
export function phaseOf(runStatus: string | undefined, steps: readonly StepInfo[]): Phase {
  if (!runStatus || runStatus === 'queued' || runStatus === 'waiting' || runStatus === 'pending' || runStatus === 'requested')
    return 'queue';
  const known = steps.filter((s) => STEP_PHASE[s.name]);
  const running = known.find((s) => s.status === 'in_progress');
  if (running) return STEP_PHASE[running.name]!;
  const done = known.filter((s) => s.status === 'completed');
  const last = done[done.length - 1];
  if (!last) return 'prepare';
  const order = PHASES.indexOf(STEP_PHASE[last.name]!);
  const next = known.find((s) => s.status !== 'completed');
  return next ? STEP_PHASE[next.name]! : PHASES[Math.min(order, PHASES.indexOf('store'))]!;
}
