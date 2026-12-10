import { resolveUsermodFolder } from './envText';
import { applyUnflags, flagTokens } from './flags';
import type { IniProblem, PioConfig } from './pioIni';

/**
 * "What the base environment already sets" (CMP-31, CMP-34): board with link, board options, effective
 * build flags (build_unflags applied, U5), removed flags, libraries, contained usermods (U6) and where each
 * value comes from. Built on the PlatformIO-compatible parser, so [env], extends lists and tab lines count.
 */

export interface UsermodEntry {
  /** the line or token as written in custom_usermods */
  raw: string;
  /** usermod folder of this version (bare names, resolved like WLED's find_usermod) */
  folder?: string;
  /** external entry ("name = url", URL, registry): passed to lib_deps by WLED */
  external: boolean;
  /** "*": all usermods with library.json */
  all?: boolean;
}

export interface EnvView {
  env: string;
  exists: boolean;
  board?: string;
  platform?: string;
  /** PlatformIO board page; family from the platform of the environment (U10) */
  boardUrl?: string;
  boardOptions: [string, string][];
  buildFlags: string[];
  /** flags of the inherited build_flags that build_unflags removes (U5) */
  removedFlags: string[];
  unflags: string[];
  libDeps: string[];
  /** lib_ignore of the environment; null = none set (not even inherited) */
  libIgnore: string[] | null;
  usermods: UsermodEntry[];
  /** option → section the value comes from */
  origin: Record<string, string>;
  /** sections in lookup order (the environment, its extends, …, [env]) */
  chain: string[];
  problems: IniProblem[];
}

const EXTERNAL = [/^[A-Za-z0-9_.-]+\s*=\s*\S/, /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, /^[^@\s]+@[^@:\s]+:[^:\s]/, /@/, /^[^/\s]+\/[^/\s]+$/];

/** custom_usermods like WLED's load_usermods.py: external entries per line, bare names split at whitespace */
export function parseCustomUsermods(raw: string, folders: readonly string[]): UsermodEntry[] {
  const out: UsermodEntry[] = [];
  for (let line of raw.split('\n')) {
    line = line.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (EXTERNAL.some((r) => r.test(line))) {
      out.push({ raw: line, external: true });
      continue;
    }
    for (const token of line.split(/\s+/)) {
      if (token === '*') out.push({ raw: token, external: false, all: true });
      else {
        const folder = resolveUsermodFolder(token, folders);
        out.push(folder ? { raw: token, folder, external: false } : { raw: token, external: false });
      }
    }
  }
  return out;
}

const str = (v: unknown): string => (Array.isArray(v) ? v.join('\n') : v === null || v === undefined ? '' : String(v));

export function envView(cfg: PioConfig, env: string, usermodFolders: readonly string[] = []): EnvView {
  const section = `env:${env}`;
  const before = cfg.problems.length;
  const exists = cfg.envs().includes(env);
  const opts = cfg.options(section);
  const origin: Record<string, string> = {};
  for (const o of opts) {
    const s = cfg.origin(section, o);
    if (s) origin[o] = s;
  }
  const board = cfg.get(section, 'board');
  const platform = cfg.get(section, 'platform');
  const flags = (cfg.get(section, 'build_flags') as string[] | null) ?? [];
  const unflags = ((cfg.get(section, 'build_unflags') as string[] | null) ?? []).flatMap(flagTokens);
  const { kept, removed } = applyUnflags(flags.flatMap(flagTokens), unflags);
  const view: EnvView = {
    env,
    exists,
    boardOptions: opts
      .filter((o) => o.startsWith('board_build.') || o.startsWith('board_upload.'))
      .map((o) => [o, str(cfg.get(section, o))]),
    buildFlags: kept,
    removedFlags: removed,
    unflags,
    libDeps: (cfg.get(section, 'lib_deps') as string[] | null) ?? [],
    libIgnore: opts.includes('lib_ignore') ? ((cfg.get(section, 'lib_ignore') as string[] | null) ?? []) : null,
    usermods: parseCustomUsermods(str(cfg.get(section, 'custom_usermods')), usermodFolders),
    origin,
    chain: cfg.walk(section).filter((s) => cfg.sections().includes(s)),
    problems: [],
  };
  if (typeof board === 'string') {
    view.board = board;
    const p = typeof platform === 'string' ? platform : '';
    const family = /espressif8266/i.test(p) ? 'espressif8266' : /espressif32/i.test(p) ? 'espressif32' : undefined;
    view.boardUrl = family
      ? `https://docs.platformio.org/en/latest/boards/${family}/${board}.html`
      : 'https://docs.platformio.org/en/latest/boards/index.html';
  }
  if (typeof platform === 'string') view.platform = platform;
  view.problems = cfg.problems.slice(before);
  return view;
}
