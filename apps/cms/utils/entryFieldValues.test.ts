import { describe, it, expect } from 'vitest';
import {
  entryFieldProblems,
  fillRequiredDefaults,
  type EntryFieldDef,
} from './entryFieldValues';

const PAGE = '11111111-1111-4111-8111-111111111111';
const TAG = '22222222-2222-4222-8222-222222222222';
const E1 = '33333333-3333-4333-8333-333333333333';
const E2 = '44444444-4444-4444-8444-444444444444';

function field(
  identifier: string,
  type: string,
  extra: Partial<EntryFieldDef> = {}
): EntryFieldDef {
  return {
    identifier,
    name: identifier[0]!.toUpperCase() + identifier.slice(1),
    type,
    required: false,
    ...extra,
  };
}

/** Messages for a single field `f` holding `value`. */
function messages(
  type: string,
  options: unknown,
  value: unknown,
  opts?: { portable?: boolean }
): string[] {
  return entryFieldProblems(
    { f: value },
    [field('f', type, { options })],
    opts
  ).map((p) => p.message);
}

const doc = (...content: unknown[]) => ({ type: 'doc', content });
const toPage = { targetContentTypeIds: [PAGE] };

describe('entryFieldProblems', () => {
  it.each<[string, unknown, unknown, string[]]>([
    ['TEXT', undefined, 5, ['F must be a string']],
    ['TEXTAREA', undefined, 5, ['F must be a string']],
    ['SLUG', undefined, 5, ['F must be a string']],
    ['ENTRY_TITLE', undefined, 5, ['F must be a string']],
    ['NUMBER', undefined, '5', ['F must be a number']],
    ['NUMBER', undefined, NaN, ['F must be a number']],
    ['BOOLEAN', undefined, 'true', ['F must be a boolean']],
    ['DATETIME', undefined, 'soon', ['F must be a valid ISO-8601 date string']],
    ['SELECT', { choices: ['a', 'b'] }, 'c', ['F must be one of: a, b']],
    ['SELECT', { choices: ['a', 'b'] }, 5, ['F must be a string']],
    ['SELECT', { choices: [] }, 'c', []],
    ['JSON', undefined, 'x', ['F must be a JSON object or array']],
    ['IMAGE', undefined, 'x', ['F must be an object']],
    [
      'IMAGE',
      undefined,
      {},
      [
        'F must have a storageKey',
        'F must have a mimeType',
        'F must have a numeric width',
        'F must have a numeric height',
        'F must have a numeric fileSize',
      ],
    ],
    ['RICHTEXT', undefined, [], ['F must be a JSON object']],
    ['RICHTEXT', undefined, doc(null, 'x'), []],
    [
      'RELATION',
      toPage,
      'x',
      ['F must be an object with contentTypeId and entryId'],
    ],
    [
      'RELATION',
      toPage,
      { contentTypeId: 'x', entryId: E1 },
      ['F must have valid contentTypeId and entryId UUIDs'],
    ],
    [
      'RELATION',
      toPage,
      { contentTypeId: TAG, entryId: E1 },
      [
        `F references a content type that is not allowed for this field (contentTypeId: ${TAG})`,
      ],
    ],
    [
      'RELATION',
      { targetContentTypeIds: [] },
      { contentTypeId: TAG, entryId: E1 },
      [],
    ],
    ['MULTIRELATION', toPage, 'x', ['F must be an array']],
    [
      'MULTIRELATION',
      toPage,
      [null, 'x'],
      [
        'F items must be objects with contentTypeId and entryId',
        'F items must be objects with contentTypeId and entryId',
      ],
    ],
    [
      'MULTIRELATION',
      toPage,
      [
        { contentTypeId: PAGE, entryId: E1 },
        { contentTypeId: PAGE, entryId: E1 },
      ],
      ['F contains duplicate entry references'],
    ],
    [
      'MULTIRELATION',
      toPage,
      [
        { contentTypeId: PAGE, entryId: E1 },
        { contentTypeId: PAGE, entryId: E2 },
      ],
      [],
    ],
  ])('%s %j with %j', (type, options, value, expected) => {
    expect(messages(type, options, value)).toEqual(expected);
  });

  it.each([
    'TEXT',
    'NUMBER',
    'BOOLEAN',
    'DATETIME',
    'SELECT',
    'JSON',
    'IMAGE',
    'RICHTEXT',
    'RELATION',
    'MULTIRELATION',
  ])('ignores an empty optional %s', (type) => {
    for (const value of [null, '', undefined]) {
      expect(messages(type, undefined, value)).toEqual([]);
    }
  });

  it('ignores options that are not the expected shape', () => {
    expect(messages('SELECT', { choices: 'a' }, 'c')).toEqual([]);
    expect(messages('SELECT', { choices: ['a', 5] }, 'c')).toEqual([
      'F must be one of: a',
    ]);
  });

  it('allows any type for a raw relation when only identifiers are listed', () => {
    // The API has always compared ids, and a hand-written bundle can store
    // options without any.
    const ref = { contentTypeId: PAGE, entryId: E1 };
    const options = { targetContentTypeIdentifiers: ['Page'] };
    expect(messages('RELATION', options, ref)).toEqual([]);
    expect(messages('MULTIRELATION', options, [ref])).toEqual([]);
  });

  it('reports every problem, in field order', () => {
    expect(
      entryFieldProblems({ rating: 'x' }, [
        field('title', 'TEXT', { required: true }),
        field('rating', 'NUMBER'),
      ])
    ).toEqual([
      { field: 'title', message: 'Title is required' },
      { field: 'rating', message: 'Rating must be a number' },
    ]);
  });

  it('reports every bad embed, link and URL in one rich text value', () => {
    expect(
      messages(
        'RICHTEXT',
        toPage,
        doc({
          type: 'paragraph',
          content: [
            { type: 'cmsEmbed', attrs: { contentTypeId: TAG, entryId: E1 } },
            { type: 'cmsLink', attrs: { contentTypeId: TAG, entryId: E1 } },
            { type: 'externalLink', attrs: { href: 'javascript:alert(1)' } },
          ],
        })
      )
    ).toEqual([
      `F: Inline embed references a content type that is not allowed for this field (contentTypeId: ${TAG}).`,
      `F: Entry links are not allowed in this field (contentTypeId: ${TAG}).`,
      `F: External link scheme 'javascript:' is not allowed.`,
    ]);
  });

  it('does not treat a stray entryKey as portable outside portable mode', () => {
    expect(
      messages(
        'RICHTEXT',
        toPage,
        doc({
          type: 'cmsEmbed',
          attrs: { contentTypeId: PAGE, entryId: E1, entryKey: 'home' },
        })
      )
    ).toEqual([]);
  });
});

describe('portable references', () => {
  const pageOnly = { targetContentTypeIdentifiers: ['Page'] };
  const home = { contentTypeIdentifier: 'Page', entryKey: 'home' };
  const tag = { contentTypeIdentifier: 'Tag', entryKey: 'home' };
  const check = (type: string, options: unknown, value: unknown) =>
    messages(type, options, value, { portable: true });

  it('accepts an allowed type', () => {
    expect(check('RELATION', pageOnly, home)).toEqual([]);
    expect(check('MULTIRELATION', pageOnly, [home])).toEqual([]);
  });

  it('rejects another type', () => {
    const message =
      'F references a content type that is not allowed for this field (contentType: Tag)';
    expect(check('RELATION', pageOnly, tag)).toEqual([message]);
    expect(check('MULTIRELATION', pageOnly, [tag])).toEqual([message]);
  });

  it('rejects a raw-id RELATION', () => {
    const raw = { contentTypeId: PAGE, entryId: E1 };
    expect(check('RELATION', pageOnly, raw)).toEqual([
      'F must have a contentTypeIdentifier and entryKey',
    ]);
    expect(check('MULTIRELATION', pageOnly, [raw, null])).toEqual([
      'F items must have a contentTypeIdentifier and entryKey',
      'F items must have a contentTypeIdentifier and entryKey',
    ]);
  });

  it('rejects duplicates by type and key', () => {
    expect(check('MULTIRELATION', pageOnly, [home, home])).toEqual([
      'F contains duplicate entry references',
    ]);
    expect(check('MULTIRELATION', {}, [home, tag])).toEqual([]);
  });

  it('applies the same allow-list rule to cmsEmbed and cmsLink', () => {
    const options = {
      targetContentTypeIdentifiers: ['Page'],
      linkTargetContentTypeIdentifiers: ['Tag'],
    };
    const embed = (attrs: unknown) => ({ type: 'cmsEmbed', attrs });
    const link = (attrs: unknown) => ({ type: 'cmsLink', attrs });
    expect(check('RICHTEXT', options, doc(embed(home), link(tag)))).toEqual([]);
    expect(check('RICHTEXT', options, doc(embed(tag), link(home)))).toEqual([
      'F: Inline embed references a content type that is not allowed for this field (contentType: Tag).',
      'F: Entry link references a content type that is not allowed for this field (contentType: Page).',
    ]);
    expect(check('RICHTEXT', {}, doc(embed(home)))).toEqual([
      'F: Inline embeds are not allowed in this field (contentType: Page).',
    ]);
  });

  it('rejects an old-style embed', () => {
    expect(
      check(
        'RICHTEXT',
        pageOnly,
        doc({ type: 'cmsEmbed', attrs: { embedType: 'page', embedId: E1 } })
      )
    ).toEqual(['F: Invalid inline embed (missing contentTypeId or entryId).']);
  });

  it('accepts a raw-id cmsLink allowed by id', () => {
    expect(
      check(
        'RICHTEXT',
        { linkTargetContentTypeIds: [PAGE] },
        doc({ type: 'cmsLink', attrs: { contentTypeId: PAGE, entryId: E1 } })
      )
    ).toEqual([]);
  });

  it('accepts a raw-id cmsLink allowed by its stamped contentTypeIdentifier', () => {
    const link = (contentTypeIdentifier: string) =>
      doc({
        type: 'cmsLink',
        attrs: { contentTypeId: PAGE, entryId: E1, contentTypeIdentifier },
      });
    const options = { linkTargetContentTypeIdentifiers: ['Page'] };
    expect(check('RICHTEXT', options, link('Page'))).toEqual([]);
    expect(check('RICHTEXT', options, link('Tag'))).toHaveLength(1);
  });
});

describe('fillRequiredDefaults', () => {
  const live = field('live', 'BOOLEAN', {
    required: true,
    options: { default: false },
  });

  it('fills an absent required BOOLEAN with false', () => {
    expect(fillRequiredDefaults({}, [live])).toEqual({ live: false });
  });

  it('fills NUMBER and SELECT defaults', () => {
    expect(
      fillRequiredDefaults({}, [
        field('n', 'NUMBER', { required: true, options: { default: 0 } }),
        field('s', 'SELECT', {
          required: true,
          options: { choices: ['a'], default: 'a' },
        }),
      ])
    ).toEqual({ n: 0, s: 'a' });
  });

  it('leaves null, optional fields and fields without a default alone', () => {
    expect(fillRequiredDefaults({ live: null }, [live])).toEqual({
      live: null,
    });
    expect(
      fillRequiredDefaults({}, [
        { ...live, required: false },
        field('n', 'NUMBER', { required: true }),
        field('t', 'TEXT', { required: true, options: { default: 'x' } }),
      ])
    ).toEqual({});
  });

  it('does not change its input', () => {
    const data = {};
    fillRequiredDefaults(data, [live]);
    expect(data).toEqual({});
  });
});
