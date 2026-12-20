import type { FieldType } from '#prisma';
import { FIELD_TYPES } from '../../utils/fieldTypes';
import { TARGET_OPTION_KEYS } from './types';

// Some field options list content types: what a relation may point at, and what
// rich text may embed or link to. The database holds their ids; bundles and the
// schema planner use identifiers, which mean the same on every site.

type Options = Record<string, unknown>;

/** Database options → bundle options. */
export function exportTargets(
  type: FieldType,
  options: Options | null,
  typeIdToIdentifier: Map<string, string>,
  portable: boolean
): Options | null {
  if (!options) return null;
  const out = { ...options };
  for (const keys of TARGET_OPTION_KEYS) {
    const ids = options[keys.ids];
    if (!Array.isArray(ids)) continue;
    // Rich text can't use a deleted type, so leave it out. A relation keeps the
    // id, so that import reports the missing target.
    const listed =
      type === FIELD_TYPES.RICHTEXT
        ? ids.filter((id) => typeIdToIdentifier.has(id))
        : ids;
    out[keys.identifiers] = listed.map(
      (id) => typeIdToIdentifier.get(id) ?? id
    );
    if (!portable) continue;
    if (keys.ids === 'targetContentTypeIds') {
      out[keys.ids] = listed.map(() => null);
    } else {
      // No null placeholders here: a CMS from before #631 would store them, and
      // they would break its GraphQL schema.
      Reflect.deleteProperty(out, keys.ids);
    }
  }
  return out;
}

/** Database options → planner options, which hold identifiers only. */
export function targetsForPlanner(
  options: Options | null,
  typeIdToIdentifier: Map<string, string>
): Options | null {
  if (!options) return null;
  const out = { ...options };
  for (const keys of TARGET_OPTION_KEYS) {
    const ids = options[keys.ids];
    if (!Array.isArray(ids)) continue;
    out[keys.identifiers] = ids.flatMap(
      (id) => typeIdToIdentifier.get(id) ?? []
    );
    Reflect.deleteProperty(out, keys.ids);
  }
  return out;
}

/**
 * Bundle options → database options. `unknown` lists the targets that aren't on
 * this site. They may belong to a type that is created later in the same
 * import, so callers try again once every type exists.
 */
export function resolveTargets(
  options: Options,
  identifierToTypeId: Map<string, string>
): { options: Options; unknown: string[] } {
  const out = { ...options };
  const unknown: string[] = [];
  const typeIds = new Set(identifierToTypeId.values());
  for (const keys of TARGET_OPTION_KEYS) {
    const identifiers = options[keys.identifiers];
    const ids = options[keys.ids];
    if (Array.isArray(identifiers)) {
      unknown.push(...identifiers.filter((i) => !identifierToTypeId.has(i)));
      out[keys.ids] = identifiers.flatMap(
        (i) => identifierToTypeId.get(i) ?? []
      );
      Reflect.deleteProperty(out, keys.identifiers);
    } else if (Array.isArray(ids)) {
      unknown.push(...ids.filter((id) => !typeIds.has(id)).map(String));
    }
  }
  return { options: out, unknown };
}
