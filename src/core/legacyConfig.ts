import { REMOVE_ALL } from './envText';
import { datasetFor, sourceByLegacyId } from './sources';
import { emptyConfig, type Config, type Dataset, type DatasetId, type Setting, type Source, type Text, type Value } from './types';

/**
 * Loads configuration files of the legacy page (user files and ABC! presets) into the format v2 (CMP-01).
 * Old numeric ids are translated with data/legacy-map.json (generated from the dataset analysis, K3).
 * Nothing is guessed: entries without a counterpart in the chosen version are reported, never dropped silently.
 */

export interface LegacyValue {
  id: number;
  name?: string;
  numval?: string;
  stringval?: string;
}
export interface LegacyConfig {
  source_id: string | number;
  branch: { type: string; bname: string };
  enviroment: string;
  username?: string;
  reponame?: string;
  details?: LegacyValue[];
  settings?: LegacyValue[];
  usermods?: { id: number; name?: string; options?: LegacyValue[] }[];
  hacks?: { id: number }[];
  envtextfield?: string;
}

export interface LegacyMapEntry {
  section: 'details' | 'settings' | 'usermods';
  id: number;
  flags: string;
  new: string[];
  note?: Text;
  folder?: string;
  options?: { id: number; flags: string; new: string[] }[];
}

export type LegacyIssue =
  | { kind: 'source-unsupported'; sourceId: string }
  | { kind: 'unknown-entry'; section: string; id: number; name?: string | undefined }
  | { kind: 'dropped'; section: string; id: number; name?: string | undefined; note: Text }
  | { kind: 'not-in-version'; section: string; id: number; name?: string | undefined; newId: string }
  | { kind: 'hack-unknown'; id: number };

export interface LegacyLoadResult {
  config: Config;
  dataset: DatasetId;
  issues: LegacyIssue[];
  /** env text saved by the legacy page; it offered to use it instead of regenerating */
  savedEnvText?: string;
}

/**
 * value of a legacy entry; a checkbox has none, but its fixed flag may carry one ("-D DEEPSLEEP_WAKEWHENHIGH=1"),
 * which counts when the new setting is not a plain switch
 */
const valueOf = (v: LegacyValue, flags = '', target?: Setting): Value => {
  if (v.stringval !== undefined) return v.stringval;
  if (v.numval !== undefined) return v.numval;
  const fixed = /^\s*-D\s*[A-Za-z_]\w*=(\S+)\s*$/.exec(flags)?.[1];
  return fixed !== undefined && target && target.type !== 'flag' ? fixed : true;
};
const isLegacy = (x: unknown): x is LegacyConfig =>
  typeof x === 'object' && x !== null && 'source_id' in x && 'branch' in x && 'enviroment' in x;

export function isLegacyConfig(x: unknown): x is LegacyConfig {
  return isLegacy(x);
}

/** flags of a legacy entry, e.g. "-D USERMOD_A -D USERMOD_B" → [USERMOD_A, USERMOD_B] */
const legacyFlags = (s: string) => [...s.matchAll(/-D\s*([A-Za-z_]\w*)/g)].map((m) => m[1]!);

export function loadLegacyConfig(
  legacy: LegacyConfig,
  ctx: {
    sources: readonly Source[];
    map: readonly LegacyMapEntry[];
    datasets: Readonly<Record<DatasetId, Dataset>>;
    hackIds: readonly number[];
  },
): LegacyLoadResult {
  const issues: LegacyIssue[] = [];
  let src = sourceByLegacyId(ctx.sources, legacy.source_id);
  if (!src) {
    issues.push({ kind: 'source-unsupported', sourceId: String(legacy.source_id) });
    src = ctx.sources[0]!;
  }
  const ref = { type: legacy.branch.type === 'release' ? 'release' : 'branch', name: legacy.branch.bname } as const;
  const dsId = datasetFor(src, ref).dataset;
  const ds = ctx.datasets[dsId];
  const cfg = emptyConfig(src.id, ref, legacy.enviroment);
  const entry = (section: string, id: number) => ctx.map.find((e) => e.section === section && e.id === id);
  const optIds = new Set(ds.options.map((o) => o.id));
  const umById = new Map(ds.usermods.map((u) => [u.id, u]));
  const umValues = (id: string) => (cfg.usermods[id] ??= { add: false, values: {} }).values;

  for (const section of ['details', 'settings'] as const) {
    for (const v of legacy[section] ?? []) {
      const e = entry(section, v.id);
      if (!e) {
        issues.push({ kind: 'unknown-entry', section, id: v.id, name: v.name });
        continue;
      }
      if (!e.new.length) {
        if (e.note) issues.push({ kind: 'dropped', section, id: v.id, name: v.name, note: e.note });
        continue;
      }
      // switches of the legacy entry without counterpart (e.g. WLED_USE_PSRAM_JSON: defined in no version)
      const mapped = new Set(e.new.map((n) => n.replace(/^audioreactive:/, '')));
      for (const f of legacyFlags(e.flags))
        if (!mapped.has(f)) issues.push({ kind: 'not-in-version', section, id: v.id, name: v.name, newId: f });
      for (const nid of e.new) {
        if (nid.startsWith('audioreactive:')) {
          const key = nid.slice('audioreactive:'.length);
          const ar = umById.get('audioreactive');
          const def = ar?.defines.find((d) => d.id === key);
          if (def) umValues('audioreactive')[key] = valueOf(v, e.flags, def);
          else issues.push({ kind: 'not-in-version', section, id: v.id, name: v.name, newId: key });
        } else if (optIds.has(nid))
          cfg.options[nid] = valueOf(
            v,
            e.flags,
            ds.options.find((o) => o.id === nid),
          );
        else issues.push({ kind: 'not-in-version', section, id: v.id, name: v.name, newId: nid });
      }
    }
  }

  for (const lu of legacy.usermods ?? []) {
    const e = entry('usermods', lu.id);
    if (!e) {
      issues.push({ kind: 'unknown-entry', section: 'usermods', id: lu.id, name: lu.name });
      continue;
    }
    if (lu.id === 350) {
      // legacy: empty custom_usermods; only meaningful where usermods are libraries (16.x, main), else a no-op
      if (ds.usermods.some((u) => u.method === 'custom_usermods')) cfg.removeUsermods.push(REMOVE_ALL);
      continue;
    }
    if (lu.id === 300) {
      cfg.removeUsermods.push('audioreactive'); // legacy: build_unflags -D USERMOD_AUDIOREACTIVE
      continue;
    }
    const cands = e.new.map((n) => umById.get(n)).filter((u) => u !== undefined);
    let chosen = cands.filter((u) => u.folder === e.folder);
    if (cands.some((u) => u.method === 'flag')) {
      // old method: the usermods the legacy switches actually built, i.e. whose switches are all among them
      // (0.14: the ALT variants also need USE_ALT_DISPlAY), preferring the folder of the legacy README
      const lf = legacyFlags(e.flags);
      const same = cands.filter((u) => (u.flags ?? []).every((f) => lf.includes(f)));
      chosen = [];
      for (const f of lf) {
        const hit = same.find((u) => u.folder === e.folder && u.flags?.includes(f)) ?? same.find((u) => u.flags?.includes(f));
        if (hit && !chosen.includes(hit)) chosen.push(hit);
      }
      // legacy entry without own -D switch (e.g. ${esp32.AR_build_flags}): the folder of its README decides
      if (!lf.length) chosen = cands.filter((u) => u.folder === e.folder);
    }
    if (!chosen.length) {
      issues.push({ kind: 'not-in-version', section: 'usermods', id: lu.id, name: lu.name, newId: e.new.join(', ') });
      continue;
    }
    for (const u of chosen) (cfg.usermods[u.id] ??= { add: true, values: {} }).add = true;
    for (const o of lu.options ?? []) {
      const oe = e.options?.find((x) => x.id === o.id);
      const nid = oe?.new[0];
      const owner = nid ? chosen.find((u) => u.defines.some((d) => d.id === nid)) : undefined;
      if (!nid || !owner) {
        issues.push({ kind: 'not-in-version', section: 'usermods', id: o.id, name: o.name, newId: nid ?? '?' });
        continue;
      }
      cfg.usermods[owner.id]!.values[nid] = valueOf(
        o,
        oe?.flags,
        owner.defines.find((d) => d.id === nid),
      );
    }
  }

  for (const h of legacy.hacks ?? []) {
    if (ctx.hackIds.includes(h.id)) cfg.hacks.push(h.id);
    else issues.push({ kind: 'hack-unknown', id: h.id });
  }
  const res: LegacyLoadResult = { config: cfg, dataset: dsId, issues };
  if (legacy.envtextfield !== undefined) res.savedEnvText = legacy.envtextfield;
  return res;
}
