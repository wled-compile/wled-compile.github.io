import { describe, expect, it } from 'vitest';
import { configSchema, datasetSchema, hacksSchema, sourcesSchema } from '../../src/core/schema';
import { emptyConfig } from '../../src/core/types';
import hacksJson from '../../data/hacks.json';
import sourcesJson from '../../data/sources.json';
import legacyDs from '../fixtures/legacy/dataset.json';
import { datasets, map } from './testData';

describe('data files', () => {
  it.each(Object.entries(datasets))('dataset %s matches the schema', (id, ds) => {
    expect(() => datasetSchema.parse(ds)).not.toThrow();
    expect(ds.version).toBe(id);
  });

  it.each(Object.entries(datasets))('dataset %s: unique ids, references resolve, areas exist', (_id, ds) => {
    const ids = ds.options.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    const umIds = ds.usermods.map((u) => u.id);
    expect(new Set(umIds).size).toBe(umIds.length);
    const areas = new Set(ds.areas.map((a) => a.id));
    for (const o of ds.options) expect(areas, o.id).toContain(o.area);
    const known = new Set([...ids, ...ds.options.flatMap((o) => o.choices ?? []), ...umIds]);
    for (const o of ds.options)
      for (const r of [...(o.requires ?? []), ...(o.conflicts ?? [])]) expect(known, `${o.id} → ${r}`).toContain(r);
    for (const u of ds.usermods) {
      for (const r of [...(u.requires ?? []), ...(u.requiresAny ?? []), ...(u.conflicts ?? []), ...(u.integrates ?? [])])
        expect(umIds, `${u.id} → ${r}`).toContain(r);
      if (u.method === 'custom_usermods') expect(u.folder, u.id).toBeTruthy();
      else expect(u.flags?.length, u.id).toBeGreaterThan(0);
      const dIds = u.defines.map((d) => d.id);
      expect(new Set(dIds).size, u.id).toBe(dIds.length);
    }
  });

  it('every dataset version uses one usermod method (library in 16.x/main, switches otherwise)', () => {
    for (const [id, ds] of Object.entries(datasets)) {
      const methods = new Set(ds.usermods.map((u) => u.method));
      expect([...methods], id).toEqual([id.startsWith('16') || id === 'main' ? 'custom_usermods' : 'flag']);
    }
  });

  it('sources and hacks match their schemas; hack ids are the legacy ids', () => {
    expect(() => sourcesSchema.parse(sourcesJson)).not.toThrow();
    expect(() => hacksSchema.parse(hacksJson)).not.toThrow();
    expect(hacksJson.hacks.map((h) => h.id)).toEqual(legacyDs.hacks.map((h) => h.id));
    for (const [i, h] of hacksJson.hacks.entries()) {
      expect(h.label.en).toBe(legacyDs.hacks[i]!.name);
      expect(h.changes).toEqual(legacyDs.hacks[i]!.changes);
    }
  });

  it('the legacy mapping covers every entry of the legacy dataset, new ids exist in some version', () => {
    const all = (sec: 'details' | 'settings' | 'usermods') => legacyDs[sec].map((e) => e.id).sort((a, b) => a - b);
    for (const sec of ['details', 'settings', 'usermods'] as const)
      expect(
        map
          .filter((e) => e.section === sec)
          .map((e) => e.id)
          .sort((a, b) => a - b),
      ).toEqual(all(sec));
    const anyOpt = new Set(Object.values(datasets).flatMap((d) => d.options.map((o) => o.id)));
    const anyUm = new Set(Object.values(datasets).flatMap((d) => d.usermods.map((u) => u.id)));
    const anyDef = new Set(Object.values(datasets).flatMap((d) => d.usermods.flatMap((u) => u.defines.map((x) => x.id))));
    for (const e of map) {
      if (!e.new.length) expect(e.note ?? (e.id === 350 ? 'remove all' : undefined), `${e.section} ${e.id}`).toBeTruthy();
      for (const n of e.new) {
        const k = n.replace(/^audioreactive:/, '');
        const ok = e.section === 'usermods' ? anyUm.has(n) : anyOpt.has(n) || anyDef.has(k);
        expect(ok, `${e.section} ${e.id} → ${n}`).toBe(true);
      }
      for (const o of e.options ?? []) for (const n of o.new) expect(anyDef.has(n), `${e.id}/${o.id} → ${n}`).toBe(true);
    }
  });

  it('an empty configuration matches the config schema', () => {
    expect(() => configSchema.parse(emptyConfig('wled', { type: 'branch', name: 'main' }, 'esp32dev'))).not.toThrow();
  });
});
