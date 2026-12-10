/**
 * Build flags as PlatformIO hands them to SCons: split like a shell (quotes keep spaces), "-D X" and
 * "-DX" become one token "-D X" (U9: the legacy page split at " -" and showed only -D).
 */
export function flagTokens(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (const ch of s) {
    if (q) {
      cur += ch;
      if (ch === q) q = null;
    } else if (ch === "'" || ch === '"') {
      cur += ch;
      q = ch;
    } else if (/\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  const joined: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const t = out[i]!;
    if ((t === '-D' || t === '-U' || t === '-include') && i + 1 < out.length) joined.push(`${t} ${out[++i]}`);
    else if (/^-[DU]\S/.test(t)) joined.push(`${t.slice(0, 2)} ${t.slice(2)}`);
    else joined.push(t);
  }
  return joined;
}

/** define name of a "-D NAME[=value]" token */
export const defineName = (t: string): string | undefined => /^-D (\w+)/.exec(t)?.[1];

/**
 * build_unflags like PlatformIO (ProcessUnFlags): "-D NAME" (with or without value) removes every define
 * of that name, other flags are removed when equal.
 */
export function applyUnflags(flags: readonly string[], unflags: readonly string[]): { kept: string[]; removed: string[] } {
  const names = new Set(unflags.map(defineName).filter((n) => n !== undefined));
  const exact = new Set(unflags.filter((u) => defineName(u) === undefined));
  const kept: string[] = [];
  const removed: string[] = [];
  for (const f of flags) {
    const n = defineName(f);
    if ((n !== undefined && names.has(n)) || exact.has(f)) removed.push(f);
    else kept.push(f);
  }
  return { kept, removed };
}
