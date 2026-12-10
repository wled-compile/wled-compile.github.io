import { useMemo } from 'react';
import type { ChipInfo } from '../core/chip';
import { generateEnv, REMOVE_ALL, type GenerateResult } from '../core/envText';
import type { EnvView } from '../core/envView';
import { defineName } from '../core/flags';
import type { Config, Dataset, Usermod } from '../core/types';
import { validate, type Finding } from '../core/validate';
import { buildKey, type BuildRecord } from './build';
import { chips } from './data';
import { useStore } from './store';

/**
 * Values derived from the state: env text, findings, usermods of the base environment and the list of
 * changes (CMP-02). Pure functions, so the tests can call them without React.
 */

export interface BaseUsermods {
  /** dataset usermod ids contained in the base environment */
  ids: string[];
  /** custom_usermods = * : all usermods; single ones cannot be left out */
  all: boolean;
  /** entries the dataset does not know (external libraries, unknown names) */
  other: string[];
}

export function baseUsermods(view: EnvView | null, ds: Dataset | null): BaseUsermods {
  const out: BaseUsermods = { ids: [], all: false, other: [] };
  if (!view || !ds) return out;
  const byFolder = new Map(ds.usermods.map((u) => [u.folder ?? u.id, u]));
  for (const e of view.usermods) {
    if (e.all) {
      out.all = true;
      for (const u of ds.usermods) if (u.method === 'custom_usermods' && !out.ids.includes(u.id)) out.ids.push(u.id);
    } else if (e.folder && byFolder.has(e.folder)) {
      const id = byFolder.get(e.folder)!.id;
      if (!out.ids.includes(id)) out.ids.push(id);
    } else out.other.push(e.raw);
  }
  // usermods of the flag method (0.14, 0.15, mdev): all their -D switches are set by the base environment
  const names = new Set(view.buildFlags.map(defineName).filter((n) => n !== undefined));
  for (const u of ds.usermods)
    if (u.method === 'flag' && u.flags?.length && u.flags.every((f) => names.has(f)) && !out.ids.includes(u.id)) out.ids.push(u.id);
  return out;
}

/** defines the base environment sets: name → value ("" for a plain switch) */
export function baseDefines(view: EnvView | null): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of view?.buildFlags ?? []) {
    const r = /^-D (\w+)(?:=(.*))?$/.exec(t);
    if (r) m.set(r[1]!, r[2] ?? '');
  }
  return m;
}

export type Change =
  | { kind: 'option'; id: string }
  | { kind: 'usermod'; id: string }
  | { kind: 'remove'; id: string }
  | { kind: 'define'; usermod: string; id: string }
  | { kind: 'hack'; id: number }
  | { kind: 'expert'; field: 'buildFlags' | 'libDeps' };

/** every difference from the defaults of the base environment, in page order */
export function changes(cfg: Config, ds: Dataset | null): Change[] {
  const out: Change[] = [];
  const optIds = ds ? ds.options.map((o) => o.id) : Object.keys(cfg.options);
  for (const id of optIds) if (cfg.options[id] !== undefined) out.push({ kind: 'option', id });
  const umIds = ds ? ds.usermods.map((u) => u.id) : Object.keys(cfg.usermods);
  for (const id of umIds) {
    const ch = cfg.usermods[id];
    if (!ch) continue;
    if (ch.add) out.push({ kind: 'usermod', id });
    const defs = ds?.usermods.find((u) => u.id === id)?.defines.map((d) => d.id) ?? Object.keys(ch.values);
    for (const d of defs) if (ch.values[d] !== undefined) out.push({ kind: 'define', usermod: id, id: d });
  }
  for (const id of cfg.removeUsermods) out.push({ kind: 'remove', id });
  for (const id of cfg.hacks) out.push({ kind: 'hack', id });
  if (cfg.expert.buildFlags.trim()) out.push({ kind: 'expert', field: 'buildFlags' });
  if (cfg.expert.libDeps.trim()) out.push({ kind: 'expert', field: 'libDeps' });
  return out;
}

export interface Derived {
  ds: Dataset | null;
  gen: GenerateResult | null;
  findings: Finding[];
  base: BaseUsermods;
  baseDefines: Map<string, string>;
  changes: Change[];
  chip: ChipInfo | undefined;
}

export function derive(cfg: Config, ds: Dataset | null, view: EnvView | null, mcu: string | undefined, publicMode: boolean): Derived {
  const base = baseUsermods(view, ds);
  const defs = baseDefines(view);
  const chip = mcu ? chips[mcu] : undefined;
  const gen = ds
    ? generateEnv(cfg, ds, {
        baseUsermods: view ? view.usermods.map((u) => u.raw) : undefined,
        baseLibIgnore: view ? view.libIgnore : undefined,
      })
    : null;
  const findings = ds
    ? validate(cfg, ds, {
        mcu,
        chip,
        publicMode,
        baseUsermods: base.ids,
        baseDefines: new Set(defs.keys()),
      })
    : [];
  return { ds, gen, findings, base, baseDefines: defs, changes: changes(cfg, ds), chip };
}

export function useDerived(): Derived {
  const cfg = useStore((s) => s.cfg);
  const dataset = useStore((s) => s.dataset);
  const view = useStore((s) => s.view);
  const mcu = useStore((s) => s.mcu);
  const ticket = useStore((s) => s.ticket);
  const ds = dataset.status === 'ok' ? dataset.value.data : null;
  const publicMode = ticket?.state !== 'ok';
  return useMemo(() => derive(cfg, ds, view, mcu, publicMode), [cfg, ds, view, mcu, publicMode]);
}

/** is the usermod part of the build (added, or in the base environment and not left out) */
export function usermodOn(cfg: Config, base: BaseUsermods, um: Usermod): boolean {
  if (cfg.usermods[um.id]?.add) return true;
  if (!base.ids.includes(um.id)) return false;
  return !cfg.removeUsermods.includes(um.id) && !cfg.removeUsermods.includes(REMOVE_ALL);
}

/** key of the current settings, compared with the key of the build (CMP-35) */
export function useCurrentKey(): string | null {
  const cfg = useStore((s) => s.cfg);
  const { gen } = useDerived();
  return gen ? buildKey({ source: cfg.source, ref: cfg.ref, env: cfg.env, envText: gen.text, hacks: cfg.hacks }) : null;
}

export function isStale(b: BuildRecord | null, key: string | null) {
  return !!b && b.state !== 'running' && key !== null && b.key !== key;
}
