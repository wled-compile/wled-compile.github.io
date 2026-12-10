import type { Config, CoreOption, Dataset, Setting, Usermod, Value } from './types';

/**
 * Generator of the PlatformIO env text (CMP-01, CMP-23). Same structure as the legacy GenerateEnvText()
 * (tests/fixtures/legacy/index.html): one [env:custom_build] that extends the chosen base environment,
 * own lines (board = …), then build_flags, build_unflags, lib_deps, lib_ignore and custom_usermods.
 * Deliberate differences to the legacy page: docs/compile-abweichungen.md (parity test tests/unit/parity.test.ts).
 */

export const CUSTOM_ENV = 'custom_build';
/** removeUsermods entry: leave out all custom_usermods of the base environment (legacy entry 350) */
export const REMOVE_ALL = '*';

export interface EnvParts {
  /** own lines like `board = esp32dev`, in dataset order */
  lines: string[];
  buildFlags: string[];
  unflags: string[];
  libDeps: string[];
  /** libraries to add to lib_ignore (from CoreOption.libIgnore), without those the base environment ignores already */
  libIgnore: string[];
  /**
   * lib_ignore of the base environment: false = it has none, so the line holds only the new entries; true or
   * undefined (unknown) = the line starts with ${env:<base>.lib_ignore} (PlatformIO resolves it to empty if the
   * base sets none, so the reference is safe when unknown; without it the base entries would be lost)
   */
  baseLibIgnore?: boolean;
  /** null = leave custom_usermods as inherited from the base environment */
  customUsermods: string[] | null;
}

export interface GenerateResult {
  text: string;
  parts: EnvParts;
  /** config entries that this dataset does not know (e.g. loaded from another version); not written */
  skipped: string[];
  /** notes about the result (e.g. base usermods unknown) */
  notes: string[];
}

export interface GenerateContext {
  /**
   * custom_usermods of the base environment as written (bare names, "*" or external lines), from the
   * platformio.ini parser (src/core/envView.ts, CMP-34); undefined = unknown
   */
  baseUsermods?: string[] | undefined;
  /** lib_ignore of the base environment (src/core/envView.ts); null = it has none, undefined = unknown */
  baseLibIgnore?: string[] | null | undefined;
}

/**
 * Folder a custom_usermods entry refers to, by the rule of WLED's pio-scripts/load_usermods.py
 * (find_usermod: <name>, <name>_v2, usermod_v2_<name>); undefined = not a usermod folder of this version
 * (e.g. an external library entry).
 */
export function resolveUsermodFolder(name: string, folders: readonly string[]): string | undefined {
  for (const f of [name, `${name}_v2`, `usermod_v2_${name}`]) if (folders.includes(f)) return f;
  return undefined;
}

/** the -D token or line value of one setting; legacy formatting (GetFlagsAndDepsForSetting) */
export function formatDefine(s: Setting, v: Value): string {
  if (s.type === 'flag' || v === true) return `-D ${s.id}`;
  if (s.type === 'flagChoice') return `-D ${v}`;
  let val = v;
  if (s.type === 'int' || s.type === 'pin' || s.type === 'float') {
    if (val.length === 0) val = '0'; // legacy: empty number field becomes 0
    if (s.type === 'float' && !/f$/i.test(val)) val = val.includes('.') ? `${val}f` : `${val}.f`;
  }
  if (s.type === 'string') val = `'"${val}"'`;
  return `-D ${s.id}=${val}`;
}

function lineOf(o: CoreOption, v: Value): string {
  return `${o.id} = ${v === true ? '' : v}`;
}

const push = (list: string[], items: readonly string[] | undefined) => {
  for (const i of items ?? []) if (i && !list.includes(i)) list.push(i);
};

export function envParts(cfg: Config, ds: Dataset, ctx: GenerateContext = {}): Omit<GenerateResult, 'text'> {
  const parts: EnvParts = { lines: [], buildFlags: [], unflags: [], libDeps: [], libIgnore: [], customUsermods: null };
  const skipped: string[] = [];
  const notes: string[] = [];
  const optIds = new Set(ds.options.map((o) => o.id));
  for (const id of Object.keys(cfg.options)) if (!optIds.has(id)) skipped.push(id);

  for (const o of ds.options) {
    const v = cfg.options[o.id];
    if (v === undefined) continue;
    if (o.kind === 'line') parts.lines.push(lineOf(o, v));
    else if (o.kind === 'flagsRef') parts.buildFlags.push(o.flags ?? '');
    else if (o.kind === 'unflags') parts.unflags.push(o.unflags ?? '');
    else parts.buildFlags.push(formatDefine(o, v));
    push(parts.libIgnore, o.libIgnore);
  }
  // lib_ignore keeps the entries of the base environment; ones it ignores already need no line
  if (ctx.baseLibIgnore !== undefined) {
    parts.baseLibIgnore = ctx.baseLibIgnore !== null;
    const known = new Set(ctx.baseLibIgnore ?? []);
    parts.libIgnore = parts.libIgnore.filter((l) => !known.has(l));
  }

  const umById = new Map(ds.usermods.map((u) => [u.id, u]));
  for (const id of Object.keys(cfg.usermods)) if (!umById.has(id)) skipped.push(`usermod:${id}`);
  const added: string[] = [];
  for (const um of ds.usermods) {
    const choice = cfg.usermods[um.id];
    if (!choice) continue;
    if (choice.add) {
      if (um.method === 'custom_usermods') push(added, [um.folder ?? um.id]);
      else {
        // buildFlags (e.g. ${esp32.AR_build_flags}) already contain the -D USERMOD_… switch
        if (um.buildFlags?.length) parts.buildFlags.push(...um.buildFlags);
        else parts.buildFlags.push(...(um.flags ?? []).map((f) => `-D ${f}`));
        push(parts.libDeps, um.libDeps);
      }
    }
    const defIds = new Set(um.defines.map((d) => d.id));
    for (const k of Object.keys(choice.values)) if (!defIds.has(k)) skipped.push(`${um.id}:${k}`);
    for (const d of um.defines) {
      const v = choice.values[d.id];
      if (v !== undefined) parts.buildFlags.push(formatDefine(d, v));
    }
  }

  // leaving out usermods of the base environment (CMP-34)
  const removeLibs: string[] = [];
  const removeAll = cfg.removeUsermods.includes(REMOVE_ALL);
  for (const id of cfg.removeUsermods) {
    if (id === REMOVE_ALL) continue;
    const um: Usermod | undefined = umById.get(id);
    if (!um) {
      removeLibs.push(id); // a library name of the base env that the dataset does not list
      continue;
    }
    if (um.method === 'flag') parts.unflags.push(...(um.flags ?? []).map((f) => `-D ${f}`));
    else removeLibs.push(um.folder ?? um.id);
  }
  if (added.length || removeLibs.length || removeAll) {
    if (removeAll) parts.customUsermods = [...added];
    else if (ctx.baseUsermods) {
      // base entries may use the short form (BH1750 → BH1750_v2): compare the folders they resolve to
      const folders = ds.usermods.map((u) => u.folder ?? u.id);
      const gone = new Set(removeLibs.map((n) => resolveUsermodFolder(n, folders) ?? n));
      // "*" (all usermods) cannot leave single ones out: keep it and tell the page
      if (ctx.baseUsermods.includes('*') && gone.size) notes.push('base-all-usermods');
      const list = ctx.baseUsermods.filter((u) => u === '*' || !gone.has(resolveUsermodFolder(u, folders) ?? u));
      push(list, added);
      parts.customUsermods = list;
    } else {
      parts.customUsermods = added;
      notes.push('base-usermods-unknown');
    }
  }

  if (cfg.expert.buildFlags.trim()) parts.buildFlags.push(cfg.expert.buildFlags.trim());
  for (const l of cfg.expert.libDeps.split('\n')) if (l.trim()) parts.libDeps.push(l.trim());
  return { parts, skipped, notes };
}

export function renderEnv(env: string, p: EnvParts): string {
  const out = [`[env:${CUSTOM_ENV}]`, `extends = env:${env}`, ...p.lines];
  if (p.buildFlags.length) out.push(`build_flags = \${env:${env}.build_flags} ${p.buildFlags.join(' ')}`);
  if (p.unflags.length) out.push(`build_unflags = ${p.unflags.join(' ')}`);
  if (p.libDeps.length) out.push(`lib_deps = \n  \${env:${env}.lib_deps}\n  ${p.libDeps.join('\n  ')}`);
  if (p.libIgnore.length) {
    const base = p.baseLibIgnore === false ? [] : [`\${env:${env}.lib_ignore}`];
    out.push(`lib_ignore =\n  ${[...base, ...p.libIgnore].join('\n  ')}`);
  }
  if (p.customUsermods) {
    // WLED reads custom_usermods per line: external entries ("name = url", URLs) need their own line
    const external = p.customUsermods.some((u) => /\s|=|:\/\/|@|\//.test(u));
    out.push(
      external ? `custom_usermods =\n  ${p.customUsermods.join('\n  ')}` : `custom_usermods = ${p.customUsermods.join(' ')}`.trimEnd(),
    );
  }
  return out.join('\n');
}

export function generateEnv(cfg: Config, ds: Dataset, ctx: GenerateContext = {}): GenerateResult {
  const r = envParts(cfg, ds, ctx);
  return { ...r, text: renderEnv(cfg.env, r.parts) };
}
