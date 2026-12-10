import { pinProblems, pinsOf, type ChipInfo, type PinProblem } from './chip';
import type { Config, Dataset, Setting, Usermod, Value } from './types';

/**
 * Checks of a configuration against the dataset (CMP-26, CMP-27, CMP-17). Nothing blocks the build: every
 * finding is a warning the page shows at the entry, in the list and once more before building.
 */

/** where a finding belongs: a core option, a usermod or a define of a usermod */
export type Target = { kind: 'option'; id: string } | { kind: 'usermod'; id: string } | { kind: 'define'; usermod: string; id: string };

export type Finding =
  | { code: 'chip'; target: Target; chips: string[]; chip: string }
  | { code: 'requires'; target: Target; missing: Target }
  | { code: 'requires-any'; target: Target; any: string[] }
  | { code: 'conflicts'; target: Target; other: Target }
  | { code: 'range'; target: Target; min?: number | undefined; max?: number | undefined }
  | { code: 'number'; target: Target }
  | { code: 'enum'; target: Target }
  | { code: 'length'; target: Target; minLength?: number | undefined; maxLength?: number | undefined }
  | { code: 'pattern'; target: Target }
  | { code: 'pin'; target: Target; problem: PinProblem }
  | { code: 'pin-twice'; target: Target; pin: number; others: Target[] }
  | { code: 'secret'; target: Target };

export const severity = (f: Finding): 'danger' | 'warn' =>
  f.code === 'requires' || f.code === 'requires-any' || f.code === 'conflicts' || f.code === 'pin-twice' ? 'warn' : 'danger';

export const targetKey = (t: Target) => (t.kind === 'define' ? `define:${t.usermod}:${t.id}` : `${t.kind}:${t.id}`);

export interface ValidateContext {
  /** chip family of the base environment (e.g. esp32s3); undefined = unknown, no chip checks */
  mcu?: string | undefined;
  chip?: ChipInfo | undefined;
  /** public mode: private data would be readable for everyone (CMP-17) */
  publicMode: boolean;
  /** usermods already in the base environment (ids), they count as present for `requires` */
  baseUsermods?: readonly string[];
  /** defines set by the base environment (names), they count as present for `requires` */
  baseDefines?: ReadonlySet<string>;
}

const isNumber = (v: string) => /^-?\d+(\.\d+)?f?$/i.test(v.trim());

/** value checks of one setting */
function checkValue(s: Setting, v: Value, target: Target, chip: ChipInfo | undefined, out: Finding[]) {
  if (v === true) return;
  if (s.type === 'int' || s.type === 'float') {
    if (v.trim() === '') return;
    if (!isNumber(v) || (s.type === 'int' && !/^-?\d+$/.test(v.trim()))) {
      out.push({ code: 'number', target });
      return;
    }
    const n = Number.parseFloat(v);
    if ((s.min !== undefined && n < s.min) || (s.max !== undefined && n > s.max))
      out.push({ code: 'range', target, min: s.min, max: s.max });
  } else if (s.type === 'pin' || s.type === 'pins') {
    for (const p of pinProblems(v, chip)) out.push({ code: 'pin', target, problem: p });
    if (s.type === 'pin' && v.includes(',')) out.push({ code: 'number', target });
  } else if (s.type === 'enum' && s.values?.length) {
    const allowed = s.values.map((x) => (typeof x === 'string' ? x : x.value));
    if (v !== '' && !allowed.includes(v)) out.push({ code: 'enum', target });
  } else if (s.type === 'enumList' && s.values?.length) {
    const allowed = s.values.map((x) => (typeof x === 'string' ? x : x.value));
    if (v.split(',').some((x) => x.trim() && !allowed.includes(x.trim()))) out.push({ code: 'enum', target });
  } else if (s.type === 'string') {
    if ((s.minLength !== undefined && v.length < s.minLength) || (s.maxLength !== undefined && v.length > s.maxLength))
      out.push({ code: 'length', target, minLength: s.minLength, maxLength: s.maxLength });
    if (s.pattern && v && !new RegExp(s.pattern).test(v)) out.push({ code: 'pattern', target });
  }
}

export function validate(cfg: Config, ds: Dataset, ctx: ValidateContext): Finding[] {
  const out: Finding[] = [];
  const optIds = new Set(ds.options.map((o) => o.id));
  const baseUm = new Set(ctx.baseUsermods ?? []);
  const umPresent = (id: string) => (cfg.usermods[id]?.add ?? false) || (baseUm.has(id) && !cfg.removeUsermods.includes(id));
  const optSet = (id: string) => cfg.options[id] !== undefined || (ctx.baseDefines?.has(id) ?? false);
  const chipOk = (chips: string[] | undefined) => !chips?.length || ctx.mcu === undefined || chips.includes(ctx.mcu);
  const pins: { pin: number; target: Target }[] = [];

  const common = (s: Setting, v: Value, target: Target, isSet: (id: string) => boolean, scopeTarget: (id: string) => Target) => {
    if (!chipOk(s.chips)) out.push({ code: 'chip', target, chips: s.chips ?? [], chip: ctx.mcu ?? '' });
    for (const r of s.requires ?? []) if (!isSet(r)) out.push({ code: 'requires', target, missing: scopeTarget(r) });
    for (const c of s.conflicts ?? []) if (isSet(c)) out.push({ code: 'conflicts', target, other: scopeTarget(c) });
    checkValue(s, v, target, ctx.chip, out);
    if (s.secret && ctx.publicMode && v !== '') out.push({ code: 'secret', target });
    if ((s.type === 'pin' || s.type === 'pins') && v !== true) for (const p of pinsOf(v)) pins.push({ pin: p, target });
  };

  for (const o of ds.options) {
    const v = cfg.options[o.id];
    if (v === undefined) continue;
    const target: Target = { kind: 'option', id: o.id };
    common(o, v, target, optSet, (id) => (optIds.has(id) ? { kind: 'option', id } : { kind: 'usermod', id }));
  }

  for (const um of ds.usermods) {
    const choice = cfg.usermods[um.id];
    if (!choice) continue;
    const target: Target = { kind: 'usermod', id: um.id };
    if (choice.add) checkUsermod(um, target, umPresent, chipOk, ctx, out);
    const defSet = (id: string) => choice.values[id] !== undefined || optSet(id);
    for (const d of um.defines) {
      const v = choice.values[d.id];
      if (v === undefined) continue;
      common(d, v, { kind: 'define', usermod: um.id, id: d.id }, defSet, (id) =>
        um.defines.some((x) => x.id === id) ? { kind: 'define', usermod: um.id, id } : { kind: 'option', id },
      );
    }
  }

  // a GPIO used by two settings (CMP-27)
  const byPin = new Map<number, Target[]>();
  for (const p of pins) byPin.set(p.pin, [...(byPin.get(p.pin) ?? []), p.target]);
  for (const [pin, ts] of byPin) {
    const unique = ts.filter((t, i) => ts.findIndex((x) => targetKey(x) === targetKey(t)) === i);
    if (unique.length > 1) out.push({ code: 'pin-twice', target: unique[1]!, pin, others: unique.filter((_, i) => i !== 1) });
  }
  return out;
}

function checkUsermod(
  um: Usermod,
  target: Target,
  present: (id: string) => boolean,
  chipOk: (c: string[] | undefined) => boolean,
  ctx: ValidateContext,
  out: Finding[],
) {
  if (!chipOk(um.chips)) out.push({ code: 'chip', target, chips: um.chips ?? [], chip: ctx.mcu ?? '' });
  for (const r of um.requires ?? []) if (!present(r)) out.push({ code: 'requires', target, missing: { kind: 'usermod', id: r } });
  if (um.requiresAny?.length && !um.requiresAny.some(present)) out.push({ code: 'requires-any', target, any: um.requiresAny });
  for (const c of um.conflicts ?? []) if (present(c)) out.push({ code: 'conflicts', target, other: { kind: 'usermod', id: c } });
}
