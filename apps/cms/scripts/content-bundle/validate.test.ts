import { describe, expect, it } from 'vitest';
import { validateBundle } from './validate';
import {
  bundleDuplicateEntryKey,
  bundleEntriesOnlyJsonInvalid,
  bundleJsonInvalid,
  bundleJsonValid,
  bundleEntryEmptyEntryKey,
  bundleEntryMissingEntryKey,
  bundleMissingEntryTitle,
  bundlePortableEmptyEntryTitle,
  bundleRelationMissingTargets,
  bundleSelectWithoutChoices,
  bundleEntriesOnlyLowercaseType,
  bundleSharedEntryKeyAcrossTypes,
  bundleWithIdentifiers,
  IDENTIFIER_CASES,
  identifierCaseMessage,
  ratedArticle,
  bundleV1FlatEntry,
  bundleV2VersionedEntry,
  bundleVersionNinetyNine,
  bundleVersionOne,
  bundleWithVersions,
  validBundle,
} from './validate.fixtures';
import { version } from './bundleFactories';
import { CONTENT_STATUSES } from '../../utils/contentStatus';

describe('validateBundle', () => {
  it('returns ok for a minimal valid bundle', () => {
    expect(validateBundle(validBundle)).toEqual({ ok: true, errors: [] });
  });

  it('rejects missing ENTRY_TITLE field', () => {
    const result = validateBundle(bundleMissingEntryTitle);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.message).toMatch(/ENTRY_TITLE/);
  });

  it('rejects SELECT field without choices', () => {
    const result = validateBundle(bundleSelectWithoutChoices);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.path).toMatch(/contentTypes\[0\]\.fields\[1\]/);
    expect(result.errors[0]?.message).toMatch(/choices/);
  });

  it('rejects RELATION field missing targetContentTypeIds and identifiers', () => {
    const result = validateBundle(bundleRelationMissingTargets);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.message).toMatch(/target/);
  });

  it('rejects portable bundle with missing entryTitle on entry', () => {
    const result = validateBundle(bundlePortableEmptyEntryTitle);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.path).toMatch(/entryTitle/);
  });
});

describe('entryKey validation (#205)', () => {
  it('rejects a bundle with an entry missing entryKey', () => {
    const result = validateBundle(bundleEntryMissingEntryKey);
    expect(result.ok).toBe(false);
    expect(
      result.errors.find((e) => e.path === 'entries[0].entryKey')
    ).toBeDefined();
  });

  it('rejects a bundle with an entry whose entryKey is an empty string', () => {
    const result = validateBundle(bundleEntryEmptyEntryKey);
    expect(result.ok).toBe(false);
    expect(
      result.errors.find((e) => e.path === 'entries[0].entryKey')
    ).toBeDefined();
  });

  it('rejects a bundle with duplicate entryKey within a contentTypeIdentifier', () => {
    const result = validateBundle(bundleDuplicateEntryKey);
    expect(result.ok).toBe(false);
    expect(
      result.errors.find((e) => e.message.includes('duplicate entryKey'))
    ).toBeDefined();
  });

  it('allows the same entryKey across different contentTypeIdentifiers', () => {
    const result = validateBundle(bundleSharedEntryKeyAcrossTypes);
    // ContentTypes are absent (this bundle is entries-only and references types
    // by identifier — the validator may surface that as a separate failure
    // unrelated to entryKey). What we care about: NO duplicate-entryKey error.
    expect(
      result.errors.find((e) => e.message.includes('duplicate entryKey'))
    ).toBeUndefined();
  });
});

describe('validateBundle — version tightening', () => {
  it('rejects bundles claiming version 1', () => {
    const result = validateBundle(bundleVersionOne);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatchObject({ path: 'version' });
    expect(result.errors[0]?.message).toMatch(/expected version 2, got 1/);
    expect(result.errors[0]?.message).toMatch(/boject bundle migrate/);
  });

  it('rejects bundles claiming a future version', () => {
    const result = validateBundle(bundleVersionNinetyNine);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.message).toMatch(/expected version 2, got 99/);
  });

  it('rejects v1-style entries with flat data and no versions array', () => {
    const result = validateBundle(bundleV1FlatEntry);
    expect(result.ok).toBe(false);
    expect(
      result.errors.some(
        (e) => e.path === 'entries[0]' && /versions/.test(e.message)
      )
    ).toBe(true);
  });

  it('accepts v2-style entries with a non-empty versions array', () => {
    const result = validateBundle(bundleV2VersionedEntry);
    expect(result).toEqual({ ok: true, errors: [] });
  });
});

describe('validateBundle two-slot invariant', () => {
  it('rejects two PUBLISHED versions on one entry', () => {
    const result = validateBundle(
      bundleWithVersions([
        { status: CONTENT_STATUSES.PUBLISHED },
        { status: CONTENT_STATUSES.PUBLISHED },
      ])
    );
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) => /at most one PUBLISHED/i.test(e.message))
    ).toBe(true);
  });

  it('rejects two draft-slot versions on one entry', () => {
    const result = validateBundle(
      bundleWithVersions([
        { status: CONTENT_STATUSES.DRAFT },
        { status: CONTENT_STATUSES.CHANGED },
      ])
    );
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) => /at most one draft/i.test(e.message))
    ).toBe(true);
  });

  it('accepts one PUBLISHED + one DRAFT', () => {
    const result = validateBundle(
      bundleWithVersions([
        { status: CONTENT_STATUSES.PUBLISHED },
        { status: CONTENT_STATUSES.DRAFT },
      ])
    );
    expect(result.ok).toBe(true);
  });

  it('accepts unlimited ARCHIVED versions', () => {
    const result = validateBundle(
      bundleWithVersions([
        { status: CONTENT_STATUSES.PUBLISHED },
        { status: CONTENT_STATUSES.ARCHIVED },
        { status: CONTENT_STATUSES.ARCHIVED },
        { status: CONTENT_STATUSES.ARCHIVED },
      ])
    );
    expect(result.ok).toBe(true);
  });
});

describe('validateBundle — JSON field values (#497)', () => {
  it('accepts a JSON object value', () => {
    expect(validateBundle(bundleJsonValid)).toStrictEqual({
      ok: true,
      errors: [],
    });
  });

  it('rejects a top-level string when the bundle declares the field as JSON', () => {
    const result = validateBundle(bundleJsonInvalid);
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual({
      path: 'Cryptogram "puzzle-one" (DRAFT)',
      message: 'Key must be a JSON object or array',
    });
  });

  it('cannot check an entries-only bundle (field types unknown offline)', () => {
    expect(validateBundle(bundleEntriesOnlyJsonInvalid).ok).toBe(true);
  });
});

describe('validateBundle — entry field values (#498)', () => {
  it('reports every bad value in every version', () => {
    const bundle = ratedArticle([
      version('PUBLISHED', { data: { rating: 5, live: true } }),
      version('DRAFT', { data: { title: 'Launch', rating: 'x', live: true } }),
    ]);
    expect(validateBundle(bundle)).toEqual({
      ok: false,
      errors: [
        {
          path: 'Article "spring-launch" (PUBLISHED)',
          message: 'Title is required',
        },
        {
          path: 'Article "spring-launch" (DRAFT)',
          message: 'Rating must be a number',
        },
      ],
    });
  });

  it('accepts an absent required field that has a default, but not null', () => {
    const withLive = (data: Record<string, unknown>) =>
      validateBundle(
        ratedArticle([version('DRAFT', { data: { title: 'Launch', ...data } })])
      ).errors;
    expect(withLive({})).toEqual([]);
    expect(withLive({ live: null })).toEqual([
      {
        path: 'Article "spring-launch" (DRAFT)',
        message: 'Live is required',
      },
    ]);
  });

  it("can't check an entry whose content type isn't in the bundle", () => {
    const bad = ratedArticle([version('DRAFT', { data: { rating: 'x' } })]);
    expect(
      validateBundle({
        ...bad,
        entries: [{ ...bad.entries![0]!, contentTypeIdentifier: 'Other' }],
      }).ok
    ).toBe(true);
    expect(validateBundle({ ...bad, contentTypes: undefined }).ok).toBe(true);
  });

  it('checks values only once the structure is sound', () => {
    const bad = ratedArticle([version('DRAFT', { data: { rating: 'x' } })]);
    expect(
      validateBundle({ ...bad, portable: 'yes' }).errors.map((e) => e.path)
    ).toEqual(['portable']);
  });

  it('says which version is wrong when several share a status', () => {
    const archived = (data: Record<string, unknown>) =>
      version('ARCHIVED', { data });
    expect(
      validateBundle(
        ratedArticle([
          archived({ title: 'One' }),
          archived({}),
          version('DRAFT', { data: {} }),
        ])
      ).errors.map((e) => e.path)
    ).toEqual([
      'Article "spring-launch" (ARCHIVED, 2 of 2)',
      'Article "spring-launch" (DRAFT)',
    ]);
  });

  it('copes with a very large number of problems', () => {
    const bad = version('ARCHIVED', { data: {} });
    expect(
      validateBundle(ratedArticle(Array(200_000).fill(bad))).errors
    ).toHaveLength(200_000);
  });

  it('skips values with entryValues: false', () => {
    const bad = ratedArticle([version('DRAFT', { data: { rating: 'x' } })]);
    expect(validateBundle(bad, { entryValues: false }).ok).toBe(true);
  });
});

describe('identifier rules (#451)', () => {
  it.each(IDENTIFIER_CASES)(
    'type %j / field %j -> %s %s',
    (typeId, fieldId, path, code) => {
      const result = validateBundle(bundleWithIdentifiers(typeId, fieldId));
      expect(result.ok).toBe(false);
      const matches = result.errors.filter((e) => e.path === path);
      expect(matches).toHaveLength(1);
      expect(matches[0]?.code).toBe(code);
      expect(matches[0]?.message).toBe(
        identifierCaseMessage(typeId, fieldId, path, code)
      );
    }
  );

  it('accepts conforming identifiers', () => {
    expect(validateBundle(bundleWithIdentifiers('Article', 'body'))).toEqual({
      ok: true,
      errors: [],
    });
  });

  it('leaves an empty type identifier with only the non-empty error', () => {
    const result = validateBundle(bundleWithIdentifiers('', 'body'));
    expect(result.errors).toEqual([
      {
        path: 'contentTypes[0].identifier',
        message: 'must be a non-empty string',
      },
    ]);
  });

  it('leaves an empty field identifier with only the non-empty error', () => {
    const result = validateBundle(bundleWithIdentifiers('Article', ''));
    expect(result.errors).toEqual([
      {
        path: 'contentTypes[0].fields[1].identifier',
        message: 'must be a non-empty string',
      },
    ]);
  });

  it('does not case-check entry contentTypeIdentifier in an entries-only bundle', () => {
    const result = validateBundle(bundleEntriesOnlyLowercaseType);
    expect(result.ok).toBe(true);
    expect(
      result.errors.find((e) => e.code === 'IDENTIFIER_CASE')
    ).toBeUndefined();
  });
});
