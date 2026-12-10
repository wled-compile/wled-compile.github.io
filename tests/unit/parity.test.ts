import { readdirSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { legacyBuildRequest } from '../../src/core/buildRequest';
import { generateEnv, resolveUsermodFolder } from '../../src/core/envText';
import { loadLegacyConfig, type LegacyConfig, type LegacyIssue } from '../../src/core/legacyConfig';
import type { Dataset } from '../../src/core/types';
import { diffEnv, parseEnv, type EnvView } from './envCompare';
import { createLegacy, LEGACY_DATASET } from './legacyHarness';
import { mulberry32 } from './random';
import { datasets, loadCtx, sources } from './testData';

/**
 * Parity with the legacy page (CMP-01): the unchanged legacy GenerateEnvText() runs in jsdom; what it writes
 * and saves is loaded by the new loader and regenerated. Every difference must be an issue reported to the
 * user (entry unknown to the chosen version) or a documented deviation D1–D10 (docs/compile-abweichungen.md).
 */

type LegacyEntry = { id: number; type: string; value_list?: Record<string, string>; sources: number[] };
const legacyDs = JSON.parse(LEGACY_DATASET) as {
  details: LegacyEntry[];
  settings: LegacyEntry[];
  usermods: { id: number; sources: number[]; options?: LegacyEntry[] }[];
};
const sample = (s: { type: string; value_list?: Record<string, string> }) =>
  s.value_list ? Object.keys(s.value_list)[0]! : s.type === 'checkbox' ? undefined : s.type.startsWith('number') ? '5' : 'abc';

const VERSIONS = [
  { source_id: '0', branch: { type: 'release', bname: 'v0.14.4' }, owner: 'wled', repo: 'WLED', env: 'esp32dev', legIdx: 0 },
  { source_id: '0', branch: { type: 'release', bname: 'v0.15.3' }, owner: 'wled', repo: 'WLED', env: 'esp32dev', legIdx: 0 },
  { source_id: '0', branch: { type: 'release', bname: 'v16.0.1' }, owner: 'wled', repo: 'WLED', env: 'esp32dev', legIdx: 0 },
  { source_id: '0', branch: { type: 'branch', bname: 'main' }, owner: 'wled', repo: 'WLED', env: 'esp32dev', legIdx: 0 },
  { source_id: '2', branch: { type: 'branch', bname: 'mdev' }, owner: 'moonmodules', repo: 'WLED-MM', env: 'esp32_4MB_S', legIdx: 2 },
] as const;

const normUsermods = (v: EnvView, ds: Dataset): EnvView => {
  const folders = ds.usermods.map((u) => u.folder ?? u.id);
  // D6: exact duplicates have no effect and are written once
  const uniq = <T>(a: T[]) => [...new Set(a)];
  return {
    ...v,
    buildFlags: uniq(v.buildFlags),
    libDeps: uniq(v.libDeps),
    customUsermods: v.customUsermods ? uniq(v.customUsermods.map((n) => resolveUsermodFolder(n, folders) ?? n)) : null,
  };
};
const defName = (item: string) => /-D ([A-Za-z_]\w*)/.exec(item)?.[1];
const libName = (item: string) =>
  item
    .replace(/^lib_deps: /, '')
    .split('@')[0]!
    .trim()
    .replace(/^.*\//, '')
    .toLowerCase();

/** deviation of one differing item, or null when unexplained */
function explain(
  item: string,
  side: 'legacy' | 'new',
  other: string[],
  otherAll: EnvView,
  issues: LegacyIssue[],
  caseKey: string,
  dsId: string,
): string | null {
  const name = defName(item) ?? /^([\w.]+) = /.exec(item)?.[1];
  const issueNames = new Set(issues.flatMap((i) => ('newId' in i ? i.newId.split(', ') : [])));
  // D10: lib_ignore = <base value> + wled-espnow, only in main and only with "Disable ESP-NOW" (WLED_DISABLE_ESPNOW)
  if (
    side === 'new' &&
    dsId === 'main' &&
    /^lib_ignore = \$\{env:[\w.-]+\.lib_ignore\}\n {2}wled-espnow$/.test(item) &&
    /(^| )-D ?WLED_DISABLE_ESPNOW( |$)/.test(otherAll.buildFlags.join(' '))
  )
    return 'D10';
  if (side === 'legacy') {
    // D2: written by the legacy page, unknown to the chosen version (the loader reports it)
    if (name && issueNames.has(name)) return 'D2';
    if (issues.some((i) => i.kind === 'dropped')) return 'D2';
    if (issues.some((i) => i.kind === 'not-in-version' && i.section === 'usermods')) return 'D2';
  }
  // D3: Audio Reactive with the definitions of the chosen version (${esp32.AR_build_flags}/${esp32.AR_lib_deps})
  if (/AR_build_flags|AR_lib_deps|USERMOD_AUDIOREACTIVE$|blazoncek\/arduinoFFT/.test(item) && caseKey.endsWith('usermods 200')) return 'D3';
  // D4: libraries of the old method from the version's own README/platformio.ini (other version or Wire added)
  if (item.startsWith('lib_deps: ')) {
    if (libName(item) === 'wire' && side === 'new') return 'D4';
    if (otherAll.libDeps.some((o) => libName(o) === libName(item))) return 'D4';
  }
  // D5: "Remove Audio Reactive" in 16.x/main: the legacy page added it as the only usermod
  if (caseKey.endsWith('usermods 300') && item.startsWith('custom_usermods')) return 'D5';
  if (name && item.startsWith('build_flags: ')) {
    const same = other.filter((o) => defName(o) === name);
    const val = (s: string) => s.replace(/^build_flags: -D [A-Za-z_]\w*=?/, '');
    // D7: float written as C float literal (5 → 5.f)
    if (same.some((o) => val(o).replace(/\.?f$/, '') === val(item).replace(/\.?f$/, ''))) return 'D7';
    // D8: list/address values unquoted (legacy wrote '"12,13"', which does not compile)
    if (same.some((o) => val(o).replace(/^'"|"'$/g, '') === val(item).replace(/^'"|"'$/g, ''))) return 'D8';
  }
  return null;
}

describe('parity with the legacy page (CMP-01)', () => {
  let lp: ReturnType<typeof createLegacy>;
  const found = new Map<string, Set<string>>();
  beforeAll(() => {
    lp = createLegacy();
  });

  const compare = (key: string, envText: string, saved: LegacyConfig) => {
    const r = loadLegacyConfig(saved, loadCtx);
    const ds = datasets[r.dataset];
    const neu = generateEnv(r.config, ds);
    const views = { legacy: normUsermods(parseEnv(envText), ds), new: normUsermods(parseEnv(neu.text), ds) };
    const d = diffEnv(views.legacy, views.new);
    const unexplained: string[] = [];
    const devs = new Set<string>();
    for (const [side, items, other] of [
      ['legacy', d.onlyLegacy, d.onlyNew],
      ['new', d.onlyNew, d.onlyLegacy],
    ] as const) {
      for (const it of items) {
        const dev = explain(it, side, other, views[side === 'legacy' ? 'new' : 'legacy'], r.issues, key, r.dataset);
        if (!dev) unexplained.push(`${side}: ${it}`);
        else {
          devs.add(dev);
          (found.get(dev) ?? found.set(dev, new Set()).get(dev)!).add(key);
        }
      }
    }
    return { unexplained, devs, issues: r.issues, neu };
  };

  it('ABC! presets give the same build (V57 additionally reports WLED_USE_PSRAM as unknown in 16.x/main)', { timeout: 120000 }, () => {
    for (const f of readdirSync('tests/fixtures/legacy/predefined').filter((x) => x.endsWith('.json'))) {
      const cfg = JSON.parse(readFileSync(`tests/fixtures/legacy/predefined/${f}`, 'utf8')) as LegacyConfig;
      const leg = lp.run({ config: cfg as unknown as Record<string, unknown>, owner: 'wled', repo: 'WLED', envs: [cfg.enviroment] });
      expect(leg.alerts, f).toEqual([]);
      const { unexplained, issues } = compare(f, leg.envText, cfg);
      expect(unexplained, f).toEqual([]);
      const kinds = issues.map((i) => ('newId' in i ? i.newId : i.kind));
      if (f.startsWith('abc_wled_v57') && !f.includes('0.15'))
        expect(kinds.sort()).toEqual(['ALL_JSON_TO_PSRAM', 'WLED_USE_PSRAM', 'WLED_USE_PSRAM_JSON']);
      else
        expect(
          kinds.filter((k) => !['WLED_USE_PSRAM_JSON', 'ALL_JSON_TO_PSRAM'].includes(k)),
          f,
        ).toEqual([]);
    }
  });

  for (const v of VERSIONS) {
    it(`every legacy entry alone and 40 random combinations: ${v.branch.bname}`, { timeout: 300000 }, () => {
      const base = { source_id: v.source_id, branch: v.branch, enviroment: v.env, username: v.owner, reponame: v.repo };
      lp.run({ config: base, owner: v.owner, repo: v.repo, envs: [v.env] });
      const clean: { kind: 'details' | 'settings' | 'usermods'; id: number; entry: unknown }[] = [];
      const fails: string[] = [];
      const one = (kind: 'details' | 'settings' | 'usermods', id: number, entry: Parameters<typeof lp.apply>[0]) => {
        const leg = lp.apply(entry);
        const key = `${v.branch.bname} ${kind} ${id}`;
        const res = compare(key, leg.envText, leg.saved as unknown as LegacyConfig);
        fails.push(...res.unexplained.map((u) => `${key}: ${u}`));
        // value-level deviations only: such entries must combine without further differences
        if (!res.issues.length && !res.unexplained.length && [...res.devs].every((d) => ['D4', 'D7', 'D8', 'D10'].includes(d)))
          clean.push({ kind, id, entry });
      };
      for (const s of legacyDs.details.filter((x) => x.sources.includes(v.legIdx)))
        one('details', s.id, { details: [{ id: s.id, value: sample(s) }] });
      for (const s of legacyDs.settings.filter((x) => x.sources.includes(v.legIdx)))
        one('settings', s.id, { settings: [{ id: s.id, value: sample(s) }] });
      for (const u of legacyDs.usermods.filter((x) => x.sources.includes(v.legIdx)))
        one('usermods', u.id, { usermods: [{ id: u.id, options: (u.options ?? []).map((o) => ({ id: o.id, value: sample(o) })) }] });
      expect(fails).toEqual([]);

      // combinations of entries that are fully supported in this version: same build, deviations D4/D7/D8/D10 only
      const rnd = mulberry32(1000 + VERSIONS.indexOf(v));
      for (let n = 0; n < 40; n++) {
        const pick = clean.filter(() => rnd() < 0.15);
        const entry: Parameters<typeof lp.apply>[0] = { details: [], settings: [], usermods: [] };
        for (const p of pick) {
          const e = p.entry as Parameters<typeof lp.apply>[0];
          entry.details!.push(...(e.details ?? []));
          entry.settings!.push(...(e.settings ?? []));
          entry.usermods!.push(...(e.usermods ?? []));
        }
        const leg = lp.apply(entry);
        const res = compare(`${v.branch.bname} combo ${n}`, leg.envText, leg.saved as unknown as LegacyConfig);
        expect(res.unexplained, `combo ${n}: ${pick.map((p) => `${p.kind} ${p.id}`).join(', ')}`).toEqual([]);
      }
    });
  }

  it(
    'the build request matches GeneratorJob() (URL exactly, body as env text), public and private, with hacks',
    { timeout: 120000 },
    () => {
      const cfg = JSON.parse(
        readFileSync('tests/fixtures/legacy/predefined/abc_wled_v43_settings_main_branch.json', 'utf8'),
      ) as LegacyConfig;
      for (const [hack, privateMode] of [
        [false, false],
        [true, false],
        [true, true],
      ] as const) {
        const lpp = privateMode ? createLegacy('?lang=en&login=a&startdate=1&enddate=2&pwd=x') : lp;
        const leg = lpp.run({ config: cfg as unknown as Record<string, unknown>, owner: 'wled', repo: 'WLED', envs: [cfg.enviroment] });
        lpp.setHack(0, hack);
        lpp.setHack(1, hack);
        const req = lpp.buildRequest(privateMode);
        const r = loadLegacyConfig(cfg, loadCtx);
        const neu = legacyBuildRequest({
          source: sources[0]!,
          ref: r.config.ref,
          envText: generateEnv(r.config, datasets[r.dataset]).text,
          hacks: hack ? [0, 1] : [],
          ...(privateMode ? { ticketQuery: 'lang=en&login=a&startdate=1&enddate=2&pwd=x' } : {}),
        });
        expect(neu.url).toBe(req.url);
        const unesc = (b: string) => b.replaceAll('\\n', '\n');
        // first argument is the new body: its extra items land in onlyLegacy; D10 is the only one (V43 disables ESP-NOW)
        const diff = diffEnv(parseEnv(unesc(neu.body)), parseEnv(unesc(req.body)));
        expect(diff.onlyNew).toEqual([]);
        expect(diff.onlyLegacy).toEqual(['lib_ignore = ${env:esp32_eth.lib_ignore}\n  wled-espnow']);
        expect(leg.envText.replaceAll('\n', '\\n')).toBe(req.body);
      }
    },
  );

  it('release archives use the zipball URL, branches the archive URL', () => {
    const r = legacyBuildRequest({ source: sources[0]!, ref: { type: 'release', name: 'v16.0.1' }, envText: 'a\nb', hacks: [] });
    expect(r.url).toBe('https://wled-api.myhome-control.de/gate_post2.php?repo=api.github.com%2Frepos%2Fwled%2FWLED%2Fzipball%2Fv16.0.1');
    expect(r.body).toBe('a\\nb');
  });

  it('only documented deviations occurred (docs/compile-abweichungen.md in the workspace)', () => {
    expect([...found.keys()].sort()).toEqual(['D10', 'D2', 'D3', 'D4', 'D5', 'D7', 'D8']);
  });
});
