import type { PrismaClient } from '#prisma';
import type {
  Bundle,
  BundleContentType,
  BundleEntry,
  BundleField,
  BundleMode,
} from './types';
import { BUNDLE_VERSION } from './types';
import { exportTargets } from './fieldTargets';
import { encodeDataRefs, type EntryKeyMap } from './portable';

export interface ExportOptions {
  mode: BundleMode;
  portable: boolean;
  /** When true, keep only PUBLISHED versions and drop entries left with none. */
  publishedOnly?: boolean;
  /** Restrict exported entries to this ContentType identifier. */
  contentType?: string;
}

export async function exportBundle(
  prisma: PrismaClient,
  options: ExportOptions
): Promise<Bundle> {
  const { mode, portable, publishedOnly = false, contentType } = options;

  const wantsSchema = mode === 'schema' || mode === 'all';
  const wantsEntries = mode === 'entries' || mode === 'all';

  const contentTypes = await prisma.contentType.findMany({
    include: { fields: { orderBy: { order: 'asc' } } },
    orderBy: { name: 'asc' },
  });

  const typeIdToIdentifier = new Map(
    contentTypes.map((c) => [c.id, c.identifier])
  );

  const allEntries = await prisma.contentEntry.findMany({
    include: { versions: true },
    orderBy: [{ contentTypeId: 'asc' }, { entryTitle: 'asc' }],
  });

  const entryKeysByType = new Map<string, EntryKeyMap>();
  for (const entry of allEntries) {
    const identifier = typeIdToIdentifier.get(entry.contentTypeId);
    if (!identifier) continue;
    let map = entryKeysByType.get(identifier);
    if (!map) {
      map = new Map();
      entryKeysByType.set(identifier, map);
    }
    map.set(entry.id, entry.entryKey);
  }

  const bundle: Bundle = {
    version: BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    portable,
  };

  if (wantsSchema) {
    bundle.contentTypes = contentTypes.map((ct) => {
      const fields: BundleField[] = ct.fields.map((f) => {
        return {
          id: portable ? null : f.id,
          identifier: f.identifier,
          name: f.name,
          type: f.type,
          required: f.required,
          unique: f.unique,
          order: f.order,
          options: exportTargets(
            f.type,
            f.options as Record<string, unknown> | null,
            typeIdToIdentifier,
            portable
          ),
        };
      });

      return {
        id: portable ? null : ct.id,
        identifier: ct.identifier,
        name: ct.name,
        description: ct.description ?? null,
        fields,
      } satisfies BundleContentType;
    });
  }

  if (wantsEntries) {
    const fieldTypesByContentTypeId = new Map<string, Record<string, string>>();
    for (const ct of contentTypes) {
      const map: Record<string, string> = {};
      for (const f of ct.fields) map[f.identifier] = f.type;
      fieldTypesByContentTypeId.set(ct.id, map);
    }

    const selectedEntries = contentType
      ? allEntries.filter(
          (entry) => typeIdToIdentifier.get(entry.contentTypeId) === contentType
        )
      : allEntries;

    bundle.entries = selectedEntries
      .map((entry) => {
        const identifier =
          typeIdToIdentifier.get(entry.contentTypeId) ?? entry.contentTypeId;
        const fieldTypes =
          fieldTypesByContentTypeId.get(entry.contentTypeId) ?? {};

        const versionsSource = publishedOnly
          ? entry.versions.filter((v) => v.status === 'PUBLISHED')
          : entry.versions;

        return {
          id: portable ? null : entry.id,
          contentTypeId: portable ? null : entry.contentTypeId,
          contentTypeIdentifier: identifier,
          entryTitle: entry.entryTitle,
          entryKey: entry.entryKey,
          slug: entry.slug,
          versions: versionsSource.map((v) => ({
            status: v.status,
            data: portable
              ? encodeDataRefs(
                  v.data as Record<string, unknown>,
                  fieldTypes as Record<string, import('#prisma').FieldType>,
                  typeIdToIdentifier,
                  entryKeysByType
                )
              : (v.data as Record<string, unknown>),
            publishedAt: v.publishedAt ? v.publishedAt.toISOString() : null,
          })),
        } satisfies BundleEntry;
      })
      // In publishedOnly mode an entry with only a draft has zero versions —
      // drop it so the bundle never carries an entry with an empty history.
      .filter((e) => e.versions.length > 0);
  }

  return bundle;
}
