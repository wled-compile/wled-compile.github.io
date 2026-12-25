import { z } from 'zod';

/**
 * zod schemas of the compile data (data/*.json, checked in tests/unit/data.test.ts) and of saved
 * configuration files (format v2, CMP-01). The page loads this module only when a file is opened,
 * so zod stays out of the main bundle.
 */
const text = z.object({ de: z.string().min(1), en: z.string().min(1) }).strict();
const defaultValue = z.object({ value: z.string(), when: z.array(z.string()) }).strict();
const enumValue = z.object({ value: z.string(), name: z.string(), comment: z.string().optional() }).strict();
const optionType = z.enum(['flag', 'int', 'float', 'string', 'raw', 'pin', 'pins', 'enum', 'enumList', 'flagChoice']);

const settingShape = {
  id: z.string().regex(/^[A-Za-z_][\w.:]*$/),
  type: optionType,
  label: text,
  help: text.optional(),
  default: z.array(defaultValue).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  unit: z.string().optional(),
  pattern: z.string().optional(),
  minLength: z.number().int().optional(),
  maxLength: z.number().int().optional(),
  values: z.array(z.union([z.string(), enumValue])).optional(),
  valueLabels: z
    .object({ de: z.array(z.string()), en: z.array(z.string()) })
    .strict()
    .optional(),
  choices: z.array(z.string()).optional(),
  chips: z.array(z.string()).optional(),
  requires: z.array(z.string()).optional(),
  conflicts: z.array(z.string()).optional(),
  secret: z.boolean().optional(),
  debug: z.boolean().optional(),
};
export const settingSchema = z.object(settingShape).strict();

export const coreOptionSchema = z
  .object({
    ...settingShape,
    area: z.string(),
    group: z.string().optional(),
    kind: z.enum(['line', 'flagsRef', 'unflags']).optional(),
    flags: z.string().optional(),
    unflags: z.string().optional(),
    libIgnore: z.array(z.string()).optional(),
  })
  .strict();

export const usermodSchema = z
  .object({
    id: z.string(),
    category: z.string(),
    label: text,
    help: text.optional(),
    chips: z.array(z.string()).optional(),
    requires: z.array(z.string()).optional(),
    requiresAny: z.array(z.string()).optional(),
    conflicts: z.array(z.string()).optional(),
    integrates: z.array(z.string()).optional(),
    method: z.enum(['custom_usermods', 'flag']),
    folder: z.string().nullable(),
    library: z.string().optional(),
    flags: z.array(z.string()).optional(),
    buildFlags: z.array(z.string()).optional(),
    libDeps: z.array(z.string()).optional(),
    defines: z.array(settingSchema),
  })
  .strict();

const group = z.object({ id: z.string(), label: text }).strict();
export const datasetSchema = z
  .object({
    version: z.string(),
    source: z.object({ repo: z.string(), commit: z.string().regex(/^[0-9a-f]{40}$/), date: z.string() }).strict(),
    areas: z.array(z.object({ id: z.string(), label: text, groups: z.array(group).optional() }).strict()),
    options: z.array(coreOptionSchema),
    usermods: z.array(usermodSchema),
  })
  .strict();

const datasetId = z.enum(['0.14', '0.15', '16', '16.1', 'main', 'mdev']);
export const sourcesSchema = z
  .object({
    sources: z.array(
      z
        .object({
          id: z.string(),
          label: text,
          owner: z.string(),
          apiOwner: z.string().optional(),
          repo: z.string(),
          legacyIds: z.array(z.string()),
          recommended: z.object({ esp32: z.string(), esp8266: z.string() }).strict(),
          refs: z.array(
            z
              .object({
                type: z.enum(['branch', 'release']),
                name: z.string().optional(),
                pattern: z.string().optional(),
                dataset: datasetId,
              })
              .strict()
              .refine((r) => (r.name === undefined) !== (r.pattern === undefined), 'name or pattern'),
          ),
          fallback: datasetId,
          hiddenEnvs: z.array(z.string()).optional(),
        })
        .strict(),
    ),
  })
  .strict();

export const hacksSchema = z
  .object({
    hacks: z.array(
      z
        .object({
          id: z.number().int().nonnegative(),
          label: text,
          tooltip: text.optional(),
          changes: z.array(z.object({ file: z.string(), search: z.string().min(1), replace: z.string() }).strict()).min(1),
        })
        .strict(),
    ),
  })
  .strict();

const value = z.union([z.string(), z.literal(true)]);
/** saved configuration, format v2 */
export const configSchema = z
  .object({
    format: z.literal('wled-compile-config'),
    version: z.literal(2),
    source: z.string(),
    ref: z.object({ type: z.enum(['branch', 'release']), name: z.string().min(1) }).strict(),
    env: z.string().min(1),
    options: z.record(z.string(), value),
    usermods: z.record(z.string(), z.object({ add: z.boolean(), values: z.record(z.string(), value) }).strict()),
    removeUsermods: z.array(z.string()),
    hacks: z.array(z.number().int().nonnegative()),
    expert: z.object({ buildFlags: z.string(), libDeps: z.string() }).strict(),
  })
  .strict();
