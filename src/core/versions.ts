import type { RefList } from './github';
import { datasetFor } from './sources';
import type { DatasetId, Ref, Source } from './types';

/**
 * Version choice (CMP-12): releases and known branches with their own dataset at the top, all other
 * branches and releases below ("options may differ"). Which entries count as known comes from the rules in
 * data/sources.json, not from the names: the newest stable release per release rule, and the branches a
 * rule names exactly.
 */

export interface VersionItem {
  ref: Ref;
  dataset: DatasetId;
  /** dataset made for this version (false: nearest dataset, CMP-12) */
  exact: boolean;
  prerelease?: boolean;
  zipball?: string;
}

export interface VersionGroups {
  featured: VersionItem[];
  moreReleases: VersionItem[];
  moreBranches: VersionItem[];
  /** the version selected by default: first featured entry */
  recommended?: VersionItem;
}

export const refKey = (r: Ref) => `${r.type}:${r.name}`;
export const parseRefKey = (k: string): Ref | undefined => {
  const m = /^(branch|release):(.+)$/.exec(k);
  return m ? { type: m[1] as Ref['type'], name: m[2]! } : undefined;
};

function item(src: Source, ref: Ref, extra: Partial<VersionItem> = {}): VersionItem {
  const { dataset, exact } = datasetFor(src, ref);
  return { ref, dataset, exact, ...extra };
}

/** groups from the live lists; without lists (GitHub not reachable) only the branches the rules name */
export function versionGroups(src: Source, list: RefList | null): VersionGroups {
  const featured: VersionItem[] = [];
  const used = new Set<string>();
  if (list) {
    // releases: for every release rule the newest stable release it matches, in GitHub order (newest first)
    const rules = src.refs.filter((r) => r.type === 'release');
    for (const rel of list.releases) {
      if (rel.prerelease) continue;
      const rule = rules.find((r) => r.pattern !== undefined && new RegExp(r.pattern).test(rel.name));
      if (!rule || featured.some((f) => f.ref.type === 'release' && f.dataset === rule.dataset)) continue;
      const ref: Ref = { type: 'release', name: rel.name };
      featured.push(item(src, ref, { zipball: rel.zipball }));
      used.add(refKey(ref));
    }
  }
  for (const r of src.refs) {
    if (r.type !== 'branch' || r.name === undefined) continue;
    if (list && !list.branches.includes(r.name)) continue;
    const ref: Ref = { type: 'branch', name: r.name };
    featured.push(item(src, ref));
    used.add(refKey(ref));
  }
  const moreReleases = (list?.releases ?? [])
    .filter((r) => !used.has(refKey({ type: 'release', name: r.name })))
    .map((r) => item(src, { type: 'release', name: r.name }, { prerelease: r.prerelease, zipball: r.zipball }));
  const moreBranches = (list?.branches ?? [])
    .filter((b) => !used.has(refKey({ type: 'branch', name: b })))
    .map((b) => item(src, { type: 'branch', name: b }));
  const out: VersionGroups = { featured, moreReleases, moreBranches };
  if (featured[0]) out.recommended = featured[0];
  return out;
}

export function findVersion(g: VersionGroups, ref: Ref): VersionItem | undefined {
  const k = refKey(ref);
  return [...g.featured, ...g.moreReleases, ...g.moreBranches].find((i) => refKey(i.ref) === k);
}
