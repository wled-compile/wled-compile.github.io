import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import boardsJson from '../../data/boards.json';
import chipsJson from '../../data/chips.json';
import presetIndex from '../../data/presets/index.json';
import { buildKey, checkBuild, mainErrorLine, readRecent, startBuild, writeRecent, type BuildRecord } from '../../src/app/build';
import { baseUsermods, changes, derive } from '../../src/app/derived';
import { ticketFromUrl } from '../../src/app/store';
import { chipMacros, effectiveDefault, evalCondition, mcuOf, parseRanges, pinProblems } from '../../src/core/chip';
import { generateEnv } from '../../src/core/envText';
import { envView } from '../../src/core/envView';
import { createGithubClient, GithubError } from '../../src/core/github';
import { loadLegacyConfig, type LegacyConfig } from '../../src/core/legacyConfig';
import { parsePio } from '../../src/core/pioIni';
import { configSchema } from '../../src/core/schema';
import { emptyConfig, type Config } from '../../src/core/types';
import { validate } from '../../src/core/validate';
import { versionGroups } from '../../src/core/versions';
import { createBackendMock } from './backendMock';
import { datasets, loadCtx, sources } from './testData';

const wled = sources.find((s) => s.id === 'wled')!;
const pio16 = parsePio([{ name: 'platformio.ini', text: readFileSync('tests/fixtures/pio/wled-16.0.1/platformio.ini', 'utf8') }]);
const folders16 = datasets['16'].usermods.map((u) => u.folder ?? u.id);

describe('chip (CMP-27)', () => {
  it('board table from PlatformIO covers the boards of the frozen WLED files except WLED own boards', () => {
    const boards = boardsJson.boards as Record<string, string>;
    expect(boards.esp32dev).toBe('esp32');
    expect(boards['esp32-s3-devkitc-1']).toBe('esp32s3');
    expect(boards.nodemcuv2).toBe('esp8266');
    expect(mcuOf('ESP32C3', 'esp32dev', boards)).toBe('esp32c3');
    expect(mcuOf(null, 'esp32_16MB', boards)).toBeUndefined(); // WLED board file: read from boards/ of the version
  });

  it('GPIO checks from data/chips.json', () => {
    const esp32 = chipsJson.chips.esp32;
    expect(parseRanges('0-2,5')).toEqual([0, 1, 2, 5]);
    expect(pinProblems('16,-1', esp32)).toEqual([]);
    expect(pinProblems('6', esp32)).toEqual([{ kind: 'flash', pin: 6 }]);
    expect(pinProblems('20', esp32)).toEqual([{ kind: 'no-gpio', pin: 20 }]);
    expect(pinProblems('x', esp32)).toEqual([{ kind: 'not-a-number', value: 'x' }]);
    expect(pinProblems('99', undefined)).toEqual([]);
  });

  it('default values: first entry whose conditions hold, undecided when unknown macros matter', () => {
    const d = [
      { value: '80', when: ['ifdef ESP8266'] },
      { value: '120', when: ['else'] },
    ];
    expect(effectiveDefault(d, 'esp8266', new Set())?.value).toBe('80');
    expect(effectiveDefault(d, 'esp32', new Set())?.value).toBe('120');
    expect(effectiveDefault(d, undefined, new Set())).toBeUndefined();
    const s3 = new Set(chipMacros('esp32s3'));
    const dec = (n: string) => /^(ESP8266|ESP32|ARDUINO_ARCH_ESP\w*|CONFIG_IDF_TARGET_ESP32\w*)$/.test(n);
    expect(evalCondition('if defined(ESP8266) || defined(CONFIG_IDF_TARGET_ESP32S2)', s3, dec)).toBe(false);
    expect(evalCondition('elif defined(CONFIG_IDF_TARGET_ESP32S3) || defined(CONFIG_IDF_TARGET_ESP32P4)', s3, dec)).toBe(true);
    expect(
      evalCondition('if CONFIG_IDF_TARGET_ESP32S3 && (CONFIG_SPIRAM_MODE_OCT || CONFIG_ESPTOOLPY_FLASHMODE_OPI)', s3, dec),
    ).toBeUndefined();
    expect(evalCondition('ifndef BOARD_HAS_PSRAM', new Set(['BOARD_HAS_PSRAM']), dec)).toBe(false);
  });
});

describe('versions (CMP-12)', () => {
  const list = {
    branches: ['main', '16_x', 'feature-x'],
    releases: [
      { name: 'v16.1.0', prerelease: false, zipball: 'z0' },
      { name: 'v16.1.0-rc1', prerelease: true, zipball: 'z5' },
      { name: 'v16.0.1', prerelease: false, zipball: 'z1' },
      { name: 'v16.0.0-b1', prerelease: true, zipball: 'z2' },
      { name: 'v16.0.0', prerelease: false, zipball: 'z3' },
      { name: 'v0.15.3', prerelease: false, zipball: 'z4' },
    ],
  };
  it('featured: newest stable release per rule, then the named branches; rest below', () => {
    const g = versionGroups(wled, list);
    expect(g.featured.map((v) => v.ref.name)).toEqual(['v16.1.0', 'v16.0.1', 'v0.15.3', 'main', '16_x']);
    expect(g.recommended?.ref.name).toBe('v16.1.0');
    expect(g.moreReleases.map((v) => v.ref.name)).toEqual(['v16.1.0-rc1', 'v16.0.0-b1', 'v16.0.0']);
    expect(g.moreBranches.map((v) => [v.ref.name, v.dataset, v.exact])).toEqual([['feature-x', 'main', false]]);
  });
  it('without GitHub: only the branches the rules name', () => {
    expect(versionGroups(wled, null).featured.map((v) => v.ref.name)).toEqual(['main', '16_x']);
  });
});

describe('GitHub client (CMP-30)', () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  it('lists refs with two requests, then from the session cache', async () => {
    const calls: string[] = [];
    const store = new Map<string, string>();
    const gh = createGithubClient({
      fetch: async (u) => (
        calls.push(u),
        u.includes('branches') ? ok([{ name: 'main' }]) : ok([{ tag_name: 'v1', prerelease: false, zipball_url: 'z' }])
      ),
      cache: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) },
    });
    const a = await gh.refs(wled);
    await gh.refs(wled);
    expect(a).toEqual({ branches: ['main'], releases: [{ name: 'v1', prerelease: false, zipball: 'z' }] });
    expect(calls).toEqual([
      'https://api.github.com/repos/wled/WLED/branches?per_page=100',
      'https://api.github.com/repos/wled/WLED/releases?per_page=100',
    ]);
  });
  it('rate limit and missing files', async () => {
    const gh = createGithubClient({
      fetch: async (u) =>
        u.includes('api.github.com')
          ? new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000000000' } })
          : new Response('nope', { status: 404 }),
      cache: { getItem: () => null, setItem: () => {} },
    });
    await expect(gh.refs(wled)).rejects.toMatchObject({ kind: 'rate-limit' });
    await expect(gh.refs(wled)).rejects.toBeInstanceOf(GithubError);
    expect(await gh.rawFile(wled, { type: 'release', name: 'v16.0.1' }, 'platformio.ini')).toBeNull();
  });
  it('raw files by tag or branch', async () => {
    const urls: string[] = [];
    const gh = createGithubClient({
      fetch: async (u) => (urls.push(u), new Response('x')),
      cache: { getItem: () => null, setItem: () => {} },
    });
    await gh.rawFile(wled, { type: 'release', name: 'v16.0.1' }, 'platformio.ini');
    await gh.rawFile(wled, { type: 'branch', name: 'main' }, 'boards/x.json');
    expect(urls).toEqual([
      'https://raw.githubusercontent.com/wled/WLED/refs/tags/v16.0.1/platformio.ini',
      'https://raw.githubusercontent.com/wled/WLED/refs/heads/main/boards/x.json',
    ]);
  });
});

describe('validation (CMP-26, CMP-27, CMP-17)', () => {
  const ds = datasets['16'];
  const cfg = (patch: Partial<Config>) => ({ ...emptyConfig('wled', { type: 'release', name: 'v16.0.1' }, 'esp32dev'), ...patch });
  const ctx = { mcu: 'esp32', chip: chipsJson.chips.esp32, publicMode: true };
  it('pins, ranges, secrets, requires, double use', () => {
    const f = validate(
      cfg({
        options: {
          DATA_PINS: '6',
          BTNPIN: '16',
          RLYPIN: '16',
          ABL_MILLIAMPS_DEFAULT: '99999',
          CLIENT_PASS: 'geheim',
          WLED_ETH_DEFAULT: '2',
        },
      }),
      ds,
      ctx,
    );
    const codes = f.map((x) => `${x.code}:${x.target.kind === 'define' ? x.target.id : x.target.id}`);
    expect(codes).toContain('pin:DATA_PINS');
    expect(codes).toContain('range:ABL_MILLIAMPS_DEFAULT');
    expect(codes).toContain('secret:CLIENT_PASS');
    expect(codes).toContain('requires:WLED_ETH_DEFAULT');
    expect(codes.some((c) => c.startsWith('pin-twice:'))).toBe(true);
    expect(validate(cfg({ options: { CLIENT_PASS: 'geheim' } }), ds, { ...ctx, publicMode: false })).toEqual([]);
  });
  it('chip of a usermod; base usermods count as present', () => {
    const f = validate(cfg({ usermods: { wireguard: { add: true, values: {} } } }), ds, {
      ...ctx,
      mcu: 'esp32s3',
      chip: chipsJson.chips.esp32s3,
    });
    expect(f.map((x) => x.code)).toContain('chip');
    const fan = validate(cfg({ usermods: { PWM_fan: { add: true, values: {} } } }), ds, ctx);
    expect(fan.map((x) => x.code)).toEqual(['requires-any']);
    expect(validate(cfg({ usermods: { PWM_fan: { add: true, values: {} } } }), ds, { ...ctx, baseUsermods: ['Temperature'] })).toEqual([]);
  });
});

describe('derived values (CMP-02, D9)', () => {
  const ds = datasets['16'];
  const view = envView(pio16, 'esp32dev', folders16);
  it('usermods of the base environment and the env text keeps them when one is added', () => {
    expect(baseUsermods(view, ds).ids).toEqual(['audioreactive']);
    const cfg: Config = {
      ...emptyConfig('wled', { type: 'release', name: 'v16.0.1' }, 'esp32dev'),
      usermods: { BH1750_v2: { add: true, values: {} } },
    };
    const d = derive(cfg, ds, view, 'esp32', true);
    expect(d.gen?.text).toContain('custom_usermods = audioreactive BH1750_v2');
    expect(changes(cfg, ds)).toEqual([{ kind: 'usermod', id: 'BH1750_v2' }]);
  });
  it('flag method (0.15): base usermods from the -D switches', () => {
    const p = parsePio([{ name: 'platformio.ini', text: readFileSync('tests/fixtures/pio/wled-0.15.3/platformio.ini', 'utf8') }]);
    const v = envView(
      p,
      'esp32dev',
      datasets['0.15'].usermods.map((u) => u.folder ?? u.id),
    );
    expect(baseUsermods(v, datasets['0.15']).ids).toContain('audioreactive');
  });
});

describe('presets (CMP-16)', () => {
  it('each offered preset is a valid config v2 and generates what the legacy file generates', () => {
    for (const p of presetIndex.presets.filter((x) => !x.id.endsWith('-16.1.0'))) {
      const cfg = JSON.parse(readFileSync(`data/presets/${p.id}.json`, 'utf8')) as Config;
      expect(configSchema.safeParse(cfg).success, p.id).toBe(true);
      const [, ctrl, ref] = /^abc-(v\d+)-(.+)$/.exec(p.id)!;
      const file = `tests/fixtures/legacy/predefined/abc_wled_${ctrl}_settings_${ref === 'main' ? 'main_branch' : `release_${ref}`}.json`;
      const legacy = loadLegacyConfig(JSON.parse(readFileSync(file, 'utf8')) as LegacyConfig, loadCtx);
      expect(cfg, p.id).toEqual(legacy.config);
      expect(generateEnv(cfg, datasets[legacy.dataset]).text).toBe(generateEnv(legacy.config, datasets[legacy.dataset]).text);
    }
  });
  it('16.1.0: settings and generated environment of 16.0.1, V57 also with MCLK on GPIO0 for Line-In; nothing unknown to the version', () => {
    const load = (id: string) => JSON.parse(readFileSync(`data/presets/${id}.json`, 'utf8')) as Config;
    const ids = presetIndex.presets.map((p) => p.id).filter((id) => id.endsWith('-16.1.0'));
    expect(ids).toEqual(['abc-v43-16.1.0', 'abc-v57-16.1.0', 'abc-v73-16.1.0']);
    for (const id of ids) {
      const cfg = load(id);
      const old = load(id.replace('16.1.0', '16.0.1'));
      expect(configSchema.safeParse(cfg).success, id).toBe(true);
      if (id.startsWith('abc-v57')) {
        // the microphone stays the default (SR_DMTYPE 1); GPIO0 is only prepared for Line-In
        const env = generateEnv(cfg, datasets['16.1']).text;
        expect(env).toContain('-D MCLK_PIN=0');
        expect(env).toContain('-D SR_DMTYPE=1');
        old.usermods.audioreactive!.values.MCLK_PIN = '0';
      }
      expect(cfg, id).toEqual({ ...old, ref: { type: 'release', name: 'v16.1.0' } });
      const now = generateEnv(cfg, datasets['16.1']);
      const before = generateEnv(old, datasets['16']);
      expect(now, id).toEqual(before);
      expect(now.skipped, id).toEqual([]);
    }
  });
});

describe('build over the legacy endpoints (CMP-29, CMP-30, CMP-22)', () => {
  const backend = createBackendMock();
  const files = new Map<string, number>();
  const f = async (url: string, init?: RequestInit) => {
    if (url.includes('gate_post2.php')) return new Response(backend.gate(url, String(init?.body ?? '')));
    return new Response(init?.method === 'HEAD' ? null : 'x.cpp:1:2: error: boom', {
      status: files.get(url.split('/').pop()!.split('?')[0]!) ?? 404,
    });
  };
  it('start, wait, done; failure keeps the main error line', async () => {
    const r = await startBuild(f, {
      source: wled,
      ref: { type: 'branch', name: 'main' },
      env: 'esp32dev',
      envText: 'a\nb',
      hacks: [1],
      now: 1000,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(backend.dispatches[0]!.inputs.input_test_data).toBe('a\\nb');
    expect(r.record.key).toBe(
      buildKey({ source: 'wled', ref: { type: 'branch', name: 'main' }, env: 'esp32dev', envText: 'a\nb', hacks: [1] }),
    );
    expect((await checkBuild(f, r.record, 2000)).state).toBe('running');
    expect((await checkBuild(f, r.record, 1000 + 31 * 60_000)).state).toBe('timeout');
    files.set('log.txt', 200);
    const failed = await checkBuild(f, r.record, 3000);
    expect(failed).toMatchObject({ state: 'failed', errorLine: 'x.cpp:1:2: error: boom' });
    files.set('wled.bin', 200);
    expect((await checkBuild(f, r.record, 3000)).state).toBe('done');
  });
  it('gate errors are reported', async () => {
    const r = await startBuild(async () => new Response('ERROR1'), {
      source: wled,
      ref: { type: 'branch', name: 'main' },
      env: 'e',
      envText: 'x',
      hacks: [],
    });
    expect(r).toEqual({ ok: false, error: 'ERROR1' });
  });
  it('main error line of a PlatformIO log', () => {
    expect(mainErrorLine('Compiling\nwled00/a.h:4:2: error: #error "x"\n*** [x] Error 1')).toBe('wled00/a.h:4:2: error: #error "x"');
    expect(mainErrorLine('ok\n=== [FAILED] Took 3 s ===')).toBe('=== [FAILED] Took 3 s ===');
  });
  it('recently built: stored list, broken storage tolerated', () => {
    const mem = new Map<string, string>();
    const st = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    const rec = {
      date: '20261204',
      ident: 'i',
      private: false,
      startedAt: 1,
      source: 'wled',
      ref: { type: 'branch', name: 'main' },
      env: 'e',
      key: 'k',
      state: 'done',
    } as BuildRecord;
    writeRecent([rec], st);
    expect(readRecent(st)).toEqual([rec]);
    writeRecent([], st);
    expect(mem.size).toBe(0);
    expect(readRecent({ getItem: () => '{broken' })).toEqual([]);
  });
});

describe('ticket link (CMP-18)', () => {
  it('only the four ticket parameters, in a fixed order', () => {
    expect(ticketFromUrl('?lang=de&pwd=p&login=a&enddate=2027-01-01&startdate=2026-01-01')).toMatchObject({
      query: 'login=a&startdate=2026-01-01&enddate=2027-01-01&pwd=p',
      login: 'a',
      state: 'checking',
    });
    expect(ticketFromUrl('?lang=en')).toBeNull();
  });
});

describe('privacy section of the compiler (approved 2026-12-04, docs/compile-datenschutz-entwurf.md)', () => {
  it('is part of the privacy policy in both languages, after the counter and before the storage sentence', async () => {
    const { privacyHtml } = await import('../../src/shared');
    const { site } = await import('../../src/app/site');
    for (const [lang, marks] of [
      [
        'de',
        [
          'Online-Compiler (nur diese Seite)',
          'nach 30 Tagen automatisch aus dem Repository entfernt',
          'nach 1 Tag gelöscht',
          'Zuletzt gebaut:',
          'raw.githubusercontent.com',
        ],
      ],
      [
        'en',
        [
          'Online compiler (this site only)',
          'removed from the repository automatically after 30 days',
          'deleted after 1 day',
          'Recently built:',
          'raw.githubusercontent.com',
        ],
      ],
    ] as const) {
      const html = privacyHtml(site, lang);
      for (const m of marks) expect(html, `${lang}: ${m}`).toContain(m);
      const counter = html.indexOf(lang === 'de' ? 'Besucherzähler' : 'Visitor counter');
      const own = html.indexOf(marks[0]);
      expect(counter).toBeGreaterThan(-1);
      expect(own).toBeGreaterThan(counter);
    }
  });
});
