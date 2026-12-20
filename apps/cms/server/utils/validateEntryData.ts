import { createError } from 'h3';
import type { FieldType } from '#prisma';
import { entryFieldProblems } from '../../utils/entryFieldValues';
import { FIELD_TYPES } from '../../utils/fieldTypes';

interface FieldDef {
  identifier: string;
  name: string;
  type: FieldType;
  required: boolean;
  options: unknown;
}

interface EntryRef {
  contentTypeId: string;
  entryId: string;
}

/**
 * Validate entry data against field definitions.
 * Returns the validated/cleaned data object.
 * Throws 400 on the first problem. The value rules are shared with bundle
 * import (`entryFieldProblems`); this adds the check that referenced entries
 * exist.
 */
export async function validateEntryData(
  data: Record<string, unknown>,
  fields: FieldDef[]
): Promise<Record<string, unknown>> {
  const validated: Record<string, unknown> = {};

  // One field at a time, so a missing entry in an earlier field is reported
  // before a bad value in a later one.
  for (const field of fields) {
    const [problem] = entryFieldProblems(data, [field]);
    if (problem) {
      throw createError({ statusCode: 400, statusMessage: problem.message });
    }

    const value = data[field.identifier];
    if (value === undefined || value === null || value === '') {
      validated[field.identifier] = null;
      continue;
    }

    switch (field.type) {
      case FIELD_TYPES.RELATION:
        validated[field.identifier] = await existingRef(
          value as EntryRef,
          field.name
        );
        break;

      case FIELD_TYPES.MULTIRELATION: {
        const refs: EntryRef[] = [];
        for (const item of value as EntryRef[]) {
          refs.push(await existingRef(item, field.name));
        }
        validated[field.identifier] = refs;
        break;
      }

      case FIELD_TYPES.IMAGE:
        validated[field.identifier] = cleanImage(
          value as Record<string, unknown>
        );
        break;

      default:
        validated[field.identifier] = value;
    }
  }

  // Strip unknown keys (only return validated field values)
  return validated;
}

/** The reference without extra keys; throws 400 when its entry doesn't exist. */
async function existingRef(
  { contentTypeId, entryId }: EntryRef,
  fieldName: string
): Promise<EntryRef> {
  const entry = await prisma.contentEntry.findFirst({
    where: { id: entryId, contentTypeId },
    select: { id: true },
  });
  if (!entry) {
    throw createError({
      statusCode: 400,
      statusMessage: `${fieldName} references an entry that does not exist`,
    });
  }
  return { contentTypeId, entryId };
}

/** The image without extra keys, with a centred focal point by default. */
function cleanImage(img: Record<string, unknown>): Record<string, unknown> {
  const focalPoint = (value: unknown) =>
    typeof value === 'number' && value >= 0 && value <= 1 ? value : 0.5;
  return {
    storageKey: img.storageKey,
    mimeType: img.mimeType,
    width: img.width,
    height: img.height,
    fileSize: img.fileSize,
    originalName:
      typeof img.originalName === 'string' ? img.originalName : null,
    focalPointX: focalPoint(img.focalPointX),
    focalPointY: focalPoint(img.focalPointY),
  };
}

/**
 * Extract slug value from validated data using field definitions.
 * Returns null if no SLUG field defined or value is empty.
 */
export function extractSlug(
  data: Record<string, unknown>,
  fields: FieldDef[]
): string | null {
  const slugField = fields.find((f) => f.type === FIELD_TYPES.SLUG);
  if (!slugField) return null;
  const val = data[slugField.identifier];
  return typeof val === 'string' && val.trim() ? val.trim() : null;
}

/**
 * Extract entryTitle value from validated data using field definitions.
 * Returns 'Untitled' if ENTRY_TITLE field value is empty.
 */
export function extractEntryTitle(
  data: Record<string, unknown>,
  fields: FieldDef[]
): string {
  const titleField = fields.find((f) => f.type === FIELD_TYPES.ENTRY_TITLE);
  if (!titleField) return 'Untitled';
  const val = data[titleField.identifier];
  return typeof val === 'string' && val.trim() ? val.trim() : 'Untitled';
}
