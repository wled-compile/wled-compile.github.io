/**
 * Types of the compile data (data/*.json) and of a saved configuration. The JSON files are checked
 * against the zod schemas in src/core/schema.ts by the data tests; the app trusts the bundled data.
 */

export type Lang = 'de' | 'en';
export interface Text {
  de: string;
  en: string;
}

/** a default value of an option, valid when all conditions in `when` hold (from the `#ifndef` blocks) */
export interface DefaultValue {
  value: string;
  when: string[];
}

export interface EnumValue {
  value: string;
  name: string;
  comment?: string;
}

export type OptionType = 'flag' | 'int' | 'float' | 'string' | 'raw' | 'pin' | 'pins' | 'enum' | 'enumList' | 'flagChoice';

/** fields shared by core options and usermod defines */
export interface Setting {
  id: string;
  type: OptionType;
  label: Text;
  help?: Text;
  default?: DefaultValue[];
  min?: number;
  max?: number;
  unit?: string;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  /** enum: plain values (with valueLabels) or values from const.h */
  values?: (string | EnumValue)[];
  valueLabels?: { de: string[]; en: string[] };
  /** flagChoice: one of these -D switches */
  choices?: string[];
  /** only for these chip families */
  chips?: string[];
  requires?: string[];
  conflicts?: string[];
  /** private data: warn in public mode (CMP-17) */
  secret?: boolean;
  debug?: boolean;
}

export interface CoreOption extends Setting {
  area: string;
  group?: string;
  /** line: own line of the env (board = …); flagsRef: raw reference in build_flags; unflags: build_unflags */
  kind?: 'line' | 'flagsRef' | 'unflags';
  /** flagsRef: text appended to build_flags */
  flags?: string;
  /** unflags: text appended to build_unflags */
  unflags?: string;
  /**
   * libraries for lib_ignore while the option is set; e.g. WLED_DISABLE_ESPNOW in main empties the library
   * wled-espnow, which WLED's validate_modules.py would report as a module without code
   */
  libIgnore?: string[];
}

export interface Usermod {
  id: string;
  category: string;
  label: Text;
  help?: Text;
  chips?: string[];
  requires?: string[];
  requiresAny?: string[];
  conflicts?: string[];
  integrates?: string[];
  /** custom_usermods (16.x, main): library name; flag (0.14, 0.15, mdev): -D switches from usermods_list.cpp */
  method: 'custom_usermods' | 'flag';
  folder: string | null;
  library?: string;
  flags?: string[];
  /** raw build flags (e.g. ${esp32.AR_build_flags}), flag method only */
  buildFlags?: string[];
  /** libraries for lib_deps, flag method only */
  libDeps?: string[];
  defines: Setting[];
}

export interface Area {
  id: string;
  label: Text;
  groups?: { id: string; label: Text }[];
}

export interface Dataset {
  version: string;
  source: { repo: string; commit: string; date: string };
  areas: Area[];
  options: CoreOption[];
  usermods: Usermod[];
}

export type DatasetId = '0.14' | '0.15' | '16' | '16.1' | 'main' | 'mdev';

export interface RefRule {
  type: 'branch' | 'release';
  /** exact name or regular expression (anchored by the author) */
  name?: string;
  pattern?: string;
  dataset: DatasetId;
}

export interface Source {
  id: string;
  label: Text;
  /** owner as the legacy page wrote it in branch archive URLs (the gate checks these prefixes case-sensitively) */
  owner: string;
  /** canonical spelling of the GitHub API (release zipball URLs), if it differs from owner */
  apiOwner?: string;
  repo: string;
  /** source_id of the legacy configuration files */
  legacyIds: string[];
  recommended: { esp32: string; esp8266: string };
  /** first matching rule gives the dataset of a branch or release */
  refs: RefRule[];
  /** dataset for all other branches and releases (CMP-12: "options may differ") */
  fallback: DatasetId;
  /** legacy page: environments hidden in the selection (names containing these strings) */
  hiddenEnvs?: string[];
}

export interface Hack {
  id: number;
  label: Text;
  tooltip?: Text;
  changes: { file: string; search: string; replace: string }[];
}

/** a branch or release of the source */
export interface Ref {
  type: 'branch' | 'release';
  name: string;
}

export type Value = string | true;

export interface UsermodChoice {
  /** add the usermod to the build; false = only set its defines (usermod already in the base environment) */
  add: boolean;
  values: Record<string, Value>;
}

/** saved configuration, format version 2 (CMP-01) */
export interface Config {
  format: 'wled-compile-config';
  version: 2;
  source: string;
  ref: Ref;
  env: string;
  /** core options by id; flags are `true` */
  options: Record<string, Value>;
  usermods: Record<string, UsermodChoice>;
  /** usermods of the base environment to leave out (custom_usermods, CMP-34) */
  removeUsermods: string[];
  hacks: number[];
  /** appended unchecked (CMP-14) */
  expert: { buildFlags: string; libDeps: string };
}

export const emptyConfig = (source: string, ref: Ref, env: string): Config => ({
  format: 'wled-compile-config',
  version: 2,
  source,
  ref,
  env,
  options: {},
  usermods: {},
  removeUsermods: [],
  hacks: [],
  expert: { buildFlags: '', libDeps: '' },
});
