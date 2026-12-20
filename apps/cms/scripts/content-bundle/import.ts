import type { PrismaClient, FieldType, ContentStatus } from '#prisma';
// Value import (Prisma.DbNull) — must use the relative generated-client path,
// NOT the `#prisma` alias: this module runs under tsx at docker boot (the
// import-starter entrypoint), where `#prisma` (a Nuxt/tsconfig alias) doesn't
// resolve. Type-only `#prisma` imports above are fine (erased by esbuild).
import { Prisma } from '../../generated/prisma/client';
import type {
  Bundle,
  BundleEntry,
  BundleField,
  BundleMode,
  ImportResult,
  OnConflict,
} from './types';
import { validateBundle, validateEntryValues } from './validate';
import { exportTargets, resolveTargets } from './fieldTargets';
import { decodeDataRefs } from './portable';
import { FIELD_TYPES } from '../../utils/fieldTypes';
import {
  fillRequiredDefaults,
  type EntryFieldDef,
} from '../../utils/entryFieldValues';
import { planEntryImport } from './planEntryImport';
import { collectEntryRefs } from './collectEntryRefs';
import {
  BundleImportValidationError,
  EntryImportReferenceError,
} from './importErrors';
// enqueueContentBulkSync is loaded lazily — the docker entrypoint runs
// import-starter.ts under tsx where apps/cms/server/ isn't on disk (Nuxt
// hasn't booted, so there's no cache/search state to sync anyway). In the
// Nuxt-context POST /api/content-bundle/import path the dynamic import
// resolves to the same module record as a static import would.
async function enqueueContentBulkSyncIfAvailable(
  tx: Prisma.TransactionClient,
  contentTypes: Array<{ id: string; identifier: string }>
): Promise<void> {
  if (contentTypes.length === 0) return;
  try {
    const mod = await import('../../server/utils/webhooks');
    for (const contentType of contentTypes) {
      await mod.enqueueContentBulkSync(tx, { contentType });
    }
  } catch (err) {
    // Docker boot runs import-starter under tsx where apps/cms/server/ isn't
    // on disk — degrade to no-op (same as invalidateSchemaIfAvailable in
    // applySchema.ts). The cache is cold at boot and the TTL is the backstop.
    if (
      typeof err === 'object' &&
      err !== null &&
      (err as { code?: string }).code === 'ERR_MODULE_NOT_FOUND'
    ) {
      return;
    }
    throw err;
  }
}

export interface ImportOptions {
  mode: BundleMode;
  author?: string;
  onConflict?: OnConflict;
  dryRun?: boolean;
}

// Mirrors apps/cms/server/utils/validateFieldUnique.ts::resolveUniqueFlag
// without depending on h3 (this module runs from `tsx` standalone too).
// ENTRY_TITLE and SLUG are always unique; everything else honours the
// bundle's flag (defaulting to false for legacy bundles that don't carry it).
function resolveBundleFieldUnique(f: BundleField): boolean {
  if (f.type === FIELD_TYPES.ENTRY_TITLE || f.type === FIELD_TYPES.SLUG)
    return true;
  return f.unique === true;
}

export async function importBundle(
  prisma: PrismaClient,
  bundle: Bundle,
  options: ImportOptions
): Promise<ImportResult> {
  // Values are checked below, against the target's fields.
  const validation = validateBundle(bundle, { entryValues: false });
  if (!validation.ok) {
    throw new BundleImportValidationError(validation.errors);
  }

  const { mode, author, onConflict = 'fail', dryRun = false } = options;
  const wantsSchema = mode === 'schema' || mode === 'all';
  const wantsEntries = mode === 'entries' || mode === 'all';

  // Dry-run mechanism: the transaction still opens and the planner +
  // executor populate counters as normal, but at the end we throw a
  // sentinel exception so Prisma rolls back. The summary was captured
  // into `captured` before the throw.
  class DryRunRollback extends Error {}
  let captured: ImportResult = {
    contentTypesCreated: 0,
    entriesCreated: 0,
    entriesUpdated: 0,
    entriesSkipped: 0,
  };

  try {
    await prisma.$transaction(async (tx) => {
      let contentTypesCreated = 0;
      let entriesCreated = 0;
      let entriesUpdated = 0;
      let entriesSkipped = 0;

      const identifierToTypeId = new Map<string, string>();
      const typeIdentifierToKeyToEntry = new Map<string, Map<string, string>>();
      const fieldTypesByTypeId = new Map<string, Record<string, FieldType>>();
      const affectedTypeIdentifiers = new Set<string>();

      const existingTypes = await findTypes(tx);
      for (const ct of existingTypes) {
        identifierToTypeId.set(ct.identifier, ct.id);
        const fieldTypes: Record<string, FieldType> = {};
        for (const f of ct.fields) fieldTypes[f.identifier] = f.type;
        fieldTypesByTypeId.set(ct.id, fieldTypes);
      }

      const existingEntries = await tx.contentEntry.findMany();
      for (const entry of existingEntries) {
        const ident = existingTypes.find(
          (t) => t.id === entry.contentTypeId
        )?.identifier;
        if (!ident) continue;
        let map = typeIdentifierToKeyToEntry.get(ident);
        if (!map) {
          map = new Map();
          typeIdentifierToKeyToEntry.set(ident, map);
        }
        map.set(entry.entryKey, entry.id);
      }

      // In portable mode a field's allowed types may be declared later in the
      // bundle. Pass 1 stores the ones it can resolve; pass 2 does the rest.
      const pendingFieldTargets: Array<{ id: string; field: BundleField }> = [];

      if (wantsSchema && bundle.contentTypes) {
        for (const ct of bundle.contentTypes) {
          if (identifierToTypeId.has(ct.identifier)) {
            throw new EntryImportReferenceError(
              `ContentType identifier "${ct.identifier}" already exists on target`
            );
          }
        }

        for (const ct of bundle.contentTypes) {
          const created = await tx.contentType.create({
            data: {
              id: bundle.portable ? undefined : (ct.id ?? undefined),
              identifier: ct.identifier,
              name: ct.name,
              description: ct.description ?? undefined,
              fields: {
                create: ct.fields.map((f) => {
                  const opts =
                    bundle.portable && f.options
                      ? resolveTargets(f.options, identifierToTypeId).options
                      : (f.options ?? null);
                  return {
                    id: bundle.portable ? undefined : (f.id ?? undefined),
                    identifier: f.identifier,
                    name: f.name,
                    type: f.type,
                    required: f.required,
                    unique: resolveBundleFieldUnique(f),
                    order: f.order,
                    // Prisma.DbNull writes SQL NULL into the nullable Json column.
                    // Matches the prior behaviour (undefined → field omitted → DB
                    // default NULL). The narrowing cast is honest about both
                    // runtime branches (object or DbNull sentinel) rather than
                    // lying that undefined is an InputJsonValue.
                    options: (opts ?? Prisma.DbNull) as
                      Prisma.InputJsonValue | typeof Prisma.DbNull,
                  };
                }),
              },
            },
            include: { fields: true },
          });
          contentTypesCreated++;
          identifierToTypeId.set(created.identifier, created.id);
          const fieldTypes: Record<string, FieldType> = {};
          for (const f of created.fields) fieldTypes[f.identifier] = f.type;
          fieldTypesByTypeId.set(created.id, fieldTypes);

          if (bundle.portable) {
            for (const field of ct.fields) {
              const id = created.fields.find(
                (cf) => cf.identifier === field.identifier
              )?.id;
              if (
                id &&
                field.options &&
                resolveTargets(field.options, identifierToTypeId).unknown
                  .length > 0
              ) {
                pendingFieldTargets.push({ id, field });
              }
            }
          }
        }

        // Pass 2: every content type in this bundle now exists.
        for (const { id, field } of pendingFieldTargets) {
          const { options, unknown } = resolveTargets(
            field.options!,
            identifierToTypeId
          );
          if (unknown.length > 0) {
            throw new EntryImportReferenceError(
              `${field.type} field "${field.identifier}" targets unknown content type "${unknown[0]}"`
            );
          }
          await tx.contentTypeField.update({
            where: { id },
            data: { options: options as Prisma.InputJsonValue },
          });
        }
      }

      if (wantsEntries && bundle.entries) {
        // Check every entry against the fields it will be stored under, before
        // writing any (#498).
        const fieldsByType = entryFieldsByType(
          wantsSchema ? await findTypes(tx) : existingTypes
        );
        const errors = validateEntryValues(
          bundle.entries,
          fieldsByType,
          bundle.portable
        );
        if (errors.length > 0) throw new BundleImportValidationError(errors);

        const entries = bundle.entries.map((e) => ({
          ...e,
          versions: e.versions.map((v) => ({
            ...v,
            data: fillRequiredDefaults(
              v.data,
              fieldsByType.get(e.contentTypeIdentifier) ?? []
            ),
          })),
        }));

        const { plans } = planEntryImport(
          typeIdentifierToKeyToEntry,
          { ...bundle, entries },
          identifierToTypeId,
          onConflict
        );

        const pendingEntries: Array<{
          entryId: string;
          versionIds: string[];
          bundleEntry: BundleEntry;
          /** Version data; portable refs are replaced by UUIDs in pass 2. */
          dataArrays: Record<string, unknown>[];
        }> = [];

        const buildVersionCreates = (
          bundleEntry: BundleEntry,
          versionSpecs: Array<{
            data: Record<string, unknown>;
            status: ContentStatus;
            publishedAt: string | null;
          }>,
          pass1Datas: Record<string, unknown>[]
        ) =>
          versionSpecs.map((v, i) => ({
            data: pass1Datas[i] as Prisma.InputJsonValue,
            entryTitle: bundleEntry.entryTitle,
            status: v.status,
            publishedAt: v.publishedAt ? new Date(v.publishedAt) : null,
            createdBy: author ?? null,
            updatedBy: author ?? null,
          }));

        for (const plan of plans) {
          const e = plan.bundleEntry;
          const typeId = identifierToTypeId.get(e.contentTypeIdentifier)!;
          const fieldTypes = fieldTypesByTypeId.get(typeId) ?? {};

          if (plan.action === 'skip') {
            // Seed the relation-resolution map with the existing id so
            // portable bundles can still resolve references to skipped entries.
            let map = typeIdentifierToKeyToEntry.get(e.contentTypeIdentifier);
            if (!map) {
              map = new Map();
              typeIdentifierToKeyToEntry.set(e.contentTypeIdentifier, map);
            }
            map.set(e.entryKey, plan.existingId);
            entriesSkipped++;
            continue;
          }

          const versionSpecs = e.versions.map((v) => ({
            data: v.data,
            status: v.status,
            publishedAt: v.publishedAt,
          }));
          const pass1Datas = versionSpecs.map((v) =>
            bundle.portable
              ? stripRelationFields(v.data, fieldTypes)
              : (v.data as Record<string, unknown>)
          );

          let entryId: string;
          let versionIds: string[];

          if (plan.action === 'create') {
            const created = await tx.contentEntry.create({
              data: {
                id: bundle.portable ? undefined : (e.id ?? undefined),
                contentTypeId: typeId,
                entryTitle: e.entryTitle,
                entryKey: e.entryKey,
                slug: e.slug,
                versions: {
                  create: buildVersionCreates(e, versionSpecs, pass1Datas),
                },
              },
              include: { versions: true },
            });
            entryId = created.id;
            versionIds = created.versions.map((v) => v.id);
            entriesCreated++;
            affectedTypeIdentifiers.add(e.contentTypeIdentifier);
          } else {
            // update
            await tx.contentEntryVersion.deleteMany({
              where: { entryId: plan.existingId },
            });
            const updated = await tx.contentEntry.update({
              where: { id: plan.existingId },
              data: {
                entryTitle: e.entryTitle,
                slug: e.slug,
                versions: {
                  create: buildVersionCreates(e, versionSpecs, pass1Datas),
                },
              },
              include: { versions: true },
            });
            entryId = updated.id;
            versionIds = updated.versions.map((v) => v.id);
            entriesUpdated++;
            affectedTypeIdentifiers.add(e.contentTypeIdentifier);
          }

          let map = typeIdentifierToKeyToEntry.get(e.contentTypeIdentifier);
          if (!map) {
            map = new Map();
            typeIdentifierToKeyToEntry.set(e.contentTypeIdentifier, map);
          }
          map.set(e.entryKey, entryId);

          pendingEntries.push({
            entryId,
            versionIds,
            bundleEntry: e,
            dataArrays: versionSpecs.map((v) => v.data),
          });
        }

        if (bundle.portable) {
          for (const {
            versionIds,
            bundleEntry,
            dataArrays,
          } of pendingEntries) {
            const typeId = identifierToTypeId.get(
              bundleEntry.contentTypeIdentifier
            )!;
            const fieldTypes = fieldTypesByTypeId.get(typeId) ?? {};
            for (let i = 0; i < versionIds.length; i++) {
              const resolvedData = decodeDataRefs(
                dataArrays[i]!,
                fieldTypes,
                identifierToTypeId,
                typeIdentifierToKeyToEntry
              );
              dataArrays[i] = resolvedData;
              await tx.contentEntryVersion.update({
                where: { id: versionIds[i] },
                data: {
                  data: resolvedData as Prisma.InputJsonValue,
                },
              });
            }
          }
        }
        // Any raw UUID ref is stored as it came, so check they all resolve
        // (created here or already on the target). Otherwise a dangling one
        // would be saved silently. Non-portable bundles hold only raw UUIDs;
        // portable ones exported before #631 hold them in entry links.
        await assertEntryRefsResolve(
          tx,
          pendingEntries,
          fieldTypesByTypeId,
          identifierToTypeId
        );
      }

      // #393: one coalesced CONTENT_BULK_SYNC per type that received entry
      // writes → search reindex + cache clear. Inside the tx, so a dryRun rolls
      // these rows back. identifierToTypeId resolves the UUID (same map the
      // entry pass used at typeId resolution).
      const affectedTypes: Array<{ id: string; identifier: string }> = [];
      for (const identifier of affectedTypeIdentifiers) {
        const id = identifierToTypeId.get(identifier);
        if (id) affectedTypes.push({ id, identifier });
      }
      await enqueueContentBulkSyncIfAvailable(tx, affectedTypes);

      captured = {
        contentTypesCreated,
        entriesCreated,
        entriesUpdated,
        entriesSkipped,
      };
      if (dryRun) throw new DryRunRollback();
    });
    // Prisma $transaction rethrows the user-callback error verbatim after
    // issuing ROLLBACK, so the sentinel arrives at this catch with its
    // identity intact and instanceof matches.
  } catch (err) {
    if (!(err instanceof DryRunRollback)) throw err;
  }

  return captured;
}

/** Every content type on the target, with its fields in order. */
function findTypes(tx: Prisma.TransactionClient) {
  return tx.contentType.findMany({
    include: { fields: { orderBy: { order: 'asc' } } },
  });
}

/**
 * Content type identifier → fields, for `validateEntryValues`. Allowed targets
 * are listed both by id and by identifier, to suit either kind of bundle.
 */
function entryFieldsByType(
  types: Awaited<ReturnType<typeof findTypes>>
): Map<string, EntryFieldDef[]> {
  const typeIdToIdentifier = new Map(types.map((t) => [t.id, t.identifier]));
  return new Map(
    types.map((t) => [
      t.identifier,
      t.fields.map((f) => ({
        ...f,
        options: exportTargets(
          f.type,
          f.options as Record<string, unknown> | null,
          typeIdToIdentifier,
          false
        ),
      })),
    ])
  );
}

/**
 * Validate that every cross-entry reference an import wrote resolves to an
 * entry that exists after this transaction commits — either an entry this
 * import created/updated or one already on the target. Portable refs were
 * already resolved by decodeDataRefs (which throws on a miss); raw UUIDs are
 * inserted verbatim, so without this a dangling reference persists silently
 * (JSONB has no foreign-key enforcement).
 *
 * Throws EntryImportReferenceError (→ HTTP 400 ENTRY_IMPORT_REFERENCE_INVALID)
 * on the first miss, rolling back the whole transaction. Only the referenced
 * ids are queried (not the entire table).
 */
async function assertEntryRefsResolve(
  tx: Prisma.TransactionClient,
  pendingEntries: Array<{
    bundleEntry: BundleEntry;
    dataArrays: Record<string, unknown>[];
  }>,
  fieldTypesByTypeId: Map<string, Record<string, FieldType>>,
  identifierToTypeId: Map<string, string>
): Promise<void> {
  const refs: Array<{
    source: string;
    field: string;
    contentTypeId: string;
    entryId: string;
  }> = [];

  for (const pending of pendingEntries) {
    const typeId = identifierToTypeId.get(
      pending.bundleEntry.contentTypeIdentifier
    );
    const fieldTypes = typeId ? (fieldTypesByTypeId.get(typeId) ?? {}) : {};
    const source = `${pending.bundleEntry.contentTypeIdentifier}:${pending.bundleEntry.entryKey}`;
    for (const data of pending.dataArrays) {
      for (const ref of collectEntryRefs(data, fieldTypes)) {
        refs.push({
          source,
          field: ref.fieldIdentifier,
          contentTypeId: ref.contentTypeId,
          entryId: ref.entryId,
        });
      }
    }
  }

  if (refs.length === 0) return;

  const referencedIds = [...new Set(refs.map((r) => r.entryId))];
  const existing = await tx.contentEntry.findMany({
    where: { id: { in: referencedIds } },
    select: { id: true },
  });
  const existingIds = new Set(existing.map((e) => e.id));

  for (const ref of refs) {
    if (!existingIds.has(ref.entryId)) {
      throw new EntryImportReferenceError(
        `Entry "${ref.source}" field "${ref.field}" references missing entry ${ref.contentTypeId}:${ref.entryId}`
      );
    }
  }
}

function stripRelationFields(
  data: Record<string, unknown>,
  fieldTypes: Record<string, FieldType>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    const type = fieldTypes[key];
    if (type === FIELD_TYPES.RELATION || type === FIELD_TYPES.MULTIRELATION) {
      out[key] = null;
    } else {
      out[key] = value;
    }
  }
  return out;
}
