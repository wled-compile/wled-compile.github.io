import { flagTokens } from '../../src/core/flags';

/**
 * Semantic view of a generated env text for the parity test: what PlatformIO gets, independent of
 * order and spacing (deviation D1/D6 in docs/compile-abweichungen.md).
 */
export interface EnvView {
  extends: string;
  lines: Record<string, string>;
  buildFlags: string[];
  unflags: string[];
  libDeps: string[];
  customUsermods: string[] | null;
}

/** split build flags like a shell (shared with the app, src/core/flags.ts) */
export const tokens = flagTokens;

export function parseEnv(text: string): EnvView {
  const v: EnvView = { extends: '', lines: {}, buildFlags: [], unflags: [], libDeps: [], customUsermods: null };
  const rows = text.split('\n');
  let key = '';
  const acc: Record<string, string[]> = {};
  for (const row of rows) {
    if (/^\[.*\]$/.test(row.trim())) continue;
    const m = /^([\w.]+)\s*=\s*(.*)$/.exec(row);
    if (m && !/^\s/.test(row)) {
      key = m[1]!;
      acc[key] = [m[2]!];
    } else if (key) acc[key]!.push(row);
  }
  for (const [k, vals] of Object.entries(acc)) {
    const joined = vals.join('\n');
    if (k === 'extends') v.extends = joined.trim();
    else if (k === 'build_flags') v.buildFlags = tokens(joined).filter((t) => !/^\$\{env:[^}]+\.build_flags\}$/.test(t));
    else if (k === 'build_unflags') v.unflags = tokens(joined);
    else if (k === 'lib_deps') v.libDeps = vals.map((l) => l.trim()).filter((l) => l && !/^\$\{env:[^}]+\.lib_deps\}$/.test(l));
    else if (k === 'custom_usermods') v.customUsermods = joined.split(/\s+/).filter(Boolean);
    else v.lines[k] = joined.trim();
  }
  return v;
}

export interface EnvDiff {
  onlyLegacy: string[];
  onlyNew: string[];
}

/** differences as readable items like "build_flags: -D X=1" */
export function diffEnv(legacy: EnvView, next: EnvView): EnvDiff {
  const items = (e: EnvView) => [
    `extends: ${e.extends}`,
    ...Object.entries(e.lines).map(([k, x]) => `${k} = ${x}`),
    ...e.buildFlags.map((t) => `build_flags: ${t}`),
    ...e.unflags.map((t) => `build_unflags: ${t}`),
    ...e.libDeps.map((t) => `lib_deps: ${t}`),
    ...(e.customUsermods === null ? [] : [`custom_usermods: [${[...e.customUsermods].sort().join(' ')}]`]),
  ];
  const a = items(legacy);
  const b = items(next);
  const minus = (x: string[], y: string[]) => {
    const rest = [...y];
    return x.filter((i) => {
      const k = rest.indexOf(i);
      if (k < 0) return true;
      rest.splice(k, 1);
      return false;
    });
  };
  return { onlyLegacy: minus(a, b), onlyNew: minus(b, a) };
}
