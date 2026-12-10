import type { DatasetId, Ref, Source } from './types';

/** dataset of a branch or release: first matching rule of the source, else its fallback (CMP-12) */
export function datasetFor(src: Source, ref: Ref): { dataset: DatasetId; exact: boolean } {
  for (const r of src.refs) {
    if (r.type !== ref.type) continue;
    if (r.name !== undefined && r.name === ref.name) return { dataset: r.dataset, exact: true };
    if (r.pattern !== undefined && new RegExp(r.pattern).test(ref.name)) return { dataset: r.dataset, exact: true };
  }
  return { dataset: src.fallback, exact: false };
}

/** source of a legacy configuration file (source_id "0" = original WLED, "2" = MoonModules) */
export function sourceByLegacyId(sources: readonly Source[], id: string | number): Source | undefined {
  return sources.find((s) => s.legacyIds.includes(String(id)));
}
