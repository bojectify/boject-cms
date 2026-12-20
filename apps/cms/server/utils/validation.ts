import { createError } from 'h3';
import {
  CONTENT_TYPE_IDENTIFIER_RE,
  FIELD_IDENTIFIER_RE,
} from '../../utils/identifiers';
import { isReservedFieldIdentifier } from '../../utils/reservedFieldIdentifiers';
import { isUuid } from '../../utils/isUuid';

export { isUuid };

export function assertUuid(value: unknown, field: string): string {
  if (!isUuid(value)) {
    throw createError({
      statusCode: 400,
      statusMessage: `${field} must be a valid UUID`,
    });
  }
  return value;
}

export function assertNonNegativeInt(value: unknown, field: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 0
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: `${field} must be a non-negative integer`,
    });
  }
  return value;
}

/**
 * Convert a display name to PascalCase identifier.
 * "Blog Post" → "BlogPost", "my cool type" → "MyCoolType"
 */
export function toPascalCase(str: string): string {
  return str
    .trim()
    .split(/[\s_-]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
}

/**
 * Convert a display name to camelCase identifier.
 * "Publish Date" → "publishDate", "My Field" → "myField"
 */
export function toCamelCase(str: string): string {
  const pascal = toPascalCase(str);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

export function assertFieldIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !FIELD_IDENTIFIER_RE.test(value)) {
    throw createError({
      statusCode: 400,
      statusMessage: `${field} must be camelCase (start with lowercase, alphanumeric only)`,
    });
  }
  if (isReservedFieldIdentifier(value)) {
    throw createError({
      statusCode: 400,
      statusMessage: `${field} '${value}' is reserved (it collides with a built-in entry field) — choose another name.`,
    });
  }
  return value;
}

export function assertIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !CONTENT_TYPE_IDENTIFIER_RE.test(value)) {
    throw createError({
      statusCode: 400,
      statusMessage: `${field} must be PascalCase (start with uppercase, alphanumeric only)`,
    });
  }
  return value;
}

export function assertStringLength(
  value: unknown,
  field: string,
  max: number
): string {
  if (typeof value !== 'string') {
    throw createError({
      statusCode: 400,
      statusMessage: `${field} must be a string`,
    });
  }
  if (value.length > max) {
    throw createError({
      statusCode: 400,
      statusMessage: `${field} exceeds max length of ${max}`,
    });
  }
  return value;
}
