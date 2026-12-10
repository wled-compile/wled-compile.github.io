/**
 * Simulation of the legacy backend (CMP-05) as far as the page sees it: gate_post2.php (public and
 * private) and validate.php. Rules copied from the PHP files of the server (docs/compile-backend.md);
 * no secrets: the private hash is replaced by a fixed fake.
 */

/** repo prefixes the gate accepts, case-sensitive (str_starts_with in gate_post2.php) */
export const GATE_REPO_PREFIXES = [
  'github.com/Aircoookie/WLED',
  'api.github.com/repos/Aircoookie/WLED',
  'github.com/wled-dev/WLED',
  'api.github.com/repos/wled-dev/WLED',
  'github.com/wled/WLED',
  'api.github.com/repos/wled/WLED',
  'github.com/moonmodules/WLED',
  'api.github.com/repos/MoonModules/WLED',
];

export interface Dispatch {
  inputs: { input_test_data: string; wf_ident: string; wf_date: string; wf_repo: string; wf_hacks: string };
}

export function createBackendMock(opts: { now?: Date; ticketValid?: 'OK' | 'EXPIRED' | 'ERROR' } = {}) {
  const dispatches: Dispatch[] = [];
  const now = opts.now ?? new Date(Date.UTC(2026, 11, 4, 10, 20, 30));
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  const time = `${date}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;

  /** POST gate_post2.php: returns the answer text like the PHP file */
  function gate(url: string, body: string): string {
    const u = new URL(url);
    const priv = u.pathname.includes('/cs-api/');
    if (priv && (opts.ticketValid ?? 'OK') !== 'OK') return 'ERROR';
    const repo = u.searchParams.get('repo') ?? '';
    if (!GATE_REPO_PREFIXES.some((p) => repo.startsWith(p))) return priv ? 'ERROR' : 'ERROR1';
    if (!body) return priv ? 'ERROR' : 'ERROR2';
    const ident = `${priv ? '01' : ''}${time}AbCdEfGhIj`;
    dispatches.push({
      inputs: {
        input_test_data: body,
        wf_ident: ident,
        wf_date: date,
        wf_repo: `https://${repo}`,
        wf_hacks: u.searchParams.get('hacks') ?? '',
      },
    });
    return priv ? `${date};${ident}${'0'.repeat(64)}` : `${date};${ident}`;
  }

  /** GET validate.php */
  function validate(): string {
    return opts.ticketValid ?? 'OK';
  }

  return { gate, validate, dispatches, date };
}
