import type { DefaultValue } from './types';

/**
 * Chip of the base environment and what follows from it: GPIO checks (CMP-27) and which default value of
 * an option applies. The chip comes from data (board_build.mcu of the environment, else the board table
 * data/boards.json generated from `pio boards`, else the board file of the WLED version), never from names.
 */

export interface ChipInfo {
  label: string;
  /** GPIO numbers as ranges "0-19,21-23" */
  gpio?: string;
  flash?: string;
  inputOnly?: string;
}

export function parseRanges(s: string | undefined): number[] {
  const out: number[] = [];
  for (const part of (s ?? '').split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

/** mcu of an environment: board_build.mcu, else the board table; undefined = not known (yet) */
export function mcuOf(boardMcuOption: unknown, board: string | undefined, table: Readonly<Record<string, string>>): string | undefined {
  if (typeof boardMcuOption === 'string' && boardMcuOption.trim()) return boardMcuOption.trim().toLowerCase();
  return board ? table[board] : undefined;
}

export type PinProblem = { kind: 'not-a-number'; value: string } | { kind: 'no-gpio'; pin: number } | { kind: 'flash'; pin: number };

/** problems of a pin list ("16" or "16,17"); -1 means "none" and is fine; unknown chip: only the syntax */
export function pinProblems(value: string, chip: ChipInfo | undefined): PinProblem[] {
  const out: PinProblem[] = [];
  const gpio = chip?.gpio ? new Set(parseRanges(chip.gpio)) : undefined;
  const flash = new Set(parseRanges(chip?.flash));
  for (const raw of value.split(',')) {
    const p = raw.trim();
    if (!p) continue;
    if (!/^-?\d+$/.test(p)) {
      out.push({ kind: 'not-a-number', value: p });
      continue;
    }
    const n = Number(p);
    if (n === -1) continue;
    if (n < 0 || (gpio && !gpio.has(n))) out.push({ kind: 'no-gpio', pin: n });
    else if (flash.has(n)) out.push({ kind: 'flash', pin: n });
  }
  return out;
}

/** pins of a value, without -1 and anything that is not a number */
export const pinsOf = (value: string): number[] =>
  value
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^\d+$/.test(x))
    .map(Number);

/** macros the compiler defines for a chip (as used in the #if conditions of the defaults) */
export function chipMacros(mcu: string | undefined): Set<string> {
  const m = new Set<string>();
  if (!mcu) return m;
  if (mcu === 'esp8266') {
    m.add('ESP8266').add('ARDUINO_ARCH_ESP8266');
    return m;
  }
  if (mcu.startsWith('esp32')) {
    const t = mcu.slice('esp32'.length).toUpperCase();
    m.add('ESP32').add('ARDUINO_ARCH_ESP32').add(`CONFIG_IDF_TARGET_ESP32${t}`);
    if (t) m.add(`ARDUINO_ARCH_ESP32${t}`);
  }
  return m;
}

/** macros whose value is decided by the chip; anything else unknown counts as "cannot tell" */
const CHIP_MACRO = /^(ESP8266|ESP32|ARDUINO_ARCH_ESP\w*|CONFIG_IDF_TARGET_ESP32\w*)$/;

type Tri = boolean | undefined;

/**
 * Evaluates one #if/#ifdef/#elif line with known macros. Returns undefined when the line depends on
 * something the page cannot know (e.g. SOC_… capabilities) — then the default is shown with its condition.
 */
export function evalCondition(cond: string, defined: ReadonlySet<string>, decided: (name: string) => boolean): Tri {
  const c = cond.trim();
  if (c === 'else') return true;
  const isDef = (n: string): Tri => (defined.has(n) ? true : decided(n) ? false : undefined);
  let m = /^ifdef\s+(\w+)$/.exec(c);
  if (m) return isDef(m[1]!);
  m = /^ifndef\s+(\w+)$/.exec(c);
  if (m) {
    const v = isDef(m[1]!);
    return v === undefined ? undefined : !v;
  }
  m = /^(?:el)?if\s+(.+)$/.exec(c);
  if (!m) return undefined;
  // tiny expression evaluator: defined(X), X, !, &&, ||, parentheses
  const tokens = m[1]!.match(/defined\s*\(\s*\w+\s*\)|\w+|&&|\|\||!|\(|\)|\S/g) ?? [];
  let i = 0;
  const and = (a: Tri, b: Tri): Tri => (a === false || b === false ? false : a && b ? true : undefined);
  const or = (a: Tri, b: Tri): Tri => (a === true || b === true ? true : a === false && b === false ? false : undefined);
  const primary = (): Tri => {
    const t = tokens[i++];
    if (t === undefined) return undefined;
    if (t === '!') {
      const v = primary();
      return v === undefined ? undefined : !v;
    }
    if (t === '(') {
      const v = expr();
      if (tokens[i] === ')') i++;
      return v;
    }
    const d = /^defined\s*\(\s*(\w+)\s*\)$/.exec(t);
    if (d) return isDef(d[1]!);
    if (/^\w+$/.test(t)) return /^\d+$/.test(t) ? t !== '0' : isDef(t); // CONFIG_IDF_TARGET_ESP32S3 used as value
    return undefined;
  };
  const term = (): Tri => {
    let v = primary();
    while (tokens[i] === '&&') {
      i++;
      v = and(v, primary());
    }
    return v;
  };
  const expr = (): Tri => {
    let v = term();
    while (tokens[i] === '||') {
      i++;
      v = or(v, term());
    }
    return v;
  };
  const v = expr();
  return i === tokens.length ? v : undefined;
}

/**
 * The default that applies: entries are in source order, so the first one whose conditions all hold wins
 * (if/elif/else chains). undefined when it cannot be decided; the page then lists all candidates.
 */
export function effectiveDefault(
  defaults: readonly DefaultValue[] | undefined,
  mcu: string | undefined,
  flags: ReadonlySet<string>,
): DefaultValue | undefined {
  if (!defaults?.length) return undefined;
  if (defaults.length === 1 && defaults[0]!.when.length === 0) return defaults[0];
  const macros = new Set([...chipMacros(mcu), ...flags]);
  const decided = (n: string) => mcu !== undefined && CHIP_MACRO.test(n);
  for (const d of defaults) {
    let all: Tri = true;
    for (const w of d.when) {
      const v = evalCondition(w, macros, decided);
      if (v === false) {
        all = false;
        break;
      }
      if (v === undefined) all = undefined;
    }
    if (all === true) return d;
    if (all === undefined) return undefined;
  }
  return undefined;
}
