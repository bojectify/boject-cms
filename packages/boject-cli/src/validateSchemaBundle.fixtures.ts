// Identifier-rule (#451) cases. Rows are kept identical to IDENTIFIER_CASES in
// apps/cms/scripts/content-bundle/validate.fixtures.ts (the CLI can't import
// from apps/cms) — change both together.

/** Bundle with one type carrying an ENTRY_TITLE `title` plus a TEXT field. */
export function bundleWithIdentifiers(typeId: string, fieldId: string) {
  return {
    version: 2,
    exportedAt: '2026-07-07T00:00:00.000Z',
    portable: true,
    contentTypes: [
      {
        id: null,
        identifier: typeId,
        name: 'Article',
        description: null,
        fields: [
          {
            id: null,
            identifier: 'title',
            name: 'Title',
            type: 'ENTRY_TITLE',
            required: true,
            order: 0,
            options: null,
          },
          {
            id: null,
            identifier: fieldId,
            name: 'Body',
            type: 'TEXT',
            required: false,
            order: 1,
            options: null,
          },
        ],
      },
    ],
  };
}

/** Messages the PascalCase / camelCase rules emit for `value` (#451). */
export const pascalMessage = (value: string) =>
  `identifier '${value}' must be PascalCase (start with uppercase, alphanumeric only)`;
export const camelMessage = (value: string) =>
  `identifier '${value}' must be camelCase (start with lowercase, alphanumeric only)`;

/** Full expected message for an IDENTIFIER_CASES row. */
export function identifierCaseMessage(
  typeId: string,
  fieldId: string,
  path: string,
  code: 'IDENTIFIER_CASE' | 'RESERVED_IDENTIFIER'
): string {
  if (code === 'RESERVED_IDENTIFIER') {
    return `Field identifier '${fieldId}' is reserved (it collides with a built-in entry field).`;
  }
  return path.endsWith('fields[1].identifier')
    ? camelMessage(fieldId)
    : pascalMessage(typeId);
}

/**
 * Identifier-rule cases: [typeId, fieldId, expected error path, expected code].
 * This table is a COPY: the other package's fixtures file carries an identical
 * one (the CLI can't import from apps/cms) — keep the two identical.
 */
export const IDENTIFIER_CASES: ReadonlyArray<
  readonly [string, string, string, 'IDENTIFIER_CASE' | 'RESERVED_IDENTIFIER']
> = [
  ['article', 'body', 'contentTypes[0].identifier', 'IDENTIFIER_CASE'],
  ['my-type', 'body', 'contentTypes[0].identifier', 'IDENTIFIER_CASE'],
  ['my_type', 'body', 'contentTypes[0].identifier', 'IDENTIFIER_CASE'],
  ['2ndType', 'body', 'contentTypes[0].identifier', 'IDENTIFIER_CASE'],
  ['Café', 'body', 'contentTypes[0].identifier', 'IDENTIFIER_CASE'],
  [
    'Article',
    'Title',
    'contentTypes[0].fields[1].identifier',
    'IDENTIFIER_CASE',
  ],
  [
    'Article',
    'first-name',
    'contentTypes[0].fields[1].identifier',
    'IDENTIFIER_CASE',
  ],
  [
    'Article',
    'first name',
    'contentTypes[0].fields[1].identifier',
    'IDENTIFIER_CASE',
  ],
  [
    'Article',
    '2ndTitle',
    'contentTypes[0].fields[1].identifier',
    'IDENTIFIER_CASE',
  ],
  [
    'Article',
    'status',
    'contentTypes[0].fields[1].identifier',
    'RESERVED_IDENTIFIER',
  ],
  [
    'Article',
    'entryKey',
    'contentTypes[0].fields[1].identifier',
    'RESERVED_IDENTIFIER',
  ],
];
