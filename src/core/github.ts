import type { Ref, Source } from './types';

/**
 * Live data straight from GitHub (CMP-12, CMP-21, CMP-30, CMP-34): branch and release lists from
 * api.github.com (60 requests per hour and IP without login), platformio.ini and board files from
 * raw.githubusercontent.com (no such limit). Answers are kept for the session, so switching back and forth
 * costs no further requests.
 */

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const GITHUB_API = 'https://api.github.com/repos/';
export const GITHUB_RAW = 'https://raw.githubusercontent.com/';

export class GithubError extends Error {
  constructor(
    readonly kind: 'rate-limit' | 'not-found' | 'network' | 'http',
    readonly status = 0,
    /** rate limit: when requests are possible again */
    readonly resetAt?: Date,
  ) {
    super(`GitHub ${kind}${status ? ` ${status}` : ''}`);
  }
}

export interface Release {
  name: string;
  prerelease: boolean;
  zipball: string;
}
export interface RefList {
  branches: string[];
  /** newest first, as GitHub lists them */
  releases: Release[];
}

interface CacheStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const memory = new Map<string, string>();
const memoryStore: CacheStore = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v) };

function sessionStore(): CacheStore {
  try {
    if (typeof sessionStorage !== 'undefined') return sessionStorage;
  } catch {
    /* blocked storage: keep answers in memory */
  }
  return memoryStore;
}

export interface GithubClientOptions {
  fetch?: Fetch;
  cache?: CacheStore;
  /** minutes an API answer stays valid (branch lists change rarely) */
  ttlMinutes?: number;
  now?: () => number;
}

export function createGithubClient(opts: GithubClientOptions = {}) {
  const f: Fetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const cache = opts.cache ?? sessionStore();
  const ttl = (opts.ttlMinutes ?? 15) * 60_000;
  const now = opts.now ?? (() => Date.now());
  const inflight = new Map<string, Promise<unknown>>();

  async function request(url: string): Promise<Response> {
    let res: Response;
    try {
      res = await f(url);
    } catch {
      throw new GithubError('network');
    }
    if (res.ok) return res;
    if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(res.headers.get('x-ratelimit-reset'));
      throw new GithubError('rate-limit', res.status, reset ? new Date(reset * 1000) : undefined);
    }
    throw new GithubError(res.status === 404 ? 'not-found' : 'http', res.status);
  }

  /** cached for the session; parallel calls for the same url share one request */
  function cached<T>(key: string, load: () => Promise<T>, ttlMs = ttl): Promise<T> {
    const hit = cache.getItem(key);
    if (hit) {
      try {
        const { at, v } = JSON.parse(hit) as { at: number; v: T };
        if (now() - at < ttlMs) return Promise.resolve(v);
      } catch {
        /* broken entry: load again */
      }
    }
    const running = inflight.get(key) as Promise<T> | undefined;
    if (running) return running;
    const p = load()
      .then((v) => {
        try {
          cache.setItem(key, JSON.stringify({ at: now(), v }));
        } catch {
          /* storage full: works without cache */
        }
        return v;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  const apiOwner = (s: Pick<Source, 'owner' | 'apiOwner'>) => s.apiOwner ?? s.owner;

  return {
    /** branches and releases of a source (two API requests, then cached) */
    refs(src: Pick<Source, 'owner' | 'apiOwner' | 'repo'>): Promise<RefList> {
      const base = `${GITHUB_API}${apiOwner(src)}/${src.repo}`;
      return cached(`gh:refs:${base}`, async () => {
        const [b, r] = await Promise.all([
          request(`${base}/branches?per_page=100`).then((x) => x.json() as Promise<{ name: string }[]>),
          request(`${base}/releases?per_page=100`).then(
            (x) => x.json() as Promise<{ tag_name: string; prerelease: boolean; draft?: boolean; zipball_url: string }[]>,
          ),
        ]);
        return {
          branches: b.map((x) => x.name),
          releases: r.filter((x) => !x.draft).map((x) => ({ name: x.tag_name, prerelease: x.prerelease, zipball: x.zipball_url })),
        };
      });
    },

    /** a file of a branch or tag from raw.githubusercontent.com; null = not there */
    async rawFile(src: Pick<Source, 'owner' | 'repo'>, ref: Ref, path: string): Promise<string | null> {
      const url = `${GITHUB_RAW}${src.owner}/${src.repo}/${ref.type === 'release' ? 'refs/tags' : 'refs/heads'}/${ref.name}/${path}`;
      // main/mdev change often (CMP-34: always live): keep raw files only for a few minutes
      return cached(
        `gh:raw:${url}`,
        async () => {
          try {
            return await (await request(url)).text();
          } catch (e) {
            if (e instanceof GithubError && e.kind === 'not-found') return null;
            throw e;
          }
        },
        5 * 60_000,
      );
    },
  };
}

export type GithubClient = ReturnType<typeof createGithubClient>;
