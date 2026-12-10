import pioOptions from '../../data/pio-options.json';

/**
 * Reads platformio.ini like PlatformIO Core 6.2.0 (CMP-34, findings U1–U11 in docs/compile-env-aufloesung.md):
 *
 * 1. File syntax of Python's configparser (inline_comment_prefixes "#" ";", BasicInterpolation):
 *    a line indented deeper than its option line continues the value (spaces or tabs), "#"/";" start a
 *    comment at the line start or after whitespace, option names are lower-cased, "=" or ":" separate,
 *    an empty line inside a value is kept, "%%" means "%". Later files (extra_configs) override options.
 * 2. PlatformIO semantics (platformio/project/config.py): [env] is the base of every [env:*]; `extends`
 *    sections are walked as a stack (the last listed wins over earlier ones); ${section.option} and
 *    ${this.option} are expanded when read, in the context of the requesting section, i.e. after
 *    inheritance; options with several values are split at newlines (or ", ") and comments dropped;
 *    int/bool options are cast; old option names count for the new ones. A reference to a PlatformIO option
 *    that is not set gives its default like ProjectConfig.get() (empty for multi-value options without one,
 *    "None" for single values without one), also when the section is missing; a reference fails only for
 *    an option PlatformIO does not know (in a missing section, or not set in a custom section).
 *
 * Instead of failing like PlatformIO, problems are collected and the text is kept (shown as "not resolvable").
 * Parity with `pio project config --json-output`: tests/unit/pioIni.test.ts on frozen files.
 */

interface OptionMeta {
  scope: string;
  name: string;
  multiple?: boolean;
  type?: 'int' | 'bool';
  oldnames?: string[];
  path?: boolean;
  /** value PlatformIO uses when the option is not set */
  default?: string | number | boolean | string[];
  /** the default depends on the build machine (paths, project name) */
  machineDefault?: boolean;
}
const META = pioOptions.options as OptionMeta[];
const metaByKey = new Map(META.map((m) => [`${m.scope}.${m.name}`, m]));

export type PioValue = string | string[] | number | boolean;

export interface IniProblem {
  kind: 'parse' | 'missing-option' | 'missing-section' | 'cycle' | 'sysenv' | 'interpolation' | 'extends-cycle' | 'missing-file';
  file?: string;
  line?: number;
  section?: string;
  option?: string;
  detail: string;
}

/** raw sections of one or more files: section → option (lower-case) → value (joined lines) */
export class IniData {
  readonly sections = new Map<string, Map<string, string>>();
  readonly problems: IniProblem[] = [];

  /** add a file; options of sections that already exist are overridden (configparser.read of a further file) */
  read(text: string, file = 'platformio.ini'): this {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    let cur: Map<string, string[] | null> | null = null;
    let curName = '';
    let opt: string | null = null;
    let indent = Number.MAX_SAFE_INTEGER;
    const pending = new Map<string, Map<string, string[] | null>>();
    const seen = new Set<string>();
    lines.forEach((line, i) => {
      // inline comments exactly like configparser: per round, the next occurrence of each prefix; the
      // round ends the search as soon as one of them stands at index 0 or after whitespace
      let commentStart = -1;
      let prefixes = new Map<string, number>([
        ['#', -1],
        [';', -1],
      ]);
      while (commentStart < 0 && prefixes.size) {
        const next = new Map<string, number>();
        for (const [p, from] of prefixes) {
          const idx = line.indexOf(p, from + 1);
          if (idx === -1) continue;
          next.set(p, idx);
          if (idx === 0 || /\s/.test(line[idx - 1]!)) commentStart = commentStart < 0 ? idx : Math.min(commentStart, idx);
        }
        prefixes = next;
      }
      const stripped = line.trim();
      if (stripped.startsWith('#') || stripped.startsWith(';')) commentStart = 0;
      const value = (commentStart >= 0 ? line.slice(0, commentStart) : line).trim();
      if (!value) {
        // an empty line (without comment) is part of a multi-line value
        if (commentStart < 0 && cur && opt && cur.get(opt)) cur.get(opt)!.push('');
        return;
      }
      const lead = /\S/.exec(line)?.index ?? 0;
      if (cur && opt && lead > indent) {
        cur.get(opt)?.push(value);
        return;
      }
      indent = lead;
      const sect = /^\[(?<h>.+)\]/.exec(value);
      if (sect) {
        curName = sect.groups!.h!;
        if (seen.has(curName)) this.problems.push({ kind: 'parse', file, line: i + 1, detail: `duplicate section [${curName}]` });
        seen.add(curName);
        cur = pending.get(curName) ?? new Map();
        pending.set(curName, cur);
        opt = null;
        return;
      }
      if (!cur) {
        this.problems.push({ kind: 'parse', file, line: i + 1, detail: 'option outside a section' });
        return;
      }
      const m = /^(?<o>.*?)\s*(?<d>[=:])\s*(?<v>.*)$/.exec(value);
      if (!m || !m.groups!.o) {
        this.problems.push({ kind: 'parse', file, line: i + 1, detail: `not an option: ${value}` });
        return;
      }
      opt = m.groups!.o!.trimEnd().toLowerCase();
      if (seen.has(`${curName}\u0000${opt}`))
        this.problems.push({ kind: 'parse', file, line: i + 1, section: curName, option: opt, detail: `duplicate option ${opt}` });
      seen.add(`${curName}\u0000${opt}`);
      cur.set(opt, [m.groups!.v!.trim()]);
    });
    for (const [name, opts] of pending) {
      const target = this.sections.get(name) ?? new Map<string, string>();
      for (const [o, vals] of opts) target.set(o, (vals ?? []).join('\n').replace(/\s+$/, ''));
      this.sections.set(name, target);
    }
    return this;
  }
}

const MISSING = Symbol('missing');

export class PioConfig {
  readonly problems: IniProblem[] = [];
  private depth = 0;

  constructor(readonly data: IniData) {
    this.problems.push(...data.problems);
  }

  /** extra_configs of [platformio] (file names or glob patterns relative to the project) */
  extraConfigs(): string[] {
    const v = this.get('platformio', 'extra_configs');
    return Array.isArray(v) ? v : [];
  }

  sections(): string[] {
    return [...this.data.sections.keys()];
  }

  envs(): string[] {
    return this.sections()
      .filter((s) => s.startsWith('env:'))
      .map((s) => s.slice(4));
  }

  private raw(section: string, option: string): string | undefined {
    const v = this.data.sections.get(section)?.get(option);
    if (v === undefined) return undefined;
    // configparser BasicInterpolation: "%%" is a literal "%"; any other "%" makes PlatformIO fail
    if (/%(?!%)/.test(v.replace(/%%/g, '')))
      this.problem({ kind: 'interpolation', section, option, detail: `"%" must be written as "%%"` });
    return v.replace(/%%/g, '%');
  }

  private static scope(section: string): string {
    return section.includes(':') ? section.split(':', 1)[0]! : section;
  }

  private static meta(section: string, option: string): OptionMeta | undefined {
    const scope = PioConfig.scope(section);
    if (scope !== 'platformio' && scope !== 'env') return undefined;
    return metaByKey.get(`${scope}.${option}`) ?? META.find((m) => m.scope === scope && m.oldnames?.includes(option));
  }

  /** str() of ProjectConfig.get() for an option that is not set: its default, cast and joined like a value */
  static defaultText(m: OptionMeta): string {
    const d = m.default;
    if (d === undefined) return m.multiple ? '' : 'None';
    if (Array.isArray(d)) return d.join('\n');
    if (typeof d === 'boolean') return d ? 'True' : 'False';
    return String(d);
  }

  static multi(items: string): string[] {
    if (!items) return [];
    const parts = items.includes('\n') ? items.split('\n') : items.split(', ');
    const out: string[] = [];
    for (let item of parts) {
      item = item.trim();
      if (!item || item.startsWith(';') || item.startsWith('#')) continue;
      if (item.includes(';')) item = item.replace(/\s+;.*$/, '').trim();
      out.push(item);
    }
    return out;
  }

  /** sections in the order PlatformIO looks up options: the section, its extends (last first), …, [env] */
  walk(root: string): string[] {
    const queue = root.startsWith('env:') ? ['env', root] : [root];
    const done: string[] = [];
    let guard = 0;
    while (queue.length) {
      const section = queue.pop()!;
      if (++guard > 1000) {
        this.problem({ kind: 'extends-cycle', section: root, detail: 'extends never ends (cycle)' });
        break;
      }
      done.push(section);
      if (!this.data.sections.has(section)) continue;
      const ext = this.raw(section, 'extends');
      if (ext !== undefined) {
        const next = PioConfig.multi(ext);
        if (next.some((n) => done.includes(n) && n !== 'env')) {
          this.problem({ kind: 'extends-cycle', section, detail: `extends cycle via ${next.join(', ')}` });
          queue.push(...next.filter((n) => !done.includes(n)));
        } else queue.push(...next);
      }
    }
    return done;
  }

  options(section: string): string[] {
    const out: string[] = [];
    for (const s of this.walk(section)) for (const o of this.data.sections.get(s)?.keys() ?? []) if (!out.includes(o)) out.push(o);
    return out;
  }

  /** section that provides the value of an option (for "origin" in the env view) */
  origin(section: string, option: string): string | undefined {
    const m = PioConfig.meta(section, option);
    for (const s of this.walk(section)) {
      for (const o of this.data.sections.get(s)?.keys() ?? [])
        if (o === option || (m && (m.name === o || m.oldnames?.includes(o)))) return s;
    }
    return undefined;
  }

  private traverse(section: string, option: string, m: OptionMeta | undefined): string | typeof MISSING {
    for (const s of this.walk(section)) {
      for (const o of this.data.sections.get(s)?.keys() ?? []) {
        if (o === option || (m && (m.name === o || m.oldnames?.includes(o)))) return this.raw(s, o)!;
      }
    }
    return MISSING;
  }

  private problem(p: IniProblem) {
    if (!this.problems.some((x) => x.kind === p.kind && x.section === p.section && x.option === p.option && x.detail === p.detail))
      this.problems.push(p);
  }

  getRaw(section: string, option: string): string | undefined {
    const m = PioConfig.meta(section, option);
    let v = this.traverse(section, option, m);
    // like PlatformIO: a name with capitals (${esp32.AR_build_flags}) misses the lower-cased options of the
    // walk, then configparser finds it case-insensitively in that one section, without inheritance
    if (v === MISSING && !m && option !== option.toLowerCase()) v = this.raw(section, option.toLowerCase()) ?? MISSING;
    if (v === MISSING) return undefined;
    return this.expand(section, option, v);
  }

  private expand(section: string, option: string, value: string): string {
    if (!value.includes('${') || !value.includes('}')) return value;
    return value.replace(/\$\{(?:([^.}()]+)\.)?([^}]+)\}/g, (whole, sec: string | undefined, opt: string) => {
      if (sec === undefined) return whole; // built-in or SCons variable, kept as is
      if (sec === 'sysenv') {
        this.problem({ kind: 'sysenv', section, option, detail: `${whole} depends on the build machine` });
        return whole;
      }
      let target = sec;
      if (sec === 'this') {
        target = section;
        if (opt === '__env__') {
          if (!section.startsWith('env:')) {
            this.problem({ kind: 'interpolation', section, option, detail: `${whole} outside an environment` });
            return whole;
          }
          return section.slice(4);
        }
      }
      if (this.depth > 50) {
        this.problem({ kind: 'cycle', section, option, detail: `infinite recursion via ${whole}` });
        return whole;
      }
      // a missing section fails only for options PlatformIO does not know (known ones give their default)
      if (!this.data.sections.has(target) && !(target.startsWith('env:') || target === 'env') && !PioConfig.meta(target, opt)) {
        this.problem({ kind: 'missing-section', section, option, detail: `${whole}: no section [${target}]` });
        return whole;
      }
      this.depth++;
      try {
        const v = this.get(target, opt);
        if (v === null) {
          const m = PioConfig.meta(target, opt);
          if (m?.machineDefault) {
            this.problem({ kind: 'sysenv', section, option, detail: `${whole} depends on the build machine` });
            return whole;
          }
          if (m) return PioConfig.defaultText(m);
          this.problem({ kind: 'missing-option', section, option, detail: `${whole}: no option '${opt}' in section [${target}]` });
          return whole;
        }
        return Array.isArray(v) ? v.join('\n') : String(v);
      } finally {
        this.depth--;
      }
    });
  }

  /** value like ProjectConfig.get(): null when the option is not set anywhere */
  get(section: string, option: string): PioValue | null {
    const raw = this.getRaw(section, option);
    if (raw === undefined) return null;
    const m = PioConfig.meta(section, option);
    if (!m) return raw;
    const cast = (s: string): string | number | boolean => {
      if (m.type === 'int') {
        const n = Number.parseInt(s, 10);
        return Number.isNaN(n) ? s : n;
      }
      if (m.type === 'bool') {
        const l = s.trim().toLowerCase();
        if (['1', 'true', 't', 'yes', 'y', 'on'].includes(l)) return true;
        if (['0', 'false', 'f', 'no', 'n', 'off'].includes(l)) return false;
      }
      return s;
    };
    if (m.multiple) return PioConfig.multi(raw).map((x) => String(cast(x)));
    return cast(raw);
  }

  items(section: string): [string, PioValue | null][] {
    return this.options(section).map((o) => [o, this.get(section, o)]);
  }

  /** like `pio project config --json-output` (ProjectConfig.as_tuple) */
  asTuple(): [string, [string, PioValue | null][]][] {
    return this.sections().map((s) => [s, this.items(s)]);
  }
}

/** parse one or more files (platformio.ini first, then the extra_configs in order) */
export function parsePio(files: readonly { name: string; text: string }[]): PioConfig {
  const data = new IniData();
  for (const f of files) data.read(f.text, f.name);
  return new PioConfig(data);
}
