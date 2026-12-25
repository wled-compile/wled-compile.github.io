import d014 from '../../data/datasets/0.14.json';
import d015 from '../../data/datasets/0.15.json';
import d16 from '../../data/datasets/16.json';
import d161 from '../../data/datasets/16.1.json';
import dmain from '../../data/datasets/main.json';
import dmdev from '../../data/datasets/mdev.json';
import hacksJson from '../../data/hacks.json';
import legacyMap from '../../data/legacy-map.json';
import sourcesJson from '../../data/sources.json';
import type { LegacyMapEntry } from '../../src/core/legacyConfig';
import type { Dataset, DatasetId, Hack, Source } from '../../src/core/types';

/** bundled data, typed (shape checked by tests/unit/data.test.ts) */
export const datasets = { '0.14': d014, '0.15': d015, '16': d16, '16.1': d161, main: dmain, mdev: dmdev } as unknown as Record<
  DatasetId,
  Dataset
>;
export const sources = sourcesJson.sources as unknown as Source[];
export const hacks = hacksJson.hacks as unknown as Hack[];
export const map = legacyMap.entries as unknown as LegacyMapEntry[];
export const loadCtx = { sources, map, datasets, hackIds: hacks.map((h) => h.id) };
