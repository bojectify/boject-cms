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

/** Message the PascalCase / camelCase / reserved rules emit (#451). */
export const PASCAL_MESSAGE =
  'identifier must be PascalCase (start with uppercase, alphanumeric only)';
export const CAMEL_MESSAGE =
  'identifier must be camelCase (start with lowercase, alphanumeric only)';

/**
 * Identifier-rule cases: [typeId, fieldId, expected error path, expected code].
 * Shared with the CLI's vendored-validator test (Task 3).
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
