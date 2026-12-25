import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateEnv } from '../../src/core/envText';
import { envView, parseCustomUsermods } from '../../src/core/envView';
import { applyUnflags, flagTokens } from '../../src/core/flags';
import { parsePio } from '../../src/core/pioIni';
import { emptyConfig } from '../../src/core/types';
import { datasets } from './testData';

const DIR = join(process.cwd(), 'tests/fixtures/pio');
const cfgOf = (d: string) => parsePio([{ name: 'platformio.ini', text: readFileSync(join(DIR, d, 'platformio.ini'), 'utf8') }]);
const folders = (id: keyof typeof datasets) => datasets[id].usermods.map((u) => u.folder ?? u.id);

describe('flag tokens and build_unflags (U5, U9)', () => {
  it('splits like a shell and keeps every kind of flag', () => {
    expect(flagTokens(`-DA -D B=1 -U C -include x.h -Wl,--gc-sections -D N='"a -b"'`)).toEqual([
      '-D A',
      '-D B=1',
      '-U C',
      '-include x.h',
      '-Wl,--gc-sections',
      `-D N='"a -b"'`,
    ]);
  });
  it('removes defines by name and other flags when equal', () => {
    expect(applyUnflags(['-D A=1', '-D B', '-Wall', '-Os'], ['-D A', '-Wall'])).toEqual({
      kept: ['-D B', '-Os'],
      removed: ['-D A=1', '-Wall'],
    });
  });
});

describe('envView on the frozen WLED files (CMP-31)', () => {
  it('16.0.1 esp32dev: [env] libraries (U1), board link from the platform (U10), contained usermod (U6)', () => {
    const v = envView(cfgOf('wled-16.0.1'), 'esp32dev', folders('16'));
    expect(v.exists).toBe(true);
    expect(v.board).toBe('esp32dev');
    expect(v.boardUrl).toBe('https://docs.platformio.org/en/latest/boards/espressif32/esp32dev.html');
    // [env] says dout, the esp32 sections override it with dio
    expect(v.boardOptions).toContainEqual(['board_build.flash_mode', 'dio']);
    expect(v.origin['board_build.flash_mode']).not.toBe('env');
    expect(envView(cfgOf('wled-16.0.1'), 'nodemcuv2', folders('16')).origin['board_build.flash_mode']).toBe('env');
    expect(v.libDeps.some((l) => l.includes('NeoPixelBus'))).toBe(true);
    expect(v.usermods).toEqual([{ raw: 'audioreactive', folder: 'audioreactive', external: false }]);
    expect(v.chain[0]).toBe('env:esp32dev');
    expect(v.chain.at(-1)).toBe('env');
    expect(v.problems).toEqual([]);
  });

  it('ESP8266 board link uses espressif8266', () => {
    const v = envView(cfgOf('wled-16.0.1'), 'nodemcuv2', folders('16'));
    expect(v.boardUrl).toBe('https://docs.platformio.org/en/latest/boards/espressif8266/nodemcuv2.html');
  });

  it('16.0.1 esp32s3dev_4MB_qspi_hub75: build_unflags removes the inherited PSRAM flag', () => {
    const v = envView(cfgOf('wled-16.0.1'), 'esp32s3dev_4MB_qspi_hub75', folders('16'));
    expect(v.unflags).toEqual(['-D BOARD_HAS_PSRAM']);
    expect(v.removedFlags).toEqual(['-D BOARD_HAS_PSRAM']);
    expect(v.buildFlags).not.toContain('-D BOARD_HAS_PSRAM');
  });

  it('main: contained usermod audioreactive_v1, tab-indented lines read as values (U4)', () => {
    const cfg = cfgOf('wled-main');
    expect(envView(cfg, 'esp32dev', folders('main')).usermods.map((u) => u.folder)).toEqual(['audioreactive_v1']);
    const tabbed = readFileSync(join(DIR, 'wled-main', 'platformio.ini'), 'utf8')
      .split('\n')
      .filter((l) => l.startsWith('\t') && l.trim());
    expect(tabbed.length).toBeGreaterThan(0);
    for (const env of cfg.envs()) {
      const v = envView(cfg, env, folders('main'));
      for (const u of v.usermods) expect(u.external || u.folder !== undefined || u.all, `${env}: ${u.raw}`).toBe(true);
    }
  });

  it('main: "Disable ESP-NOW" ignores wled-espnow in every environment, keeps the base lib_ignore (D10)', () => {
    const text = readFileSync(join(DIR, 'wled-main', 'platformio.ini'), 'utf8');
    const cfg = parsePio([{ name: 'platformio.ini', text }]);
    const kinds = new Set<string>();
    for (const env of cfg.envs()) {
      const base = envView(cfg, env, folders('main'));
      const c = emptyConfig('wled', { type: 'branch', name: 'main' }, env);
      c.options = { WLED_DISABLE_ESPNOW: true };
      const gen = generateEnv(c, datasets.main, { baseLibIgnore: base.libIgnore });
      expect(gen.notes).toEqual([]);
      // what PlatformIO gets: the platformio.ini plus the generated environment
      const all = parsePio([{ name: 'platformio.ini', text: `${text}\n${gen.text}\n` }]);
      const v = envView(all, 'custom_build', folders('main'));
      expect(v.problems, env).toEqual([]);
      expect(v.libIgnore, env).toContain('wled-espnow');
      for (const l of base.libIgnore ?? []) expect(v.libIgnore, env).toContain(l);
      kinds.add(base.libIgnore === null ? 'none' : base.libIgnore.includes('wled-espnow') ? 'already' : 'other');
      if (base.libIgnore?.includes('wled-espnow')) expect(gen.text, env).not.toContain('lib_ignore');
    }
    // the frozen file covers all three cases (no lib_ignore, other entries, wled-espnow already ignored)
    expect([...kinds].sort()).toEqual(['already', 'none', 'other']);
  });

  it('every environment of every frozen file resolves without problems', () => {
    for (const [d, id] of [
      ['wled-0.14.4', '0.14'],
      ['wled-0.15.3', '0.15'],
      ['wled-16.0.1', '16'],
      ['wled-16.1.0', '16.1'],
      ['wled-main', 'main'],
      ['mm-mdev', 'mdev'],
    ] as const) {
      const cfg = cfgOf(d);
      for (const env of cfg.envs()) expect(envView(cfg, env, folders(id)).problems, `${d} ${env}`).toEqual([]);
    }
  });
});

describe('custom_usermods like WLED load_usermods.py', () => {
  it('bare names split at whitespace, external entries per line, "*" for all', () => {
    expect(
      parseCustomUsermods('BH1750 four_line_display_ALT\n  audioreactive = https://github.com/x/y.git#main\n; c\n*', folders('16')),
    ).toEqual([
      { raw: 'BH1750', folder: 'BH1750_v2', external: false },
      { raw: 'four_line_display_ALT', folder: 'usermod_v2_four_line_display_ALT', external: false },
      { raw: 'audioreactive = https://github.com/x/y.git#main', external: true },
      { raw: '*', external: false, all: true },
    ]);
  });

  it('the generator keeps external base entries on their own lines and cannot remove from "*"', () => {
    const cfg = emptyConfig('wled', { type: 'branch', name: 'main' }, 'esp32dev');
    cfg.usermods = { BH1750_v2: { add: true, values: {} } };
    const ext = 'audioreactive = https://github.com/x/y.git#main';
    expect(generateEnv(cfg, datasets.main, { baseUsermods: [ext] }).text).toContain(`custom_usermods =\n  ${ext}\n  BH1750_v2`);
    cfg.removeUsermods = ['audioreactive_v1'];
    const star = generateEnv(cfg, datasets.main, { baseUsermods: ['*'] });
    expect(star.parts.customUsermods).toEqual(['*', 'BH1750_v2']);
    expect(star.notes).toContain('base-all-usermods');
  });
});

describe('dataset references exist in the platformio.ini of their version', () => {
  it.each([
    ['0.14', 'wled-0.14.4'],
    ['0.15', 'wled-0.15.3'],
    ['16', 'wled-16.0.1'],
    ['16.1', 'wled-16.1.0'],
    ['main', 'wled-main'],
    ['mdev', 'mm-mdev'],
  ] as const)('%s', (id, dir) => {
    const ds = datasets[id];
    const texts = [
      ...ds.options.flatMap((o) => [o.flags ?? '', o.unflags ?? '', ...(o.values ?? []).map((v) => (typeof v === 'string' ? v : v.value))]),
      ...ds.usermods.flatMap((u) => [...(u.buildFlags ?? []), ...(u.libDeps ?? [])]),
    ];
    const refs = [...new Set(texts.flatMap((t) => [...t.matchAll(/\$\{([^.}]+)\.([^}]+)\}/g)].map((m) => `${m[1]}.${m[2]}`)))];
    expect(refs.length).toBeGreaterThan(0);
    const cfg = cfgOf(dir);
    const missing = refs.filter((r) => {
      const [sec, opt] = [r.slice(0, r.indexOf('.')), r.slice(r.indexOf('.') + 1)];
      return cfg.get(sec, opt) === null;
    });
    expect(missing).toEqual([]);
  });
});
