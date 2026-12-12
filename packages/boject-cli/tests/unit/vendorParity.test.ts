import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  compareVendored,
  type ParityAllowances,
} from './support/vendorParity.js';

// The CLI's hand-synced vendored files can't be byte-identical to their CMS
// originals (their imports point elsewhere), so vendorDrift.test.ts can't pin
// them. This test compares the bodies instead: imports, the leading comment
// block and blank-line runs are ignored; everything else must match. Every
// intentional difference is a named allowance below, and an allowance that no
// longer matches its file fails the test.

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..', '..', '..');

const CANONICAL_DIR = 'apps/cms/scripts/content-bundle';
const VENDOR_DIR = 'packages/boject-cli/src/vendor';

// The CMS imports this from apps/cms/utils/isObject; the vendored validator
// defines it locally so the CLI copy stays self-contained.
const VENDORED_IS_OBJECT = [
  'function isObject(value: unknown): value is Record<string, unknown> {',
  "  return typeof value === 'object' && value !== null && !Array.isArray(value);",
  '}',
].join('\n');

// The import planner's types: used only by the CMS importer, never by the CLI.
const CANONICAL_IMPORT_PLAN_TYPES = [
  "export const ON_CONFLICT_VALUES = ['fail', 'skip', 'replace'] as const;",
  'export type OnConflict = (typeof ON_CONFLICT_VALUES)[number];',
  '',
  'export type EntryImportPlan =',
  "  | { action: 'create'; bundleEntry: BundleEntry }",
  "  | { action: 'update'; bundleEntry: BundleEntry; existingId: string }",
  "  | { action: 'skip'; bundleEntry: BundleEntry; existingId: string };",
  '',
  'export interface EntryImportSummary {',
  '  created: number;',
  '  updated: number;',
  '  skipped: number;',
  '}',
  '',
  'export interface EntryImportPlanResult {',
  '  plans: EntryImportPlan[];',
  '  summary: EntryImportSummary;',
  '}',
].join('\n');

// The CMS uses Prisma's generated enum types; the CLI can't depend on the
// Prisma client, so it uses the pure name unions from the vendored registries.
const PRISMA_FIELD_TYPE = ['FieldType', 'FieldTypeName'] as const;
const PRISMA_CONTENT_STATUS = ['ContentStatus', 'ContentStatusName'] as const;

const PAIRS: Array<{
  canonical: string;
  vendored: string;
  allowances?: ParityAllowances;
}> = [
  {
    canonical: `${CANONICAL_DIR}/validate.ts`,
    vendored: `${VENDOR_DIR}/validateBundle.ts`,
    allowances: { vendoredOnly: [VENDORED_IS_OBJECT] },
  },
  {
    canonical: `${CANONICAL_DIR}/planSchema.ts`,
    vendored: `${VENDOR_DIR}/planSchema.ts`,
  },
  {
    canonical: `${CANONICAL_DIR}/schemaPlan.types.ts`,
    vendored: `${VENDOR_DIR}/schemaPlan.types.ts`,
    allowances: { replace: [PRISMA_FIELD_TYPE] },
  },
  {
    canonical: `${CANONICAL_DIR}/types.ts`,
    vendored: `${VENDOR_DIR}/contentBundleTypes.ts`,
    allowances: {
      replace: [PRISMA_FIELD_TYPE, PRISMA_CONTENT_STATUS],
      canonicalOnly: [CANONICAL_IMPORT_PLAN_TYPES],
    },
  },
  {
    canonical: `${CANONICAL_DIR}/migrate.ts`,
    vendored: `${VENDOR_DIR}/migrate.ts`,
  },
];

describe('hand-synced vendored files match canonicals (imports ignored)', () => {
  for (const pair of PAIRS) {
    it(`${pair.vendored} matches ${pair.canonical}`, async () => {
      const [canonical, vendored] = await Promise.all([
        readFile(resolve(REPO_ROOT, pair.canonical), 'utf8'),
        readFile(resolve(REPO_ROOT, pair.vendored), 'utf8'),
      ]);
      const result = compareVendored({
        canonicalPath: pair.canonical,
        canonical,
        vendoredPath: pair.vendored,
        vendored,
        allowances: pair.allowances,
      });
      // An empty string means a match; otherwise the reason prints as text.
      expect(result.ok ? '' : result.reason).toBe('');
    });
  }
});
