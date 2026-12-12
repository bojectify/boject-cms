import { describe, expect, it } from 'vitest';
import { validateBundle } from './validateBundle.js';
import { CONTENT_STATUSES, type ContentStatusName } from './contentStatus.js';

function bundleWithVersions(versions: Array<{ status: ContentStatusName }>) {
  return {
    version: 2,
    exportedAt: '2026-05-30T00:00:00.000Z',
    portable: false,
    entries: [
      {
        id: null,
        contentTypeId: null,
        contentTypeIdentifier: 'Page',
        entryTitle: 'Hello',
        entryKey: 'hello',
        slug: null,
        versions: versions.map((v) => ({
          status: v.status,
          data: {},
          publishedAt: null,
        })),
      },
    ],
  };
}

describe('vendored validateBundle two-slot invariant', () => {
  it('rejects two PUBLISHED versions on one entry', () => {
    const result = validateBundle(
      bundleWithVersions([
        { status: CONTENT_STATUSES.PUBLISHED },
        { status: CONTENT_STATUSES.PUBLISHED },
      ])
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual({
      path: 'entries[0].versions',
      message: 'at most one PUBLISHED version per entry',
    });
  });

  it('rejects two draft-slot versions (DRAFT + CHANGED) on one entry', () => {
    const result = validateBundle(
      bundleWithVersions([
        { status: CONTENT_STATUSES.DRAFT },
        { status: CONTENT_STATUSES.CHANGED },
      ])
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual({
      path: 'entries[0].versions',
      message: 'at most one draft version (DRAFT or CHANGED) per entry',
    });
  });

  it('accepts one PUBLISHED + one DRAFT', () => {
    const result = validateBundle(
      bundleWithVersions([
        { status: CONTENT_STATUSES.PUBLISHED },
        { status: CONTENT_STATUSES.DRAFT },
      ])
    );
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('does not bound ARCHIVED versions', () => {
    const result = validateBundle(
      bundleWithVersions([
        { status: CONTENT_STATUSES.ARCHIVED },
        { status: CONTENT_STATUSES.ARCHIVED },
      ])
    );
    expect(result).toEqual({ ok: true, errors: [] });
  });
});
