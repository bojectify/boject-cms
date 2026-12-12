// Shared identifier rules for content types and fields (#451). Pure module
// (zero Nuxt / Prisma / Node deps — runs in the Nitro server, tsx bundle
// scripts, and the CLI) — keep packages/boject-cli/src/vendor/identifiers.ts
// byte-identical.

/** Content-type identifiers are PascalCase: uppercase start, alphanumeric. */
export const CONTENT_TYPE_IDENTIFIER_RE = /^[A-Z][a-zA-Z0-9]*$/;

/** Field identifiers are camelCase: lowercase start, alphanumeric. */
export const FIELD_IDENTIFIER_RE = /^[a-z][a-zA-Z0-9]*$/;

export function isContentTypeIdentifier(value: unknown): value is string {
  return typeof value === 'string' && CONTENT_TYPE_IDENTIFIER_RE.test(value);
}

export function isFieldIdentifier(value: unknown): value is string {
  return typeof value === 'string' && FIELD_IDENTIFIER_RE.test(value);
}

/** Issue codes emitted when a bundle's identifiers break these rules. */
export const IDENTIFIER_ISSUE_CODES = {
  IDENTIFIER_CASE: 'IDENTIFIER_CASE',
  RESERVED_IDENTIFIER: 'RESERVED_IDENTIFIER',
} as const;

export type IdentifierIssueCode =
  (typeof IDENTIFIER_ISSUE_CODES)[keyof typeof IDENTIFIER_ISSUE_CODES];
