import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import pioOptions from '../../data/pio-options.json';
import { IniData, parsePio, PioConfig } from '../../src/core/pioIni';

/**
 * Parity of the platformio.ini parser with PlatformIO (CMP-34): frozen files of WLED 0.14.4, 0.15.3,
 * 16.0.1, 16.1.0, main, MoonModules mdev and hand-written special cases, each with the output of
 * `pio project config --json-output` (PlatformIO Core 6.2.0, tests/fixtures/pio/README.md).
 * This checks the logic, not a data state: the page always reads the live file.
 */
const DIR = join(process.cwd(), 'tests/fixtures/pio');
const PATHS = new Set(pioOptions.options.filter((o) => o.scope === 'platformio' && 'path' in o).map((o) => o.name));

function load(dir: string) {
  const main = readFileSync(join(dir, 'platformio.ini'), 'utf8');
  const first = parsePio([{ name: 'platformio.ini', text: main }]);
  const files = [{ name: 'platformio.ini', text: main }];
  for (const f of first.extraConfigs()) if (existsSync(join(dir, f))) files.push({ name: f, text: readFileSync(join(dir, f), 'utf8') });
  return parsePio(files);
}

describe('platformio.ini parser = pio project config (CMP-34)', () => {
  const dirs = readdirSync(DIR).filter((d) => existsSync(join(DIR, d, 'expected.json')));
  it('has the frozen WLED files and the special cases', () => {
    expect(dirs.sort()).toEqual(['edge-cases', 'mm-mdev', 'wled-0.14.4', 'wled-0.15.3', 'wled-16.0.1', 'wled-16.1.0', 'wled-main']);
  });

  it.each(dirs)('%s: every section and option like PlatformIO', (d) => {
    const expected = JSON.parse(readFileSync(join(DIR, d, 'expected.json'), 'utf8')) as { config: [string, [string, unknown][]][] };
    const cfg = load(join(DIR, d));
    const ours = cfg.asTuple().map(([s, items]) => [s, s === 'platformio' ? items.filter(([k]) => !PATHS.has(k)) : items]);
    expect(ours).toEqual(expected.config);
    expect(cfg.problems).toEqual([]);
  });

  it('counts the environments of the frozen files', () => {
    const n = Object.fromEntries(dirs.filter((d) => d !== 'edge-cases').map((d) => [d, load(join(DIR, d)).envs().length]));
    expect(n).toEqual({ 'mm-mdev': 104, 'wled-0.14.4': 42, 'wled-0.15.3': 21, 'wled-16.0.1': 34, 'wled-16.1.0': 34, 'wled-main': 43 });
  });

  it('16.0.1 with the sample override: PlatformIO fails, the parser reports the missing option and goes on', () => {
    const cfg = load(join(DIR, 'wled-16.0.1-override'));
    expect(cfg.envs().length).toBeGreaterThan(34);
    cfg.asTuple();
    expect(cfg.problems).toContainEqual(
      expect.objectContaining({
        kind: 'missing-option',
        detail: expect.stringContaining("no option 'custom_usermods' in section [env:esp01_1m_full]"),
      }),
    );
  });
});

describe('special cases PlatformIO cannot show (it hangs or fails)', () => {
  it('extends cycle is reported instead of looping forever', () => {
    const cfg = parsePio([{ name: 'p.ini', text: '[env:a]\nextends = env:b\nboard = x\n[env:b]\nextends = env:a\n' }]);
    expect(cfg.get('env:a', 'board')).toBe('x');
    expect(cfg.problems.map((p) => p.kind)).toContain('extends-cycle');
  });

  it('interpolation cycle is reported', () => {
    const cfg = parsePio([{ name: 'p.ini', text: '[a]\nx = ${a.y}\ny = ${a.x}\n' }]);
    expect(cfg.get('a', 'x')).toContain('${');
    expect(cfg.problems.map((p) => p.kind)).toContain('cycle');
  });

  it('${sysenv.*}, missing sections and a lone "%" are shown as not resolvable', () => {
    const cfg = parsePio([{ name: 'p.ini', text: '[env:a]\nbuild_flags = -D A=${sysenv.HOME} ${nope.x}\nother = 5%\n' }]);
    expect(cfg.get('env:a', 'build_flags')).toEqual(['-D A=${sysenv.HOME} ${nope.x}']);
    cfg.get('env:a', 'other');
    expect(cfg.problems.map((p) => p.kind).sort()).toEqual(['interpolation', 'missing-section', 'sysenv']);
  });

  it('unset options with a machine-dependent default (paths) are not resolvable; unknown options still fail', () => {
    const cfg = parsePio([
      {
        name: 'p.ini',
        // checked with PlatformIO 6.2.0: ${platformio.default_envs} → "", ${env:zz.build_type} → "release" (no [env:zz])
        text: '[platformio]\n[common]\nx = 1\n[env:a]\nbuild_flags = -D D=${platformio.build_dir} -D E=${platformio.default_envs} -D B=${env:zz.build_type}\ncustom = ${common.nope}\n',
      },
    ]);
    expect(cfg.get('env:a', 'build_flags')).toEqual(['-D D=${platformio.build_dir} -D E= -D B=release']);
    cfg.get('env:a', 'custom');
    expect(cfg.problems.map((p) => p.kind).sort()).toEqual(['missing-option', 'sysenv']);
  });

  it('known [platformio] options give their default even without a [platformio] section (PlatformIO 6.2.0)', () => {
    const cfg = parsePio([
      {
        name: 'p.ini',
        text: '[env:a]\nx = A${platformio.default_envs}B ${platformio.description} ${platformio.build_cache_dir}\ny = ${platformio.nope}\n',
      },
    ]);
    expect(cfg.get('env:a', 'x')).toBe('AB None None');
    cfg.get('env:a', 'y');
    expect(cfg.problems.map((p) => p.kind)).toEqual(['missing-section']);
  });

  it('configparser comment rule: the first prefix round decides (checked with Python: "x#y #z")', () => {
    const d = new IniData().read('[s]\na = x#y #z ;w\nb = u;v ;w\n');
    expect(d.sections.get('s')).toEqual(
      new Map([
        ['a', 'x#y #z'],
        ['b', 'u;v'],
      ]),
    );
  });

  it('multi-value split like parse_multi_values', () => {
    expect(PioConfig.multi('a, b, c')).toEqual(['a', 'b', 'c']);
    expect(PioConfig.multi('a,b')).toEqual(['a,b']);
    expect(PioConfig.multi('\na ; c\n; x\n#y\nb')).toEqual(['a', 'b']);
  });
});
