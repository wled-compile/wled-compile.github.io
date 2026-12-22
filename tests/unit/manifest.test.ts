import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuildRecord } from '../../src/app/build';
import { manifestUrl, ResultGoneError } from '../../src/app/manifest';

const rec = (over: Partial<BuildRecord>): BuildRecord => ({
  date: '20261204',
  ident: 'abc',
  private: false,
  startedAt: 1,
  source: 'wled',
  ref: { type: 'branch', name: 'main' },
  env: 'esp32dev',
  key: 'k',
  state: 'done',
  ...over,
});

/** answers the one request and returns the manifest behind the blob: URL */
async function manifestOf(r: BuildRecord, erase: boolean, body: object) {
  let blob: Blob | undefined;
  vi.stubGlobal('fetch', () => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(body) }));
  URL.createObjectURL = (b) => ((blob = b as Blob), 'blob:x');
  expect(await manifestUrl(r, erase)).toBe('blob:x');
  const text = await new Promise<string>((done) => {
    const fr = new FileReader();
    fr.onload = () => done(fr.result as string);
    fr.readAsText(blob!);
  });
  return JSON.parse(text) as { name: string; builds: { parts: { path: string }[] }[] } & Record<string, unknown>;
}

afterEach(() => vi.unstubAllGlobals());

describe('manifest of a legacy build (CMP-38)', () => {
  const legacy = (path: string) => ({
    name: 'WLED',
    version: 'custom',
    new_install_skip_erase: true,
    builds: [{ chipFamily: 'ESP32', parts: [{ path, offset: 0 }] }],
  });

  it('the choice on the page wins over the fields of the file', async () => {
    for (const erase of [true, false]) {
      const m = await manifestOf(rec({}), erase, legacy('wled.bin'));
      expect(m.new_install_prompt_erase).toBe(!erase);
      expect(m).not.toHaveProperty('new_install_skip_erase');
      expect(m.name).not.toBe('WLED');
    }
  });

  it('private: part paths keep their query and stay in cs-api', async () => {
    const m = await manifestOf(rec({ private: true }), true, legacy('wled.bin?resultdate=20261204&resultid=abc'));
    expect(m.builds[0]!.parts[0]!.path).toBe('https://wled-api.myhome-control.de/cs-api/wled.bin?resultdate=20261204&resultid=abc');
  });
});

it('a missing result is reported as gone (CMP-37)', async () => {
  vi.stubGlobal('fetch', () => Promise.resolve({ status: 404, ok: false }));
  await expect(manifestUrl(rec({ backend: 'v2' }), true)).rejects.toBeInstanceOf(ResultGoneError);
});
