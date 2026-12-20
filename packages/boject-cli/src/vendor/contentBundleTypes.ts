// VENDORED from apps/cms/scripts/content-bundle/types.ts.
// The CLI is published standalone and cannot import from apps/cms/.
// Mirror body changes from the canonical: tests/unit/vendorParity.test.ts
// compares the two with imports and this leading comment ignored.
//
// This is a PARTIAL vendor by design — the canonical defines additional
// types (`OnConflict`, `EntryImportPlan`, `EntryImportSummary`,
// `EntryImportPlanResult`) used by the importer's planner that the CLI
// does not consume. Do not add them here unless the CLI starts needing
// them. The parity test (`tests/unit/vendorParity.test.ts`) covers this
// pair, listing the canonical-only import-plan types and the Prisma
// enum-type renames as named allowances.
//
// Types that MUST stay structurally in sync with the canonical:
//   BundleFieldOptions, BundleField, BundleContentType,
//   BundleEntryVersion, BundleEntry, Bundle, BundleMode,
//   ValidationError, ConflictErrorKind, ConflictError,
//   ValidationResult, ImportResult, and the BUNDLE_VERSION constant.

import type { FieldTypeName } from './fieldTypes.js';
import type { ContentStatusName } from './contentStatus.js';

// Coupling rule: bumping BUNDLE_VERSION is a breaking change to the bundle
// format and MUST coincide with a CLI semver-major release. The reverse
// does not hold — a CLI major may ship without a bundle version bump.
// See docs/superpowers/specs/2026-05-28-bundle-format-versioning-and-migrations-design.md
// (internal repo) for the full versioning policy.
//
// History: V2 was redefined in #205 to require `entryKey` on every entry.
// The version number was not bumped at that time (clean cutover — no real
// v1/v2 entry-bearing bundles existed outside this repo). The defensive
// v1 entry-shape fallback was removed in #32.
export const BUNDLE_VERSION = 2;

export type BundleFieldOptions = {
  choices?: string[];
  targetContentTypeIds?: string[] | null[];
  targetContentTypeIdentifiers?: string[];
  linkTargetContentTypeIds?: string[];
  linkTargetContentTypeIdentifiers?: string[];
  [key: string]: unknown;
};

/**
 * Field options that list content types, by id or by identifier. The link pair
 * is the entry-link allow-list of a RICHTEXT field.
 */
export const TARGET_OPTION_KEYS = [
  {
    ids: 'targetContentTypeIds',
    identifiers: 'targetContentTypeIdentifiers',
  },
  {
    ids: 'linkTargetContentTypeIds',
    identifiers: 'linkTargetContentTypeIdentifiers',
  },
] as const;

export interface BundleField {
  id: string | null;
  identifier: string;
  name: string;
  type: FieldTypeName;
  required: boolean;
  unique?: boolean;
  order: number;
  options: BundleFieldOptions | null;
}

export interface BundleContentType {
  id: string | null;
  identifier: string;
  name: string;
  description: string | null;
  fields: BundleField[];
}

export interface BundleEntryVersion {
  status: ContentStatusName;
  data: Record<string, unknown>;
  publishedAt: string | null;
}

export interface BundleEntry {
  id: string | null;
  contentTypeId: string | null;
  contentTypeIdentifier: string;
  entryTitle: string;
  entryKey: string;
  slug: string | null;
  versions: BundleEntryVersion[];
}

export interface Bundle {
  version: number;
  exportedAt: string;
  portable: boolean;
  contentTypes?: BundleContentType[];
  entries?: BundleEntry[];
}

export type BundleMode = 'schema' | 'entries' | 'all';

export interface ValidationError {
  path: string;
  message: string;
  /** Machine-readable issue code (#451); absent for errors without a dedicated rule code. */
  code?: string;
}

export type ConflictErrorKind =
  | 'contentType.identifier'
  | 'contentType.id'
  | 'field.id'
  | 'entry.id'
  | 'entry.slug'
  | 'entry.entryTitle';

export interface ConflictError {
  kind: ConflictErrorKind;
  identifier: string;
  existingId?: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
}

export interface ImportResult {
  contentTypesCreated: number;
  entriesCreated: number;
  entriesUpdated: number;
  entriesSkipped: number;
}
