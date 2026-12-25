import { describe, expect, it } from 'vitest';
import { formatDefine, generateEnv, REMOVE_ALL, resolveUsermodFolder } from '../../src/core/envText';
import { loadLegacyConfig, type LegacyConfig } from '../../src/core/legacyConfig';
import { datasetFor } from '../../src/core/sources';
import { emptyConfig, type Setting } from '../../src/core/types';
import { datasets, loadCtx, sources } from './testData';

const wled = sources.find((s) => s.id === 'wled')!;
const mm = sources.find((s) => s.id === 'moonmodules')!;
const set = (type: Setting['type'], id = 'X'): Setting => ({ id, type, label: { de: id, en: id } });

describe('formatDefine (legacy formatting)', () => {
  it('writes flags, numbers, floats, text and raw values', () => {
    expect(formatDefine(set('flag'), true)).toBe('-D X');
    expect(formatDefine(set('int'), '42')).toBe('-D X=42');
    expect(formatDefine(set('int'), '')).toBe('-D X=0');
    expect(formatDefine(set('pin'), '-1')).toBe('-D X=-1');
    expect(formatDefine(set('float'), '5')).toBe('-D X=5.f');
    expect(formatDefine(set('float'), '0.5')).toBe('-D X=0.5f');
    expect(formatDefine(set('float'), '1.5f')).toBe('-D X=1.5f');
    expect(formatDefine(set('string'), 'My WLED')).toBe(`-D X='"My WLED"'`);
    expect(formatDefine(set('raw'), '0x20')).toBe('-D X=0x20');
    expect(formatDefine(set('pins'), '2,4')).toBe('-D X=2,4');
    expect(formatDefine(set('enumList'), '22,30')).toBe('-D X=22,30');
    expect(formatDefine(set('flagChoice'), 'HD_WF2_PINOUT')).toBe('-D HD_WF2_PINOUT');
  });
});

describe('datasetFor (CMP-12)', () => {
  it('maps releases and known branches, falls back for others', () => {
    expect(datasetFor(wled, { type: 'release', name: 'v0.14.4' })).toEqual({ dataset: '0.14', exact: true });
    expect(datasetFor(wled, { type: 'release', name: 'v0.15.0-b3' })).toEqual({ dataset: '0.15', exact: true });
    expect(datasetFor(wled, { type: 'release', name: 'v16.0.1' })).toEqual({ dataset: '16', exact: true });
    expect(datasetFor(wled, { type: 'branch', name: 'main' })).toEqual({ dataset: 'main', exact: true });
    for (const name of ['v16.0.0', 'v16.0.0-beta']) expect(datasetFor(wled, { type: 'release', name }).dataset, name).toBe('16');
    // later 16.x releases use the newest 16 dataset until they get their own
    for (const name of ['v16.1.0', 'v16.1.0-rc1', 'v16.2.0'])
      expect(datasetFor(wled, { type: 'release', name }), name).toEqual({ dataset: '16.1', exact: true });
    expect(datasetFor(wled, { type: 'branch', name: '16_x' })).toEqual({ dataset: '16.1', exact: true });
    expect(datasetFor(wled, { type: 'branch', name: 'feature/xyz' })).toEqual({ dataset: 'main', exact: false });
    expect(datasetFor(mm, { type: 'branch', name: 'mdev' })).toEqual({ dataset: 'mdev', exact: true });
    expect(datasetFor(mm, { type: 'release', name: 'v14.5.0' })).toEqual({ dataset: 'mdev', exact: false });
  });
});

describe('generateEnv', () => {
  const ds16 = datasets['16'];
  it('writes the empty env like the legacy page', () => {
    const cfg = emptyConfig('wled', { type: 'release', name: 'v16.0.1' }, 'esp32dev');
    expect(generateEnv(cfg, ds16).text).toBe('[env:custom_build]\nextends = env:esp32dev');
  });

  it('writes lines, flags, unflags, references and expert fields', () => {
    const cfg = emptyConfig('wled', { type: 'release', name: 'v16.0.1' }, 'esp32dev');
    cfg.options = {
      'board_build.flash_mode': 'qio',
      BOARD_HAS_PSRAM: true,
      'unflags.psram': true,
      'common.debug_flags': true,
      CLIENT_SSID: 'Home',
    };
    cfg.expert = { buildFlags: '-D FOO=1', libDeps: 'some/lib @ 1.0\n\nother/lib' };
    const { text } = generateEnv(cfg, ds16);
    expect(text).toContain('board_build.flash_mode = qio');
    expect(text).toMatch(/build_flags = \$\{env:esp32dev\.build_flags\} .*-D BOARD_HAS_PSRAM/);
    expect(text).toContain(`-D CLIENT_SSID='"Home"'`);
    expect(text).toContain('${common.debug_flags}');
    expect(text).toContain('-D FOO=1');
    expect(text).toContain('build_unflags = -D BOARD_HAS_PSRAM -D WLED_USE_PSRAM -D WLED_USE_PSRAM_JSON -D ALL_JSON_TO_PSRAM');
    expect(text).toContain('lib_deps = \n  ${env:esp32dev.lib_deps}\n  some/lib @ 1.0\n  other/lib');
  });

  it('reports entries the dataset does not know instead of writing them', () => {
    const cfg = emptyConfig('wled', { type: 'release', name: 'v16.0.1' }, 'esp32dev');
    cfg.options = { WLED_USE_PSRAM: true };
    cfg.usermods = { nope: { add: true, values: {} } };
    const r = generateEnv(cfg, ds16);
    expect(r.skipped).toEqual(['WLED_USE_PSRAM', 'usermod:nope']);
    expect(r.text).not.toContain('WLED_USE_PSRAM');
  });

  it('library method: folder names in custom_usermods, base usermods kept (D9) or left out (CMP-34)', () => {
    const cfg = emptyConfig('wled', { type: 'release', name: 'v16.0.1' }, 'esp32dev');
    cfg.usermods = { BH1750_v2: { add: true, values: { USERMOD_BH1750_MIN_MEASUREMENT_INTERVAL: '1000' } } };
    expect(generateEnv(cfg, ds16, { baseUsermods: ['audioreactive'] }).parts.customUsermods).toEqual(['audioreactive', 'BH1750_v2']);
    expect(generateEnv(cfg, ds16, { baseUsermods: ['audioreactive'] }).text).toContain('-D USERMOD_BH1750_MIN_MEASUREMENT_INTERVAL=1000');
    cfg.removeUsermods = ['audioreactive'];
    expect(generateEnv(cfg, ds16, { baseUsermods: ['audioreactive'] }).parts.customUsermods).toEqual(['BH1750_v2']);
    cfg.removeUsermods = [REMOVE_ALL];
    expect(generateEnv(cfg, ds16, { baseUsermods: ['audioreactive', 'x'] }).parts.customUsermods).toEqual(['BH1750_v2']);
    cfg.removeUsermods = [];
    const unknown = generateEnv(cfg, ds16);
    expect(unknown.parts.customUsermods).toEqual(['BH1750_v2']);
    expect(unknown.notes).toEqual(['base-usermods-unknown']);
  });

  it('lib_ignore from the dataset (D10): keeps the base value, skips what the base ignores already', () => {
    const cfg = emptyConfig('wled', { type: 'branch', name: 'main' }, 'esp32dev');
    cfg.options = { WLED_DISABLE_ESPNOW: true };
    const withBase = generateEnv(cfg, datasets.main, { baseLibIgnore: ['esp_dmx'] });
    expect(withBase.text).toContain('lib_ignore =\n  ${env:esp32dev.lib_ignore}\n  wled-espnow');
    expect(generateEnv(cfg, datasets.main, { baseLibIgnore: null }).text).toContain('lib_ignore =\n  wled-espnow');
    expect(generateEnv(cfg, datasets.main, { baseLibIgnore: ['wled-espnow'] }).text).not.toContain('lib_ignore');
    const unknown = generateEnv(cfg, datasets.main);
    expect(unknown.text).toContain('${env:esp32dev.lib_ignore}');
    expect(unknown.notes).toEqual([]);
    // 16.0.1 has no library wled-espnow: the flag alone
    const c16 = emptyConfig('wled', { type: 'release', name: 'v16.0.1' }, 'esp32dev');
    c16.options = { WLED_DISABLE_ESPNOW: true };
    expect(generateEnv(c16, datasets['16'], { baseLibIgnore: null }).text).not.toContain('lib_ignore');
  });

  it('library method: base entries written in short form are matched to their folder', () => {
    const cfg = emptyConfig('wled', { type: 'release', name: 'v16.0.1' }, 'esp32dev');
    cfg.removeUsermods = ['BH1750_v2'];
    expect(generateEnv(cfg, ds16, { baseUsermods: ['BH1750', 'audioreactive'] }).parts.customUsermods).toEqual(['audioreactive']);
    expect(resolveUsermodFolder('four_line_display_ALT', ['usermod_v2_four_line_display_ALT'])).toBe('usermod_v2_four_line_display_ALT');
    expect(resolveUsermodFolder('https://github.com/x/y', ['a'])).toBeUndefined();
  });

  it('old method: -D switches, raw build flags and libraries; leaving out writes build_unflags', () => {
    const ds = datasets['0.15'];
    const cfg = emptyConfig('wled', { type: 'release', name: 'v0.15.3' }, 'esp32dev');
    cfg.usermods = { BH1750_v2: { add: true, values: {} }, audioreactive: { add: true, values: {} } };
    const { text } = generateEnv(cfg, ds);
    expect(text).toContain('-D USERMOD_BH1750');
    expect(text).toContain('${esp32.AR_build_flags}');
    expect(text).not.toContain('-D USERMOD_AUDIOREACTIVE');
    expect(text).toContain('claws/BH1750 @ ^1.2.0');
    expect(text).toContain('${esp32.AR_lib_deps}');
    const rm = emptyConfig('wled', { type: 'release', name: 'v0.15.3' }, 'esp32dev');
    rm.removeUsermods = ['audioreactive'];
    expect(generateEnv(rm, ds).text).toContain('build_unflags = -D USERMOD_AUDIOREACTIVE');
  });

  it('0.14: the ALT display needs USE_ALT_DISPlAY', () => {
    const cfg = emptyConfig('wled', { type: 'release', name: 'v0.14.4' }, 'esp32dev');
    cfg.usermods = { usermod_v2_four_line_display_ALT: { add: true, values: {} } };
    expect(generateEnv(cfg, datasets['0.14']).parts.buildFlags).toEqual(['-D USERMOD_FOUR_LINE_DISPLAY', '-D USE_ALT_DISPlAY']);
  });
});

describe('loadLegacyConfig (CMP-01)', () => {
  const base: LegacyConfig = { source_id: '0', branch: { type: 'release', bname: 'v16.0.1' }, enviroment: 'esp32dev' };
  it('translates ids, keeps values, reports what the version lacks', () => {
    const r = loadLegacyConfig(
      {
        ...base,
        details: [{ id: 200, stringval: 'qio' }],
        settings: [{ id: 2900, stringval: '32' }, { id: 1800 }, { id: 4100, numval: '5' }, { id: 6000, numval: '35' }],
        usermods: [{ id: 600, options: [] }],
        hacks: [{ id: 0 }, { id: 9 }],
        envtextfield: 'saved',
      },
      loadCtx,
    );
    expect(r.dataset).toBe('16');
    expect(r.config.options).toEqual({ 'board_build.flash_mode': 'qio', DATA_PINS: '32' });
    expect(r.config.usermods.BH1750_v2).toEqual({ add: true, values: {} });
    expect(r.config.usermods.audioreactive).toEqual({ add: false, values: { I2S_SDPIN: '35' } });
    expect(r.config.hacks).toEqual([0]);
    expect(r.savedEnvText).toBe('saved');
    expect(r.issues.map((i) => i.kind)).toEqual(['dropped', 'not-in-version', 'hack-unknown']);
  });

  it('takes the fixed value of a legacy checkbox entry (DEEPSLEEP_WAKEWHENHIGH=1)', () => {
    const r = loadLegacyConfig({ ...base, usermods: [{ id: 4200, options: [{ id: 4204 }] }] }, loadCtx);
    expect(r.config.usermods.deep_sleep?.values).toEqual({ DEEPSLEEP_WAKEWHENHIGH: '1' });
  });

  it('unsupported sources (Sound Reactive, own repo) are reported and loaded as WLED', () => {
    const r = loadLegacyConfig({ ...base, source_id: '1' }, loadCtx);
    expect(r.issues[0]).toEqual({ kind: 'source-unsupported', sourceId: '1' });
    expect(r.config.source).toBe('wled');
  });
});
