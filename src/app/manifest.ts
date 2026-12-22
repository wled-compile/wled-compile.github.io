import { v2FileUrl } from '../core/buildRequestV2';
import { resultUrl, type BuildRecord } from './build';

/** the result files are not there (any more): the build repos delete them after 30 days (retention.yaml) */
export class ResultGoneError extends Error {}

interface LegacyManifest {
  name: string;
  /** old spelling, would override new_install_prompt_erase */
  new_install_skip_erase?: boolean;
  builds: { parts: { path: string; offset: number }[] }[];
}

const blobUrl = (manifest: object) => URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/json' }));

/**
 * Manifest for ESP Web Tools as a blob: URL. v2: made from build-info.json, parts point to the result files;
 * legacy: the manifest file of the build with absolute part URLs. `erase` (CMP-38): ESP Web Tools erases
 * without asking when new_install_prompt_erase is false; true asks, and eraseQuestion.ts answers "no".
 */
export async function manifestUrl(r: BuildRecord, erase: boolean): Promise<string> {
  const legacy = r.backend !== 'v2';
  const file = resultUrl(r, legacy ? 'manifest_file.json' : 'build-info.json');
  const res = await fetch(file, { cache: 'no-store' });
  if (res.status === 404) throw new ResultGoneError(file);
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  if (legacy) {
    const old = (await res.json()) as LegacyManifest;
    return blobUrl({
      ...old,
      new_install_skip_erase: undefined, // left out by JSON.stringify
      // the bare name WLED reports itself would make ESP Web Tools update without erasing
      name: old.name === 'WLED' ? 'WLED (custom build)' : old.name,
      new_install_prompt_erase: !erase,
      builds: old.builds.map((b) => ({ ...b, parts: b.parts.map((p) => ({ ...p, path: new URL(p.path, file).href })) })),
    });
  }
  const { validateBuildInfo } = await import('../core/firmware/buildInfo');
  const v = validateBuildInfo(await res.json());
  if (!v.ok) throw new Error(v.errors.join('; '));
  const info = v.value;
  return blobUrl({
    name: `WLED (${info.chip}${info.product_name ? `, ${info.product_name}` : ''})`,
    version: info.version,
    new_install_prompt_erase: !erase,
    new_install_improv_wait_time: 10,
    builds: [
      {
        chipFamily: info.chip,
        parts: [...info.parts]
          .sort((a, b) => a.offset - b.offset)
          .map((p) => ({ path: v2FileUrl(p.file, r.date, r.ident, r.private), offset: p.offset })),
      },
    ],
  });
}
