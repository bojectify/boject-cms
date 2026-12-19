import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import { $fetch, fetch } from '@nuxt/test-utils/e2e';
import { setup } from '../../test/nuxtSetup';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import { TEST_USERNAME, TEST_PASSWORD } from '../test/credentials';
import { getTestDatabaseUrl } from '../../test/dbUrl';
import {
  addTestDocuments,
  clearTestIndex,
  waitForIndexing,
} from '../test/meiliTestUtils';
import type { SearchDocument } from '../utils/searchDocument';
import type { RateLimitedBody } from '../utils/rateLimitEndpoint';
import { runReindex } from '../../scripts/manage-search/reindex';
import { meili } from '../utils/meili';
import { resolveEntriesIndex } from '../utils/searchIndex';

const prismaUrl = getTestDatabaseUrl();
const prismaAdapter = new PrismaPg({ connectionString: prismaUrl });
const prisma = new PrismaClient({ adapter: prismaAdapter });

const TEST_API_KEY = 'boject_test_key_for_integration_tests_only';

type SearchHit = {
  id: string;
  entryKey: string;
  contentType: string;
  entryTitle: string;
  status: string;
  snippet: string | null;
  publishedAt: string | null;
  fields?: Record<string, unknown>;
};

type SearchResponse = {
  hits: SearchHit[];
  total: number;
  page: number;
  perPage: number;
  processingTimeMs: number;
};

/** A minimal SearchDocument for seeding the test index. */
function doc(over: Partial<SearchDocument> & { id: string }): SearchDocument {
  return {
    entryId: over.id, // hit.id projects from entryId; default it to the seed id
    status: 'PUBLISHED',
    isWorkingVersion: true,
    entryKey: over.id,
    contentType: 'Article',
    entryTitle: 'Untitled',
    publishedAt: '2026-01-01T00:00:00.000Z',
    fields: {},
    ...over,
  };
}

function search(
  params: Record<string, string | number>,
  key: string = TEST_API_KEY
) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) qs.append(k, String(v));
  return $fetch<SearchResponse>(`/api/search?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
}

let _sessionCookie: string | null = null;
async function getSessionCookie(): Promise<string> {
  if (_sessionCookie) return _sessionCookie;
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: TEST_USERNAME, password: TEST_PASSWORD }),
    headers: { 'Content-Type': 'application/json' },
  });
  _sessionCookie = response.headers.getSetCookie().join('; ');
  return _sessionCookie;
}

describe('GET /api/search', async () => {
  // BOJECT_TRUSTED_PROXY_HOPS trusts the X-Forwarded-For header so the
  // per-test spoofed IPs below (rate-limit bucket isolation) keep working —
  // getClientIp ignores XFF by default (#341).
  await setup({ dev: true, env: { BOJECT_TRUSTED_PROXY_HOPS: '1' } });

  // Typed-operator filters (NUMBER gt, SELECT in, the 400-for-wrong-type case)
  // require the scoped content type's field types to be resolvable from
  // Postgres (`resolveContentTypeFieldTypes` reads ContentType.fields by
  // identifier). The existing equality tests only seed Meili docs (hardcoded
  // `contentType: 'Article'` with no Postgres row), which is fine for the
  // unknown-type → eq back-compat path — but typed operators need a real
  // ContentType + field defs in Postgres AND matching docs in Meili. We create
  // the `Widget` type once and tear it down after the suite.
  let widgetTypeId: string | null = null;
  beforeAll(async () => {
    const ct = await prisma.contentType.create({
      data: {
        name: 'Widget',
        identifier: 'Widget',
        fields: {
          create: [
            {
              identifier: 'title',
              name: 'Title',
              type: 'ENTRY_TITLE',
              order: 0,
            },
            { identifier: 'price', name: 'Price', type: 'NUMBER', order: 1 },
            {
              identifier: 'category',
              name: 'Category',
              type: 'SELECT',
              order: 2,
              options: { choices: ['a', 'b', 'c'] },
            },
            { identifier: 'colour', name: 'Colour', type: 'TEXT', order: 3 },
            {
              identifier: 'ref',
              name: 'Ref',
              type: 'RELATION',
              order: 4,
              // Real UUID target — the search-filter path only reads the field
              // TYPE, but parseFieldOptions enforces UUID shape elsewhere.
              options: { targetContentTypeIds: [randomUUID()] },
            },
            {
              identifier: 'tags',
              name: 'Tags',
              type: 'MULTIRELATION',
              order: 5,
              options: { targetContentTypeIds: [randomUUID()] },
            },
          ],
        },
      },
    });
    widgetTypeId = ct.id;
  });

  afterAll(async () => {
    if (widgetTypeId) {
      await prisma.contentType.delete({ where: { id: widgetTypeId } });
    }
  });

  beforeEach(async () => {
    await clearTestIndex();
  });

  it('returns an empty result set with the standard envelope', async () => {
    await addTestDocuments([
      doc({ id: 'empty-1', entryTitle: 'Something Else' }),
    ]);
    const res = await search({ q: 'zzznomatch' });
    expect(res.hits).toEqual([]);
    expect(res.total).toBe(0);
    expect(res.page).toBe(1);
    expect(res.perPage).toBe(15);
    expect(typeof res.processingTimeMs).toBe('number');
  });

  it('scopes results to a single content type via contentType', async () => {
    await addTestDocuments([
      doc({
        id: 'art-alpha',
        contentType: 'Article',
        entryTitle: 'Alpha Article',
      }),
      doc({ id: 'page-alpha', contentType: 'Page', entryTitle: 'Alpha Page' }),
    ]);
    const res = await search({ q: 'alpha', contentType: 'Article' });
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0]!.id).toBe('art-alpha');
    expect(res.hits[0]!.contentType).toBe('Article');
  });

  it('paginates and reports the right page/perPage shape', async () => {
    await addTestDocuments([
      doc({ id: 'pg-1', entryTitle: 'Paginate One' }),
      doc({ id: 'pg-2', entryTitle: 'Paginate Two' }),
      doc({ id: 'pg-3', entryTitle: 'Paginate Three' }),
    ]);
    const res = await search({ q: 'paginate', page: 2, perPage: 1 });
    expect(res.page).toBe(2);
    expect(res.perPage).toBe(1);
    expect(res.total).toBe(3);
    expect(res.hits).toHaveLength(1);
    expect(typeof res.processingTimeMs).toBe('number');
    expect(res).toHaveProperty('hits');
    expect(res).toHaveProperty('total');
  });

  it('applies a per-field filter (q may be empty)', async () => {
    await addTestDocuments([
      doc({
        id: 'by-author-1',
        contentType: 'Article',
        entryTitle: 'By Author One',
        fields: { author: 'author-1' },
      }),
      doc({
        id: 'by-author-2',
        contentType: 'Article',
        entryTitle: 'By Author Two',
        fields: { author: 'author-2' },
      }),
    ]);
    const res = await search({
      q: '',
      contentType: 'Article',
      filter: 'author:author-1',
    });
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0]!.id).toBe('by-author-1');
  });

  it('applies a NUMBER comparison via field:op:value (gt)', async () => {
    await addTestDocuments([
      doc({
        id: 'widget-cheap',
        contentType: 'Widget',
        entryTitle: 'Cheap Widget',
        fields: { price: 5 },
      }),
      doc({
        id: 'widget-mid',
        contentType: 'Widget',
        entryTitle: 'Mid Widget',
        fields: { price: 15 },
      }),
      doc({
        id: 'widget-pricey',
        contentType: 'Widget',
        entryTitle: 'Pricey Widget',
        fields: { price: 25 },
      }),
    ]);
    const res = await search({
      q: '',
      contentType: 'Widget',
      filter: 'price:gt:10',
    });
    expect(res.hits.map((h) => h.id).sort()).toEqual([
      'widget-mid',
      'widget-pricey',
    ]);
  });

  it('applies a multi-value op (SELECT in) with comma-separated values', async () => {
    await addTestDocuments([
      doc({
        id: 'cat-a',
        contentType: 'Widget',
        entryTitle: 'Cat A',
        fields: { category: 'a' },
      }),
      doc({
        id: 'cat-b',
        contentType: 'Widget',
        entryTitle: 'Cat B',
        fields: { category: 'b' },
      }),
      doc({
        id: 'cat-c',
        contentType: 'Widget',
        entryTitle: 'Cat C',
        fields: { category: 'c' },
      }),
    ]);
    const res = await search({
      q: '',
      contentType: 'Widget',
      filter: 'category:in:a,b',
    });
    expect(res.hits.map((h) => h.id).sort()).toEqual(['cat-a', 'cat-b']);
  });

  it('treats the legacy 2-part field:value form as equality', async () => {
    await addTestDocuments([
      doc({
        id: 'colour-red',
        contentType: 'Widget',
        entryTitle: 'Red Widget',
        fields: { colour: 'red' },
      }),
      doc({
        id: 'colour-blue',
        contentType: 'Widget',
        entryTitle: 'Blue Widget',
        fields: { colour: 'blue' },
      }),
    ]);
    const res = await search({
      q: '',
      contentType: 'Widget',
      filter: 'colour:red',
    });
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0]!.id).toBe('colour-red');
  });

  it('nullary "is not set" / "is set" filters scalar, relation, and multirelation fields (#359)', async () => {
    const ids = (r: SearchResponse) => r.hits.map((h) => h.id).sort();
    await addTestDocuments([
      // every field populated
      doc({
        id: 'w-set',
        contentType: 'Widget',
        entryTitle: 'Set',
        fields: { colour: 'red', ref: 'r1', tags: ['t1', 't2'] },
      }),
      // empty representations: '' string, null relation, [] array
      doc({
        id: 'w-empty',
        contentType: 'Widget',
        entryTitle: 'Empty',
        fields: { colour: '', ref: null, tags: [] },
      }),
      // fields entirely absent from the document
      doc({ id: 'w-missing', contentType: 'Widget', entryTitle: 'Missing' }),
    ]);

    // TEXT scalar: empty string + missing count as "not set"; only the set one is "set".
    expect(
      ids(await search({ contentType: 'Widget', filter: 'colour:isNotSet:' }))
    ).toEqual(['w-empty', 'w-missing']);
    expect(
      ids(await search({ contentType: 'Widget', filter: 'colour:isSet:' }))
    ).toEqual(['w-set']);

    // RELATION: null + missing are "not set".
    expect(
      ids(await search({ contentType: 'Widget', filter: 'ref:isNotSet:' }))
    ).toEqual(['w-empty', 'w-missing']);
    expect(
      ids(await search({ contentType: 'Widget', filter: 'ref:isSet:' }))
    ).toEqual(['w-set']);

    // MULTIRELATION: empty array + missing are "not set".
    expect(
      ids(await search({ contentType: 'Widget', filter: 'tags:isNotSet:' }))
    ).toEqual(['w-empty', 'w-missing']);
    expect(
      ids(await search({ contentType: 'Widget', filter: 'tags:isSet:' }))
    ).toEqual(['w-set']);
  });

  it('filters ENTRY_TITLE via the envelope entryTitle (legacy 2-part eq)', async () => {
    // The seeded docs deliberately carry NO `fields.title` key — mirroring
    // toSearchDocument, which folds ENTRY_TITLE into the envelope `entryTitle`
    // and never writes it under `fields`. A hit therefore proves the filter
    // compiled to the envelope attribute (#315), not `fields.title`.
    await addTestDocuments([
      doc({
        id: 'title-some',
        contentType: 'Widget',
        entryTitle: 'Some Article',
      }),
      doc({
        id: 'title-other',
        contentType: 'Widget',
        entryTitle: 'Other Piece',
      }),
    ]);
    const hit = await search({
      q: '',
      contentType: 'Widget',
      filter: 'title:Some Article',
    });
    expect(hit.hits.map((h) => h.id)).toEqual(['title-some']);

    const miss = await search({
      q: '',
      contentType: 'Widget',
      filter: 'title:Another Title',
    });
    expect(miss.hits).toEqual([]);
    expect(miss.total).toBe(0);
  });

  it('applies contains/startsWith on an ENTRY_TITLE field against the envelope', async () => {
    // As above: no `fields.title` key on the docs, so matches prove the
    // envelope `entryTitle` compile path.
    await addTestDocuments([
      doc({
        id: 'title-some',
        contentType: 'Widget',
        entryTitle: 'Some Article',
      }),
      doc({
        id: 'title-other',
        contentType: 'Widget',
        entryTitle: 'Other Piece',
      }),
    ]);
    const contains = await search({
      q: '',
      contentType: 'Widget',
      filter: 'title:contains:Article',
    });
    expect(contains.hits.map((h) => h.id)).toEqual(['title-some']);

    const starts = await search({
      q: '',
      contentType: 'Widget',
      filter: 'title:startsWith:Some',
    });
    expect(starts.hits.map((h) => h.id)).toEqual(['title-some']);
  });

  it('filters on $entryKey with and without a contentType scope', async () => {
    // The doc() helper defaults entryKey to the id.
    await addTestDocuments([
      doc({
        id: 'ek-alpha-post',
        contentType: 'Widget',
        entryTitle: 'EK Alpha',
      }),
      doc({ id: 'zz-beta-post', contentType: 'Widget', entryTitle: 'EK Beta' }),
    ]);

    // 3-part eq, scoped.
    const scoped = await search({
      q: '',
      contentType: 'Widget',
      filter: '$entryKey:eq:ek-alpha-post',
    });
    expect(scoped.hits.map((h) => h.id)).toEqual(['ek-alpha-post']);

    // 3-part eq, unscoped — envelope attributes need no content-type scope.
    const unscoped = await search({
      q: '',
      filter: '$entryKey:eq:ek-alpha-post',
    });
    expect(unscoped.hits.map((h) => h.id)).toEqual(['ek-alpha-post']);

    // Legacy 2-part form, scoped + unscoped.
    const legacyScoped = await search({
      q: '',
      contentType: 'Widget',
      filter: '$entryKey:ek-alpha-post',
    });
    expect(legacyScoped.hits.map((h) => h.id)).toEqual(['ek-alpha-post']);
    const legacyUnscoped = await search({
      q: '',
      filter: '$entryKey:ek-alpha-post',
    });
    expect(legacyUnscoped.hits.map((h) => h.id)).toEqual(['ek-alpha-post']);
  });

  it('applies $entryKey startsWith (prefix match on the envelope key)', async () => {
    await addTestDocuments([
      doc({
        id: 'ek-gamma-post',
        contentType: 'Widget',
        entryTitle: 'EK Gamma',
      }),
      doc({
        id: 'zz-delta-post',
        contentType: 'Widget',
        entryTitle: 'EK Delta',
      }),
    ]);
    const res = await search({ q: '', filter: '$entryKey:startsWith:ek-' });
    expect(res.hits.map((h) => h.id)).toEqual(['ek-gamma-post']);
  });

  it('returns 400 (not 503) for an unknown $-prefixed system field', async () => {
    // An unrecognised system token misses the registry → SearchInputError →
    // 400 bad input, never a 503 engine failure.
    const res = await fetch('/api/search?q=x&filter=$bogus:eq:x', {
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 (not 503) for an operator outside the $entryKey donor set', async () => {
    // $entryKey borrows SLUG's operators (eq + startsWith); contains is not
    // in the donor set, so the compiler rejects it as bad input.
    const res = await fetch('/api/search?q=x&filter=$entryKey:contains:x', {
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });
    expect(res.status).toBe(400);
  });

  it('applies a TEXT contains (substring) op through the endpoint', async () => {
    // CONTAINS is a substring filter gated behind the containsFilter Meili
    // feature (enabled at index bootstrap). This proves the parseFilters op
    // path + the live feature flag end-to-end over HTTP, not just at the
    // runSearch layer. "ims" is mid-word in "crimson" — a substring, not a
    // prefix — so it can't match via token/prefix search.
    await addTestDocuments([
      doc({
        id: 'colour-crimson',
        contentType: 'Widget',
        entryTitle: 'Crimson Widget',
        fields: { colour: 'crimson' },
      }),
      doc({
        id: 'colour-azure',
        contentType: 'Widget',
        entryTitle: 'Azure Widget',
        fields: { colour: 'azure' },
      }),
    ]);
    const res = await search({
      q: '',
      contentType: 'Widget',
      filter: 'colour:contains:ims',
    });
    expect(res.hits.map((h) => h.id)).toEqual(['colour-crimson']);
  });

  it('returns 400 for an operator not valid for the field type', async () => {
    // `gt` is a NUMBER operator; applying it to a TEXT field is rejected by the
    // compiler (SearchInputError → 400), not silently ignored.
    const res = await fetch(
      '/api/search?q=x&contentType=Widget&filter=colour:gt:5',
      { headers: { Authorization: `Bearer ${TEST_API_KEY}` } }
    );
    expect(res.status).toBe(400);
  });

  it('falls back to eq for a 2-part filter with no contentType scope', async () => {
    // Without a contentType the field type is unknown, so the compiler allows
    // only equality-as-quoted-string (the #227 back-compat path). It must not
    // 500/503 and must return the matching doc.
    await addTestDocuments([
      doc({
        id: 'noscope-1',
        contentType: 'Article',
        entryTitle: 'No Scope One',
        fields: { author: 'author-9' },
      }),
      doc({
        id: 'noscope-2',
        contentType: 'Page',
        entryTitle: 'No Scope Two',
        fields: { author: 'author-8' },
      }),
    ]);
    const res = await search({ q: '', filter: 'author:author-9' });
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0]!.id).toBe('noscope-1');
  });

  it('narrows the free-text search via attributesToSearchOn', async () => {
    await addTestDocuments([
      doc({
        id: 'title-match',
        entryTitle: 'Quokka Headline',
        fields: { body: 'an unrelated body' },
      }),
      doc({
        id: 'body-match',
        entryTitle: 'Unrelated Headline',
        fields: { body: 'mentions quokka in the body only' },
      }),
    ]);
    const res = await search({
      q: 'quokka',
      attributesToSearchOn: 'entryTitle',
    });
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0]!.id).toBe('title-match');
  });

  it('returns 400 (not 503) for an unknown attributesToSearchOn', async () => {
    const res = await fetch('/api/search?q=x&attributesToSearchOn=notReal', {
      headers: { Authorization: `Bearer ${TEST_API_KEY}` },
    });
    expect(res.status).toBe(400);
  });

  it('returns 403 for an API key without content:read', async () => {
    const rawKey = `boject_test_no_read_${Date.now()}`;
    const keyHash = createHash('sha256').update(rawKey).digest('hex');
    const created = await prisma.apiKey.create({
      data: {
        name: `search-no-read-${Date.now()}`,
        keyHash,
        keyPrefix: rawKey.slice(0, 11),
        scopes: ['schema:read'],
      },
    });
    try {
      const res = await fetch('/api/search?q=x', {
        headers: { Authorization: `Bearer ${rawKey}` },
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as {
        data?: { error?: string; required?: string };
      };
      expect(body.data?.error).toBe('INSUFFICIENT_SCOPE');
      expect(body.data?.required).toBe('content:read');
    } finally {
      await prisma.apiKey.delete({ where: { id: created.id } });
    }
  });

  it('rate-limits a per-key flood with 429', async () => {
    await addTestDocuments([
      doc({ id: 'flood-1', entryTitle: 'Flood Target' }),
    ]);
    // The endpoint rate-limits per request IP for session-authed callers
    // (no api key id in context), so drive a unique x-forwarded-for IP to
    // isolate this flood's budget from the rest of the suite — mirroring the
    // files.test.ts transform 429 pattern. The default cap is 120/60s.
    const cookie = await getSessionCookie();
    const ip = `203.0.113.${Math.floor(Math.random() * 254) + 1}`;
    let limited: Response | undefined;
    for (let i = 0; i < 130; i++) {
      const res = await fetch('/api/search?q=flood', {
        headers: { cookie, 'x-forwarded-for': ip },
      });
      if (res.status === 429) {
        limited = res;
        break;
      }
    }
    expect(limited).toBeDefined();
    expect(limited!.status).toBe(429);
    const body = (await limited!.json()) as { data?: RateLimitedBody };
    expect(body.data?.error).toBe('RATE_LIMITED');
    expect(body.data?.message).toBe('Too many requests');
    expect(body.data?.retryAfter).toBeGreaterThanOrEqual(1);
    expect(body.data?.suggestion).toBe(
      'Slow your search request rate, or cache results client-side.'
    );
    expect(limited!.headers.get('retry-after')).toBeDefined();
  });

  describe('status gate', () => {
    beforeEach(async () => {
      await clearTestIndex();
    });

    async function sessionSearch(params: Record<string, string>) {
      const cookie = await getSessionCookie();
      const qs = new URLSearchParams(params).toString();
      return $fetch<SearchResponse>(`/api/search?${qs}`, {
        headers: { cookie },
      });
    }

    it('API-key search never returns a non-PUBLISHED document', async () => {
      await addTestDocuments([
        doc({
          id: 'pub',
          entryId: 'pub',
          status: 'PUBLISHED',
          isWorkingVersion: false,
          entryTitle: 'Pub Doc',
        }),
        doc({
          id: 'draft',
          entryId: 'draftEntry',
          status: 'DRAFT',
          isWorkingVersion: true,
          entryTitle: 'Draft Doc',
        }),
        doc({
          id: 'changed',
          entryId: 'pub',
          status: 'CHANGED',
          isWorkingVersion: true,
          entryTitle: 'Changed Doc',
        }),
      ]);
      // Even if a client passes $status=DRAFT, the gate strips it and forces PUBLISHED.
      const res = await search({ q: '', filter: '$status:eq:DRAFT' });
      expect(res.hits.every((h) => h.status === 'PUBLISHED')).toBe(true);
      expect(res.hits.map((h) => h.id)).toEqual(['pub']);
    });

    it('CMS session can filter by $status (DRAFT)', async () => {
      await addTestDocuments([
        doc({
          id: 'pubg',
          entryId: 'pubg',
          status: 'PUBLISHED',
          isWorkingVersion: true,
          entryTitle: 'Gate Pub',
        }),
        doc({
          id: 'draftg',
          entryId: 'draftg',
          status: 'DRAFT',
          isWorkingVersion: true,
          entryTitle: 'Gate Draft',
        }),
      ]);
      const res = await sessionSearch({ q: '', filter: '$status:eq:DRAFT' });
      expect(res.hits.map((h) => h.id)).toEqual(['draftg']);
      expect(res.hits[0]!.status).toBe('DRAFT');
    });

    it('CMS session default (no $status) returns the working version per entry', async () => {
      // Two-slot entry "wv": a CHANGED working doc + a shadowed PUBLISHED doc,
      // sharing entryKey 'wv' and both matching the query "WV".
      await addTestDocuments([
        doc({
          id: 'wv__PUBLISHED',
          entryId: 'wv',
          entryKey: 'wv',
          status: 'PUBLISHED',
          isWorkingVersion: false,
          entryTitle: 'WV Live',
        }),
        doc({
          id: 'wv__CHANGED',
          entryId: 'wv',
          entryKey: 'wv',
          status: 'CHANGED',
          isWorkingVersion: true,
          entryTitle: 'WV Edited',
        }),
      ]);
      const res = await sessionSearch({ q: 'WV' });
      expect(res.hits).toHaveLength(1);
      expect(res.hits[0]!.status).toBe('CHANGED');
      expect(res.hits[0]!.id).toBe('wv');
    });

    it('CMS session $status filters the editorial (working) version — a CHANGED entry is excluded from PUBLISHED', async () => {
      // Two-slot entry "twoslot": a CHANGED working doc + a shadowed PUBLISHED
      // doc. The entry's editorial status is CHANGED, so it must NOT surface
      // under $status=PUBLISHED via its shadowed PUBLISHED version, and it must
      // appear (labelled CHANGED) under $status=CHANGED.
      await addTestDocuments([
        doc({
          id: 'twoslot__PUBLISHED',
          entryId: 'twoslot',
          entryKey: 'twoslot',
          status: 'PUBLISHED',
          isWorkingVersion: false,
          entryTitle: 'Two Slot Live',
        }),
        doc({
          id: 'twoslot__CHANGED',
          entryId: 'twoslot',
          entryKey: 'twoslot',
          status: 'CHANGED',
          isWorkingVersion: true,
          entryTitle: 'Two Slot Edited',
        }),
      ]);

      const published = await sessionSearch({
        q: '',
        filter: '$status:eq:PUBLISHED',
      });
      expect(published.hits).toHaveLength(0);

      const changed = await sessionSearch({
        q: '',
        filter: '$status:eq:CHANGED',
      });
      expect(changed.hits.map((h) => h.id)).toEqual(['twoslot']);
      expect(changed.hits[0]!.status).toBe('CHANGED');
    });
  });

  describe('field columns (data grid)', () => {
    let gridTypeId: string;
    let makerEntryId: string;
    let maker2EntryId: string;

    beforeAll(async () => {
      const ct = await prisma.contentType.create({
        data: {
          name: 'GridWidget',
          identifier: 'GridWidget',
          fields: {
            create: [
              {
                identifier: 'title',
                name: 'Title',
                type: 'ENTRY_TITLE',
                order: 0,
              },
              { identifier: 'price', name: 'Price', type: 'NUMBER', order: 1 },
              {
                identifier: 'category',
                name: 'Category',
                type: 'SELECT',
                order: 2,
                options: { choices: ['a', 'b', 'c'] },
              },
              { identifier: 'colour', name: 'Colour', type: 'TEXT', order: 3 },
              {
                identifier: 'notes',
                name: 'Notes',
                type: 'TEXTAREA',
                order: 4,
              },
            ],
          },
        },
      });
      gridTypeId = ct.id;
      // A relation field pointing at GridWidget itself, added after the type
      // exists so its targetContentTypeIds can reference the type id.
      await prisma.contentTypeField.create({
        data: {
          contentTypeId: gridTypeId,
          identifier: 'maker',
          name: 'Maker',
          type: 'RELATION',
          order: 5,
          options: { targetContentTypeIds: [gridTypeId] },
        },
      });
      await prisma.contentTypeField.create({
        data: {
          contentTypeId: gridTypeId,
          identifier: 'makers',
          name: 'Makers',
          type: 'MULTIRELATION',
          order: 6,
          options: { targetContentTypeIds: [gridTypeId] },
        },
      });
      // The maker target entry — its title is what hydration must resolve.
      const maker = await prisma.contentEntry.create({
        data: {
          contentTypeId: gridTypeId,
          entryTitle: 'Acme Corp',
          entryKey: `acme-corp-${Date.now()}`,
        },
      });
      makerEntryId = maker.id;
      const maker2 = await prisma.contentEntry.create({
        data: {
          contentTypeId: gridTypeId,
          entryTitle: 'Beta Inc',
          entryKey: `beta-inc-${Date.now()}`,
        },
      });
      maker2EntryId = maker2.id;
    });

    afterAll(async () => {
      await prisma.contentEntry.deleteMany({
        where: { contentTypeId: gridTypeId },
      });
      await prisma.contentTypeField.deleteMany({
        where: { contentTypeId: gridTypeId },
      });
      await prisma.contentType.delete({ where: { id: gridTypeId } });
    });

    beforeEach(async () => {
      await clearTestIndex();
      await addTestDocuments([
        doc({
          id: 'gw-1',
          contentType: 'GridWidget',
          entryTitle: 'Gadget',
          fields: {
            price: 10,
            category: 'a',
            colour: 'red',
            notes: 'long note',
            maker: makerEntryId,
            makers: [makerEntryId, maker2EntryId],
          },
        }),
      ]);
    });

    it('projects scalar columns from the engine and hydrates relation titles', async () => {
      const res = await search({
        q: '',
        contentType: 'GridWidget',
        filter: 'colour:red',
        columns: 'price,category,colour,maker',
      });
      expect(res.hits).toHaveLength(1);
      expect(res.hits[0]!.fields).toEqual({
        price: 10,
        category: 'a',
        colour: 'red',
        maker: { entryId: makerEntryId, entryTitle: 'Acme Corp' },
      });
    });

    it('hydrates a MULTIRELATION column to ordered { entryId, entryTitle } cells', async () => {
      const res = await search({
        q: '',
        contentType: 'GridWidget',
        filter: 'colour:red',
        columns: 'makers',
      });
      expect(res.hits[0]!.fields).toEqual({
        makers: [
          { entryId: makerEntryId, entryTitle: 'Acme Corp' },
          { entryId: maker2EntryId, entryTitle: 'Beta Inc' },
        ],
      });
    });

    it('silently drops unknown + non-columnable (TEXTAREA) columns', async () => {
      const res = await search({
        q: '',
        contentType: 'GridWidget',
        filter: 'colour:red',
        columns: 'price,notes,ghost',
      });
      expect(res.hits[0]!.fields).toEqual({ price: 10 });
    });

    it('returns no fields when columns is omitted', async () => {
      const res = await search({
        q: '',
        contentType: 'GridWidget',
        filter: 'colour:red',
      });
      expect(res.hits[0]!.fields).toBeUndefined();
    });

    it('ignores columns when no contentType is scoped (cross-type)', async () => {
      const res = await search({
        q: '',
        filter: 'colour:red',
        columns: 'price',
      });
      expect(res.hits[0]!.fields).toBeUndefined();
    });

    it('DictionaryKey-style: startsWith filter + projected columns', async () => {
      await clearTestIndex();
      await addTestDocuments([
        doc({
          id: 'gw-k1',
          contentType: 'GridWidget',
          entryTitle: 'K1',
          fields: { colour: 'matchCentre.stats.possession', price: 1 },
        }),
        doc({
          id: 'gw-k2',
          contentType: 'GridWidget',
          entryTitle: 'K2',
          fields: { colour: 'other.value', price: 2 },
        }),
      ]);
      const res = await search({
        q: '',
        contentType: 'GridWidget',
        filter: 'colour:startsWith:matchCentre.stats',
        columns: 'colour,price',
      });
      expect(res.hits.map((h) => h.id)).toEqual(['gw-k1']);
      expect(res.hits[0]!.fields).toEqual({
        colour: 'matchCentre.stats.possession',
        price: 1,
      });
    });
  });

  describe('BOOLEAN default false — end-to-end acceptance (#344)', () => {
    // The headline acceptance for #344: a BOOLEAN field whose options.default is
    // `false` makes `filter=flag:eq:false` match an entry that was created
    // WITHOUT supplying `flag` (applyFieldDefaults seeds `false` at create).
    // This drives the FULL pipeline inline: direct-Prisma content type →
    // POST /api/entries (omitting flag) → publish via PUT → runReindex
    // the DB into the entries_test index → GET /api/search. No seeded Meili docs.
    let boolTypeId: string;
    const index = meili.index<SearchDocument>(resolveEntriesIndex());

    beforeAll(async () => {
      const ct = await prisma.contentType.create({
        data: {
          name: `BoolDefault344_${Date.now()}`,
          identifier: `BoolDefault344_${Date.now()}`,
          fields: {
            create: [
              {
                identifier: 'title',
                name: 'Title',
                type: 'ENTRY_TITLE',
                order: 0,
                required: true,
                unique: true,
              },
              {
                identifier: 'flag',
                name: 'Flag',
                type: 'BOOLEAN',
                order: 1,
                options: { default: false },
              },
            ],
          },
        },
      });
      boolTypeId = ct.id;
    });

    afterAll(async () => {
      await prisma.contentEntry.deleteMany({
        where: { contentTypeId: boolTypeId },
      });
      await prisma.contentType.delete({ where: { id: boolTypeId } });
    });

    beforeEach(async () => {
      await clearTestIndex();
    });

    it('filter=flag:eq:false matches an entry created without supplying flag', async () => {
      const cookie = await getSessionCookie();
      const identifier = (
        await prisma.contentType.findUniqueOrThrow({
          where: { id: boolTypeId },
        })
      ).identifier;

      // Create an entry OMITTING `flag` — applyFieldDefaults seeds `false`.
      const created = await $fetch<{ id: string; data: { flag: unknown } }>(
        '/api/entries',
        {
          method: 'POST',
          headers: { cookie, 'X-Forwarded-For': '203.0.113.80' },
          body: {
            contentTypeId: boolTypeId,
            data: { title: `Bool Default ${Date.now()}` },
          },
        }
      );
      expect(created.data.flag).toBe(false);

      // Publish so the entry is indexable. Omit `data` so publishEntry promotes
      // the existing DRAFT (which carries the seeded `flag: false`) as-is —
      // re-sending a payload without `flag` would drop it, since defaults are
      // create-only and don't re-fire on publish.
      await $fetch(`/api/entries/${created.id}`, {
        method: 'PUT',
        headers: { cookie, 'X-Forwarded-For': '203.0.113.80' },
        body: { status: 'PUBLISHED' },
      });

      // Index the DB into the entries_test index via the reindex core, then
      // wait for Meili to finish (mirrors the reindex/search test wait pattern).
      await runReindex(
        { prisma, index, logger: { info: () => {} } },
        { contentType: identifier }
      );
      await waitForIndexing();

      // flag:eq:false matches; flag:eq:true does NOT.
      const matchesFalse = await search({
        q: '',
        contentType: identifier,
        filter: 'flag:eq:false',
      });
      expect(matchesFalse.hits.map((h) => h.id)).toEqual([created.id]);

      const matchesTrue = await search({
        q: '',
        contentType: identifier,
        filter: 'flag:eq:true',
      });
      expect(matchesTrue.hits).toEqual([]);
    });
  });
});
