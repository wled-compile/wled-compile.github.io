import type { TFunction } from 'i18next';
import type { Dataset, Hack, Lang, Setting, Text } from '../core/types';
import type { Finding, Target } from '../core/validate';
import { chips, hacks } from './data';
import type { Change } from './derived';

/** labels of entries and findings in the current language (CMP-28: define names stay visible, untranslated) */

export const tx = (t: Text | undefined, lang: Lang) => (t ? (t[lang] ?? t.en) : '');

export const chipLabel = (mcu: string) => chips[mcu]?.label ?? mcu.toUpperCase();

export function settingOf(ds: Dataset | null, t: Target): Setting | undefined {
  if (!ds) return undefined;
  if (t.kind === 'option') return ds.options.find((o) => o.id === t.id);
  if (t.kind === 'define') return ds.usermods.find((u) => u.id === t.usermod)?.defines.find((d) => d.id === t.id);
  return undefined;
}

export function targetLabel(ds: Dataset | null, t: Target, lang: Lang, tr: TFunction): string {
  if (t.kind === 'usermod') {
    const um = ds?.usermods.find((u) => u.id === t.id);
    return tr('app.change.usermod', { name: um ? tx(um.label, lang) : t.id });
  }
  const s = settingOf(ds, t);
  if (t.kind === 'define') {
    const um = ds?.usermods.find((u) => u.id === t.usermod);
    return `${um ? tx(um.label, lang) : t.usermod}: ${s ? tx(s.label, lang) : t.id}`;
  }
  return s ? tx(s.label, lang) : t.id;
}

/** id of the row on the page, for jumping from the lists */
export const rowId = (t: Target | Change): string => {
  if (t.kind === 'define') return `row-def-${t.usermod}-${t.id}`.replace(/[^\w-]/g, '_');
  if (t.kind === 'hack') return `row-hack-${t.id}`;
  if (t.kind === 'expert') return `row-expert`;
  if (t.kind === 'remove') return `row-um-${t.id}`.replace(/[^\w-]/g, '_');
  return `row-${t.kind === 'usermod' ? 'um' : 'opt'}-${t.id}`.replace(/[^\w-]/g, '_');
};

export function findingText(f: Finding, ds: Dataset | null, lang: Lang, tr: TFunction): string {
  const name = targetLabel(ds, f.target, lang, tr);
  switch (f.code) {
    case 'chip':
      return tr('app.find.chip', { name, chips: f.chips.map(chipLabel).join(', '), chip: chipLabel(f.chip) });
    case 'requires':
      return tr('app.find.requires', { name, other: targetLabel(ds, f.missing, lang, tr) });
    case 'requires-any':
      return tr('app.find.requiresAny', {
        name,
        list: f.any.map((id) => targetLabel(ds, { kind: 'usermod', id }, lang, tr)).join(tr('app.or')),
      });
    case 'conflicts':
      return tr('app.find.conflicts', { name, other: targetLabel(ds, f.other, lang, tr) });
    case 'range':
      return tr('app.find.range', { name, min: f.min ?? '…', max: f.max ?? '…' });
    case 'number':
      return tr('app.find.number', { name });
    case 'enum':
      return tr('app.find.enum', { name });
    case 'length':
      return tr('app.find.length', { name, min: f.minLength ?? 0, max: f.maxLength ?? '…' });
    case 'pattern':
      return tr('app.find.pattern', { name });
    case 'pin':
      if (f.problem.kind === 'not-a-number') return tr('app.find.pinNaN', { name, value: f.problem.value });
      if (f.problem.kind === 'flash') return tr('app.find.pinFlash', { name, pin: f.problem.pin });
      return tr('app.find.pinNone', { name, pin: f.problem.pin });
    case 'pin-twice':
      return tr('app.find.pinTwice', {
        pin: f.pin,
        list: [f.target, ...f.others].map((x) => targetLabel(ds, x, lang, tr)).join(', '),
      });
    case 'secret':
      return tr('app.find.secret', { name });
  }
}

export const hackById = (id: number): Hack | undefined => hacks.find((h) => h.id === id);

export function changeLabel(c: Change, ds: Dataset | null, lang: Lang, tr: TFunction): string {
  switch (c.kind) {
    case 'option':
    case 'usermod':
    case 'define':
      return targetLabel(ds, c, lang, tr);
    case 'remove': {
      const um = ds?.usermods.find((u) => u.id === c.id);
      return tr('app.change.remove', { name: c.id === '*' ? tr('app.change.allBase') : um ? tx(um.label, lang) : c.id });
    }
    case 'hack':
      return tr('app.change.hack', { name: tx(hackById(c.id)?.label, lang) || String(c.id) });
    case 'expert':
      return tr('app.change.expert', { field: c.field === 'buildFlags' ? 'build_flags' : 'lib_deps' });
  }
}
