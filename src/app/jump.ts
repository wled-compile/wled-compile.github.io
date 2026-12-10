import type { Dataset } from '../core/types';
import type { Target } from '../core/validate';
import type { Change } from './derived';
import { rowId } from './texts';

/** section of the page that holds an entry (to open it when jumping from the lists) */
export function sectionOf(t: Target | Change, ds: Dataset | null): string {
  if (t.kind === 'option') return ds?.options.find((o) => o.id === t.id)?.area ?? '';
  if (t.kind === 'hack') return 'hacks';
  if (t.kind === 'expert') return 'expert';
  return 'usermods';
}

export function jumpTo(t: Target | Change, ds: Dataset | null, open: (id: string) => void) {
  const sec = sectionOf(t, ds);
  if (sec === 'expert') {
    const el = document.getElementById('row-expert') as HTMLDetailsElement | null;
    if (el) el.open = true;
  } else if (sec) open(sec);
  // the section renders its rows when open: wait one frame
  requestAnimationFrame(() => {
    const row = document.getElementById(rowId(t));
    row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row?.querySelector<HTMLElement>('input,select,textarea')?.focus({ preventScroll: true });
  });
}
