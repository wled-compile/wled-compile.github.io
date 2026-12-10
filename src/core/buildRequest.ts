import type { Ref, Source } from './types';

/**
 * Build request and results for the legacy endpoints (CMP-29: the new page uses them until the v2 backend
 * is live). Mirrors GeneratorJob() of the legacy page and the PHP side (docs/compile-backend.md):
 * POST <base>gate_post2.php?[ticket params&]repo=…[&hacks=…], body = env text with newlines written as
 * the two characters "\n"; answer "<date>;<ident>" (private: ident followed by a 64-digit hash).
 */

export const LEGACY_BASE_PUBLIC = 'https://wled-api.myhome-control.de/';
export const LEGACY_BASE_PRIVATE = 'https://wled-api.myhome-control.de/cs-api/';
/** public results: files the workflow commits to the public repo (CMP-17) */
export const LEGACY_RESULTS_PUBLIC = 'https://raw.githubusercontent.com/wled-compile1/myrepo1/refs/heads/main/';

/** the archive of a branch or release, without scheme (legacy `repo` parameter) */
export function legacyRepoParam(src: Pick<Source, 'owner' | 'repo' | 'apiOwner'>, ref: Ref, zipballUrl?: string): string {
  // releases: zipball_url of the GitHub API (canonical owner spelling, e.g. MoonModules); branches: the
  // archive URL with the owner as the legacy page wrote it; the gate checks both prefixes case-sensitively
  const url =
    ref.type === 'release'
      ? (zipballUrl ?? `https://api.github.com/repos/${src.apiOwner ?? src.owner}/${src.repo}/zipball/${ref.name}`)
      : `https://github.com/${src.owner}/${src.repo}/archive/refs/heads/${ref.name}.zip`;
  return url.replace('https://', '').replace('http://', '');
}

export interface LegacyBuildRequest {
  url: string;
  body: string;
}

export function legacyBuildRequest(opts: {
  source: Pick<Source, 'owner' | 'repo' | 'apiOwner'>;
  ref: Ref;
  zipballUrl?: string;
  envText: string;
  hacks: readonly number[];
  /** query string of the ticket link (private mode, CMP-18); undefined = public */
  ticketQuery?: string;
  base?: string;
}): LegacyBuildRequest {
  const priv = opts.ticketQuery !== undefined;
  const base = opts.base ?? (priv ? LEGACY_BASE_PRIVATE : LEGACY_BASE_PUBLIC);
  const gate = priv ? `${base}gate_post2.php?${opts.ticketQuery}&` : `${base}gate_post2.php?`;
  const hacks = opts.hacks.length ? `&hacks=${encodeURIComponent(opts.hacks.join(';'))}` : '';
  return {
    url: `${gate}repo=${encodeURIComponent(legacyRepoParam(opts.source, opts.ref, opts.zipballUrl))}${hacks}`,
    body: opts.envText.replaceAll('\n', '\\n'),
  };
}

export type GateAnswer = { ok: true; date: string; ident: string } | { ok: false; error: string };

/**
 * Answer of gate_post2.php. Public: "YYYYMMDD;" + 24 characters (14 digits time + 10 random), private:
 * "YYYYMMDD;" + 26 characters ("01" + time + random) + 64 hex digits (hash proving the ident). Anything
 * else is an error ("ERROR1"…"ERROR4" public, "ERROR" private); same length rule as the legacy page.
 */
export function parseGateAnswer(text: string, privateMode: boolean): GateAnswer {
  const t = text.trim();
  const m = privateMode ? /^(\d{8});(01\d{14}[A-Za-z0-9]{10}[0-9a-f]{64})$/.exec(t) : /^(\d{8});(\d{14}[A-Za-z0-9]{10})$/.exec(t);
  return m ? { ok: true, date: m[1]!, ident: m[2]! } : { ok: false, error: t.slice(0, 40) || 'empty' };
}

export type ResultFile = 'log.txt' | 'wled.bin' | 'manifest_file.json';

/**
 * Where a result file is. Public: raw.githubusercontent.com of the public repo (no load on the server,
 * CMP-30). Private: cs-api/<file>?resultdate=…&resultid=… (rewritten to getfile.php, which checks the hash).
 */
export function legacyResultUrl(file: ResultFile, date: string, ident: string, privateMode: boolean): string {
  return privateMode
    ? `${LEGACY_BASE_PRIVATE}${file}?resultdate=${date}&resultid=${ident}`
    : `${LEGACY_RESULTS_PUBLIC}${date}/${ident}/${file}`;
}
