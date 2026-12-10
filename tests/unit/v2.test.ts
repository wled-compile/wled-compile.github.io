import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkBuild, resetApiBudget, startBuild, type BuildRecord } from '../../src/app/build';
import { backendFromUrl } from '../../src/app/store';
import { parseV2Answer, phaseOf, v2BuildRequest, v2FileUrl, v2RunsUrl } from '../../src/core/buildRequestV2';
import { validateBuildInfo } from '../../src/core/firmware/buildInfo';
import { sources } from './testData';

const wled = sources.find((s) => s.id === 'wled')!;
const IDENT = '20261204102030AbCdEfGhIj';

describe('backend v2: contract with wled-compile-backend (K6)', () => {
  it('build-info.json written by workflow/scripts/package.py passes the checks of the installer (CMP-07)', () => {
    const info = JSON.parse(readFileSync('tests/fixtures/v2/build-info-esp32.json', 'utf8')) as unknown;
    const v = validateBuildInfo(info);
    expect(v.ok ? [] : v.errors).toEqual([]);
  });

  it('order as JSON (keys the PHP checks), public and private address', () => {
    const order = {
      source: 'wled',
      ref: { type: 'release' as const, name: 'v16.0.1' },
      env: 'esp32dev',
      envText: '[env:custom_build]\nx',
      hacks: [0],
    };
    const pub = v2BuildRequest(order);
    expect(pub.url).toBe('https://wled-api.myhome-control.de/v2/build.php');
    expect(JSON.parse(pub.body)).toEqual(order);
    expect(v2BuildRequest(order, 'login=a&pwd=b').url).toBe('https://wled-api.myhome-control.de/cs-api/v2/build.php?login=a&pwd=b');
  });

  it('answers', () => {
    expect(parseV2Answer(JSON.stringify({ ok: true, date: '20261204', ident: IDENT, runName: `build ${IDENT}` }), false)).toEqual({
      ok: true,
      date: '20261204',
      ident: IDENT,
      runName: `build ${IDENT}`,
    });
    expect(parseV2Answer('{"ok":false,"error":"bad-ref"}', false)).toEqual({ ok: false, error: 'bad-ref' });
    expect(parseV2Answer('<html>', false)).toEqual({ ok: false, error: '<html>' });
    expect(parseV2Answer(JSON.stringify({ ok: true, date: '20261204', ident: IDENT, runName: 'x' }), true).ok).toBe(false);
  });

  it('file and run addresses', () => {
    expect(v2FileUrl('wled.bin', '20261204', IDENT, false)).toBe(
      `https://raw.githubusercontent.com/wled-compile1/myrepo1/refs/heads/main/20261204/${IDENT}/wled.bin`,
    );
    expect(v2FileUrl('log.txt', '20261204', 'X', true)).toBe(
      'https://wled-api.myhome-control.de/cs-api/v2/file.php?name=log.txt&resultdate=20261204&resultid=X',
    );
    expect(v2RunsUrl('20261204')).toContain('created=%3E%3D2026-12-04');
  });

  it('phase from the job steps (CMP-03)', () => {
    const s = (name: string, status: string) => ({ name, status });
    expect(phaseOf(undefined, [])).toBe('queue');
    expect(phaseOf('queued', [])).toBe('queue');
    expect(phaseOf('in_progress', [s('Set up job', 'in_progress')])).toBe('prepare');
    expect(phaseOf('in_progress', [s('Prepare', 'completed'), s('Fetch source', 'in_progress'), s('Compile', 'queued')])).toBe('source');
    expect(phaseOf('in_progress', [s('Fetch source', 'completed'), s('Compile', 'in_progress')])).toBe('compile');
    expect(phaseOf('in_progress', [s('Compile', 'completed'), s('Package', 'queued')])).toBe('store');
  });

  it('backend switch: v2 by default, ?backend=legacy reaches the legacy endpoints', () => {
    expect(backendFromUrl('')).toBe('v2');
    expect(backendFromUrl('?backend=legacy&lang=de')).toBe('legacy');
  });
});

describe('backend v2: build and progress', () => {
  beforeEach(() => resetApiBudget());
  const json = (b: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status: 200, headers });

  it('start, then phases from the GitHub API, then done from result.json', async () => {
    let stage: 'queued' | 'compile' | 'done' = 'queued';
    const calls: string[] = [];
    const f = async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (url.endsWith('/v2/build.php')) {
        expect(JSON.parse(String(init?.body))).toMatchObject({ source: 'wled', env: 'esp32dev' });
        return json({ ok: true, date: '20261204', ident: IDENT, runName: `build ${IDENT}` });
      }
      if (url.endsWith('/result.json')) return stage === 'done' ? json({ ok: true }) : new Response('404', { status: 404 });
      if (url.includes('/runs?'))
        return json(
          { workflow_runs: stage === 'queued' ? [] : [{ id: 7, display_title: `build ${IDENT}`, status: 'in_progress' }] },
          { 'x-ratelimit-remaining': '50' },
        );
      if (url.endsWith('/runs/7/jobs'))
        return json(
          {
            jobs: [
              {
                status: 'in_progress',
                steps: [
                  { name: 'Fetch source', status: 'completed' },
                  { name: 'Compile', status: 'in_progress' },
                ],
              },
            ],
          },
          { 'x-ratelimit-remaining': '49' },
        );
      return new Response('', { status: 404 });
    };
    const r = await startBuild(f, {
      source: wled,
      ref: { type: 'release', name: 'v16.0.1' },
      env: 'esp32dev',
      envText: '[env:custom_build]\nx',
      hacks: [],
      backend: 'v2',
      now: 0,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.record).toMatchObject({ backend: 'v2', runName: `build ${IDENT}`, phase: 'queue' });
    let rec: BuildRecord = await checkBuild(f, r.record, 1000);
    expect(rec.phase).toBe('queue');
    stage = 'compile';
    rec = await checkBuild(f, rec, 2000);
    expect(rec).toMatchObject({ runId: 7, phase: 'compile', state: 'running' });
    calls.length = 0;
    rec = await checkBuild(f, rec, 3000);
    expect(calls.some((u) => u.includes('/runs?'))).toBe(false); // run id is known: one request per check
    stage = 'done';
    rec = await checkBuild(f, rec, 4000);
    expect(rec).toMatchObject({ state: 'done', phase: 'done' });
  });

  it('failed build: main error line from log.txt', async () => {
    const f = async (url: string) =>
      url.endsWith('/result.json')
        ? json({ ok: false })
        : url.endsWith('/log.txt')
          ? new Response('a\nwled00/x.cpp:1:2: error: boom\n')
          : new Response('', { status: 404 });
    const rec = {
      date: '20261204',
      ident: IDENT,
      private: false,
      startedAt: 0,
      source: 'wled',
      ref: { type: 'branch', name: 'main' },
      env: 'e',
      key: 'k',
      state: 'running',
      backend: 'v2',
      runName: 'build x',
    } as BuildRecord;
    expect(await checkBuild(f, rec, 1)).toMatchObject({ state: 'failed', errorLine: 'wled00/x.cpp:1:2: error: boom' });
  });

  it('rate limit nearly used up: no more API requests, only the result file', async () => {
    const calls: string[] = [];
    const f = async (url: string) => {
      calls.push(url);
      if (url.includes('/runs?')) return json({ workflow_runs: [] }, { 'x-ratelimit-remaining': '3' });
      return new Response('', { status: 404 });
    };
    const rec = {
      date: '20261204',
      ident: IDENT,
      private: false,
      startedAt: 0,
      source: 'wled',
      ref: { type: 'branch', name: 'main' },
      env: 'e',
      key: 'k',
      state: 'running',
      backend: 'v2',
      runName: 'build x',
    } as BuildRecord;
    await checkBuild(f, rec, 1);
    calls.length = 0;
    await checkBuild(f, rec, 2);
    expect(calls).toEqual([v2FileUrl('result.json', '20261204', IDENT, false)]);
  });

  it('private: progress over status.php', async () => {
    const id = `01${'2'.repeat(14)}AbCdEfGhIj${'a'.repeat(64)}`;
    const f = async (url: string) =>
      url.includes('/status.php')
        ? json({ ok: true, found: true, status: 'in_progress', steps: [{ name: 'Package', status: 'in_progress' }] })
        : new Response('', { status: 404 });
    const rec = {
      date: '20261204',
      ident: id,
      private: true,
      startedAt: 0,
      source: 'wled',
      ref: { type: 'branch', name: 'main' },
      env: 'e',
      key: 'k',
      state: 'running',
      backend: 'v2',
      runName: 'build x',
    } as BuildRecord;
    expect((await checkBuild(f, rec, 1)).phase).toBe('store');
  });
});
