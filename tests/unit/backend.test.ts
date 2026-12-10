import { describe, expect, it } from 'vitest';
import { legacyBuildRequest, legacyRepoParam, legacyResultUrl, parseGateAnswer } from '../../src/core/buildRequest';
import { createBackendMock, GATE_REPO_PREFIXES } from './backendMock';
import { sources } from './testData';

describe('legacy backend interface (CMP-05, CMP-29)', () => {
  it('every source passes the repo check of the gate, for branches and releases', () => {
    for (const s of sources)
      for (const ref of [
        { type: 'branch', name: 'main' },
        { type: 'release', name: 'v1.0' },
      ] as const)
        expect(
          GATE_REPO_PREFIXES.some((p) => legacyRepoParam(s, ref).startsWith(p)),
          `${s.id} ${ref.type}`,
        ).toBe(true);
  });

  it('MoonModules: branch archive in lower case, release zipball with the API spelling', () => {
    const mm = sources.find((s) => s.id === 'moonmodules')!;
    expect(legacyRepoParam(mm, { type: 'branch', name: 'mdev' })).toBe('github.com/moonmodules/WLED-MM/archive/refs/heads/mdev.zip');
    expect(legacyRepoParam(mm, { type: 'release', name: 'v14.7.0' })).toBe('api.github.com/repos/MoonModules/WLED-MM/zipball/v14.7.0');
  });

  it('public round trip: request accepted, dispatch carries env text, repo and hacks; answer parsed', () => {
    const be = createBackendMock();
    const req = legacyBuildRequest({
      source: sources[0]!,
      ref: { type: 'branch', name: 'main' },
      envText: '[env:custom_build]\nextends = env:esp32dev',
      hacks: [0, 1],
    });
    const answer = be.gate(req.url, req.body);
    const p = parseGateAnswer(answer, false);
    expect(p).toEqual({ ok: true, date: '20261204', ident: '20261204102030AbCdEfGhIj' });
    expect(be.dispatches[0]!.inputs).toEqual({
      input_test_data: '[env:custom_build]\\nextends = env:esp32dev',
      wf_ident: '20261204102030AbCdEfGhIj',
      wf_date: '20261204',
      wf_repo: 'https://github.com/wled/WLED/archive/refs/heads/main.zip',
      wf_hacks: '0;1',
    });
    if (p.ok) {
      expect(legacyResultUrl('wled.bin', p.date, p.ident, false)).toBe(
        'https://raw.githubusercontent.com/wled-compile1/myrepo1/refs/heads/main/20261204/20261204102030AbCdEfGhIj/wled.bin',
      );
    }
  });

  it('private round trip: ticket query passed on, ident with hash, files via cs-api', () => {
    const be = createBackendMock();
    const req = legacyBuildRequest({
      source: sources[0]!,
      ref: { type: 'release', name: 'v16.0.1' },
      envText: 'x',
      hacks: [],
      ticketQuery: 'login=a&startdate=2026-01-01&enddate=2027-01-01&pwd=p',
    });
    expect(req.url).toMatch(
      /^https:\/\/wled-api\.myhome-control\.de\/cs-api\/gate_post2\.php\?login=a&startdate=2026-01-01&enddate=2027-01-01&pwd=p&repo=/,
    );
    const p = parseGateAnswer(be.gate(req.url, req.body), true);
    expect(p.ok).toBe(true);
    if (p.ok) {
      expect(p.ident).toHaveLength(90);
      expect(legacyResultUrl('log.txt', p.date, p.ident, true)).toBe(
        `https://wled-api.myhome-control.de/cs-api/log.txt?resultdate=20261204&resultid=${p.ident}`,
      );
    }
  });

  it('errors of the gate are recognised (wrong repo, empty body, ticket invalid)', () => {
    const be = createBackendMock();
    expect(parseGateAnswer(be.gate('https://wled-api.myhome-control.de/gate_post2.php?repo=github.com%2Fevil%2Fx', 'x'), false)).toEqual({
      ok: false,
      error: 'ERROR1',
    });
    expect(parseGateAnswer(be.gate('https://wled-api.myhome-control.de/gate_post2.php?repo=github.com%2Fwled%2FWLED', ''), false)).toEqual({
      ok: false,
      error: 'ERROR2',
    });
    const expired = createBackendMock({ ticketValid: 'EXPIRED' });
    expect(expired.validate()).toBe('EXPIRED');
    expect(
      parseGateAnswer(expired.gate('https://wled-api.myhome-control.de/cs-api/gate_post2.php?repo=github.com%2Fwled%2FWLED', 'x'), true),
    ).toEqual({ ok: false, error: 'ERROR' });
    expect(parseGateAnswer('', false)).toEqual({ ok: false, error: 'empty' });
  });
});
