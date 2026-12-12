import { describe, expect, it } from 'vitest';
import {
  IDENTIFIER_ISSUE_CODES,
  isContentTypeIdentifier,
  isFieldIdentifier,
} from './identifiers';

describe('isContentTypeIdentifier', () => {
  it.each(['Article', 'BlogPost', 'A1'])('accepts %s', (v) => {
    expect(isContentTypeIdentifier(v)).toBe(true);
  });

  it.each([
    'article',
    'my-type',
    'my_type',
    '2ndType',
    'Café',
    '',
    42,
    undefined,
  ])('rejects %s', (v) => {
    expect(isContentTypeIdentifier(v)).toBe(false);
  });
});

describe('isFieldIdentifier', () => {
  it.each(['title', 'publishDate', 'a1'])('accepts %s', (v) => {
    expect(isFieldIdentifier(v)).toBe(true);
  });

  it.each(['Title', 'first-name', 'first name', '2ndTitle', '', null])(
    'rejects %s',
    (v) => {
      expect(isFieldIdentifier(v)).toBe(false);
    }
  );
});

describe('IDENTIFIER_ISSUE_CODES', () => {
  it('exposes the two issue codes', () => {
    expect(IDENTIFIER_ISSUE_CODES).toEqual({
      IDENTIFIER_CASE: 'IDENTIFIER_CASE',
      RESERVED_IDENTIFIER: 'RESERVED_IDENTIFIER',
    });
  });
});
