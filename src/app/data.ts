import boardsJson from '../../data/boards.json';
import chipsJson from '../../data/chips.json';
import hacksJson from '../../data/hacks.json';
import presetIndex from '../../data/presets/index.json';
import sourcesJson from '../../data/sources.json';
import type { ChipInfo } from '../core/chip';
import type { LegacyMapEntry } from '../core/legacyConfig';
import type { Config, Dataset, DatasetId, Hack, Source, Text } from '../core/types';

/**
 * Bundled data. Small files are part of the main bundle; the datasets (about 100 kB each), the presets and
 * the legacy map are loaded when needed. Shapes are checked by tests/unit/data.test.ts.
 */

export const sources = sourcesJson.sources as unknown as Source[];
export const hacks = hacksJson.hacks as unknown as Hack[];
export const boards = boardsJson.boards as Readonly<Record<string, string>>;
export const chips = chipsJson.chips as Readonly<Record<string, ChipInfo>>;
export const presets = presetIndex.presets as { id: string; label: Text }[];

export const DATASET_IDS: readonly DatasetId[] = ['0.14', '0.15', '16', '16.1', 'main', 'mdev'];

const datasetFiles = import.meta.glob<Dataset>('../../data/datasets/*.json', { import: 'default' });
const presetFiles = import.meta.glob<Config>('../../data/presets/abc-*.json', { import: 'default' });

const loaded = new Map<DatasetId, Promise<Dataset>>();
export function loadDataset(id: DatasetId): Promise<Dataset> {
  let p = loaded.get(id);
  if (!p) {
    const f = datasetFiles[`../../data/datasets/${id}.json`];
    if (!f) return Promise.reject(new Error(`dataset ${id}`));
    p = f();
    loaded.set(id, p);
  }
  return p;
}

export async function loadAllDatasets(): Promise<Record<DatasetId, Dataset>> {
  const list = await Promise.all(DATASET_IDS.map(loadDataset));
  return Object.fromEntries(DATASET_IDS.map((id, i) => [id, list[i]!])) as Record<DatasetId, Dataset>;
}

export async function loadPreset(id: string): Promise<Config> {
  const f = presetFiles[`../../data/presets/${id}.json`];
  if (!f) throw new Error(`preset ${id}`);
  return structuredClone(await f());
}

export async function loadLegacyMap(): Promise<LegacyMapEntry[]> {
  const m = await import('../../data/legacy-map.json');
  return m.default.entries as unknown as LegacyMapEntry[];
}

export const sourceById = (id: string): Source => sources.find((s) => s.id === id) ?? sources[0]!;
