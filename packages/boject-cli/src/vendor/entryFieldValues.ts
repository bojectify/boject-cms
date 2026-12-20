// VENDORED from apps/cms/utils/entryFieldValues.ts.
// The rules for what an entry may hold in each field type (#498), shared by the
// entry API, bundle import and the CLI. Pure module: it runs under tsx at
// Docker boot and is copied into the CLI, so it may only import other pure
// modules. vendorParity.test.ts compares the two.

import { FIELD_TYPES } from './fieldTypes.js';
import { isObject } from './isObject.js';
import { isUuid } from './isUuid.js';
import { jsonFieldValueError } from './jsonFieldValue.js';

export interface EntryFieldDef {
  identifier: string;
  name: string;
  type: string;
  required: boolean;
  options?: unknown;
}

export interface EntryFieldProblem {
  /** Field identifier. */
  field: string;
  /** Starts with the field's name, e.g. "Rating must be a number". */
  message: string;
}

interface AllowList {
  ids: string[];
  identifiers: string[];
}

const ALLOWED_EXTERNAL_LINK_SCHEMES = ['http:', 'https:', 'mailto:', 'tel:'];

/**
 * Every way `data` breaks its fields' rules, in field order; empty when it is
 * valid. Values for identifiers that aren't in `fields` are ignored.
 *
 * With `portable`, references are `{ contentTypeIdentifier, entryKey }`
 * instead of ids, as in a portable bundle. Whether a referenced entry exists is
 * for the caller to check.
 */
export function entryFieldProblems(
  data: Record<string, unknown>,
  fields: readonly EntryFieldDef[],
  opts: { portable?: boolean } = {}
): EntryFieldProblem[] {
  const problems: EntryFieldProblem[] = [];
  for (const field of fields) {
    const value = data[field.identifier];
    const found = isEmpty(value)
      ? field.required
        ? [`${field.name} is required`]
        : []
      : valueProblems(value, field, opts.portable === true);
    for (const message of found) {
      problems.push({ field: field.identifier, message });
    }
  }
  return problems;
}

/**
 * Copy of `data` with each required field that is absent set to its default. A
 * field explicitly set to `null` or `''` is left alone, as on entry create.
 */
export function fillRequiredDefaults(
  data: Record<string, unknown>,
  fields: readonly EntryFieldDef[]
): Record<string, unknown> {
  const out = { ...data };
  for (const field of fields) {
    if (!field.required || out[field.identifier] !== undefined) continue;
    if (
      field.type !== FIELD_TYPES.BOOLEAN &&
      field.type !== FIELD_TYPES.NUMBER &&
      field.type !== FIELD_TYPES.SELECT
    ) {
      continue;
    }
    const value = isObject(field.options) ? field.options.default : undefined;
    if (value !== undefined) out[field.identifier] = value;
  }
  return out;
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function valueProblems(
  value: unknown,
  field: EntryFieldDef,
  portable: boolean
): string[] {
  const { name } = field;
  switch (field.type) {
    case FIELD_TYPES.ENTRY_TITLE:
    case FIELD_TYPES.SLUG:
    case FIELD_TYPES.TEXT:
    case FIELD_TYPES.TEXTAREA:
      return typeof value === 'string' ? [] : [`${name} must be a string`];

    case FIELD_TYPES.NUMBER:
      return typeof value === 'number' && Number.isFinite(value)
        ? []
        : [`${name} must be a number`];

    case FIELD_TYPES.BOOLEAN:
      return typeof value === 'boolean' ? [] : [`${name} must be a boolean`];

    case FIELD_TYPES.DATETIME:
      return typeof value === 'string' && !isNaN(Date.parse(value))
        ? []
        : [`${name} must be a valid ISO-8601 date string`];

    case FIELD_TYPES.SELECT: {
      if (typeof value !== 'string') return [`${name} must be a string`];
      const choices = stringList(field.options, 'choices');
      return choices.length === 0 || choices.includes(value)
        ? []
        : [`${name} must be one of: ${choices.join(', ')}`];
    }

    case FIELD_TYPES.JSON: {
      const error = jsonFieldValueError(value);
      return error ? [`${name} ${error}`] : [];
    }

    case FIELD_TYPES.IMAGE:
      return imageProblems(value, name);

    case FIELD_TYPES.RELATION:
      return relationProblems(value, field, portable);

    case FIELD_TYPES.MULTIRELATION:
      return multirelationProblems(value, field, portable);

    case FIELD_TYPES.RICHTEXT:
      return isObject(value)
        ? richtextProblems(value, field, portable)
        : [`${name} must be a JSON object`];

    default:
      return [];
  }
}

function imageProblems(value: unknown, name: string): string[] {
  if (!isObject(value)) return [`${name} must be an object`];
  const problems: string[] = [];
  for (const key of ['storageKey', 'mimeType']) {
    if (typeof value[key] !== 'string' || !value[key]) {
      problems.push(`${name} must have a ${key}`);
    }
  }
  for (const key of ['width', 'height', 'fileSize']) {
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key])) {
      problems.push(`${name} must have a numeric ${key}`);
    }
  }
  return problems;
}

function relationProblems(
  value: unknown,
  field: EntryFieldDef,
  portable: boolean
): string[] {
  const { name } = field;
  if (portable) {
    if (!isPortableRef(value)) {
      return [`${name} must have a contentTypeIdentifier and entryKey`];
    }
  } else {
    if (!isObject(value)) {
      return [`${name} must be an object with contentTypeId and entryId`];
    }
    if (!isUuid(value.contentTypeId) || !isUuid(value.entryId)) {
      return [`${name} must have valid contentTypeId and entryId UUIDs`];
    }
  }
  return relationTargetProblems(value, field, portable);
}

function multirelationProblems(
  value: unknown,
  field: EntryFieldDef,
  portable: boolean
): string[] {
  const { name } = field;
  if (!Array.isArray(value)) return [`${name} must be an array`];

  const problems: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (portable) {
      if (!isPortableRef(item)) {
        problems.push(
          `${name} items must have a contentTypeIdentifier and entryKey`
        );
        continue;
      }
    } else {
      if (!isObject(item)) {
        problems.push(
          `${name} items must be objects with contentTypeId and entryId`
        );
        continue;
      }
      if (!isUuid(item.contentTypeId) || !isUuid(item.entryId)) {
        problems.push(
          `${name} items must have valid contentTypeId and entryId UUIDs`
        );
        continue;
      }
    }
    problems.push(...relationTargetProblems(item, field, portable));

    // An entry id is unique on its own; an entryKey only within its type.
    const key = portable
      ? `${item.contentTypeIdentifier}:${item.entryKey}`
      : String(item.entryId);
    if (seen.has(key)) {
      problems.push(`${name} contains duplicate entry references`);
    }
    seen.add(key);
  }
  return problems;
}

/**
 * Relations allow any content type when the field doesn't list any. A raw ref
 * is compared by id and a portable one by identifier, as it has nothing else.
 */
function relationTargetProblems(
  ref: Record<string, unknown>,
  field: EntryFieldDef,
  portable: boolean
): string[] {
  const allowed = allowList(field.options, 'targetContentType');
  const list = portable ? allowed.identifiers : allowed.ids;
  if (list.length === 0 || isAllowed(ref, allowed, portable)) return [];
  return [
    `${field.name} references a content type that is not allowed for this field (${describeType(ref, portable)})`,
  ];
}

/**
 * Check every `cmsEmbed`, `cmsLink` and `externalLink` node in a ProseMirror
 * document. Unlike relations, an empty allow-list means embeds or entry links
 * aren't allowed at all. Links stored as marks on text are ignored.
 */
function richtextProblems(
  doc: Record<string, unknown>,
  field: EntryFieldDef,
  portable: boolean
): string[] {
  const problems: string[] = [];
  const embeds = allowList(field.options, 'targetContentType');
  const links = allowList(field.options, 'linkTargetContentType');

  function checkRef(
    attrs: Record<string, unknown>,
    allowed: AllowList,
    words: { invalid: string; plural: string; single: string }
  ): void {
    const isPortable = portable && isPortableRef(attrs);
    if (
      !isPortable &&
      (!isNonEmptyString(attrs.contentTypeId) ||
        !isNonEmptyString(attrs.entryId))
    ) {
      problems.push(
        `${field.name}: Invalid ${words.invalid} (missing contentTypeId or entryId).`
      );
      return;
    }
    const type = describeType(attrs, isPortable);
    if (listsNothing(allowed)) {
      problems.push(
        `${field.name}: ${words.plural} are not allowed in this field (${type}).`
      );
    } else if (!isAllowed(attrs, allowed, isPortable)) {
      problems.push(
        `${field.name}: ${words.single} references a content type that is not allowed for this field (${type}).`
      );
    }
  }

  function walk(node: unknown): void {
    if (!isObject(node)) return;
    const attrs = isObject(node.attrs) ? node.attrs : {};
    if (node.type === 'cmsEmbed') {
      checkRef(attrs, embeds, {
        invalid: 'inline embed',
        plural: 'Inline embeds',
        single: 'Inline embed',
      });
    } else if (node.type === 'cmsLink') {
      checkRef(attrs, links, {
        invalid: 'entry link',
        plural: 'Entry links',
        single: 'Entry link',
      });
    } else if (node.type === 'externalLink') {
      const error = externalLinkError(attrs.href);
      if (error) problems.push(`${field.name}: ${error}`);
    }
    if (Array.isArray(node.content)) node.content.forEach(walk);
  }
  walk(doc);
  return problems;
}

/**
 * An external link needs a URL with an allowed scheme, a target for `mailto:`
 * and `tel:`, and no embedded credentials.
 */
function externalLinkError(href: unknown): string | null {
  if (typeof href !== 'string' || href.trim() === '') {
    return 'External link is missing href.';
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return 'External link href is not a valid URL.';
  }
  if (!ALLOWED_EXTERNAL_LINK_SCHEMES.includes(url.protocol)) {
    return `External link scheme '${url.protocol}' is not allowed.`;
  }
  if (
    (url.protocol === 'mailto:' || url.protocol === 'tel:') &&
    url.pathname.trim() === ''
  ) {
    return `External link ${url.protocol.replace(':', '')} target is missing.`;
  }
  if (url.username !== '' || url.password !== '') {
    return 'External link must not embed credentials.';
  }
  return null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function isPortableRef(value: unknown): value is Record<string, unknown> {
  return (
    isObject(value) &&
    isNonEmptyString(value.contentTypeIdentifier) &&
    isNonEmptyString(value.entryKey)
  );
}

// A portable ref names its type; a raw one gives the id, and for rich text the
// server also stamped the identifier on save. Bundles exported before #631
// carry raw links, so those may match by identifier when no ids are listed.
function isAllowed(
  ref: Record<string, unknown>,
  allowed: AllowList,
  portable: boolean
): boolean {
  return !portable && allowed.ids.length > 0
    ? allowed.ids.includes(ref.contentTypeId as string)
    : allowed.identifiers.includes(ref.contentTypeIdentifier as string);
}

function describeType(ref: Record<string, unknown>, portable: boolean): string {
  return portable
    ? `contentType: ${ref.contentTypeIdentifier}`
    : `contentTypeId: ${ref.contentTypeId}`;
}

function allowList(
  options: unknown,
  prefix: 'targetContentType' | 'linkTargetContentType'
): AllowList {
  return {
    ids: stringList(options, `${prefix}Ids`),
    identifiers: stringList(options, `${prefix}Identifiers`),
  };
}

/** True when the field lists no content types. */
function listsNothing(allowed: AllowList): boolean {
  return allowed.ids.length === 0 && allowed.identifiers.length === 0;
}

function stringList(options: unknown, key: string): string[] {
  const list = isObject(options) ? options[key] : undefined;
  return Array.isArray(list)
    ? list.filter((item): item is string => typeof item === 'string')
    : [];
}
