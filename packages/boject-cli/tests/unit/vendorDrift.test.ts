import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..', '..', '..');

const PAIRS: Array<{ canonical: string; vendored: string }> = [
  {
    canonical: 'perf/lib/config-k6.ts',
    vendored: 'packages/boject-cli/src/vendor/perf/lib/config-k6.ts',
  },
  {
    canonical: 'perf/lib/auth-k6.ts',
    vendored: 'packages/boject-cli/src/vendor/perf/lib/auth-k6.ts',
  },
  {
    canonical: 'perf/lib/metrics-k6.ts',
    vendored: 'packages/boject-cli/src/vendor/perf/lib/metrics-k6.ts',
  },
  {
    canonical: 'perf/lib/pg-sampler.ts',
    vendored: 'packages/boject-cli/src/vendor/perf/lib/pg-sampler.ts',
  },
  {
    canonical: 'perf/scenarios/graphql-flat.ts',
    vendored: 'packages/boject-cli/src/vendor/perf/scenarios/graphql-flat.ts',
  },
  {
    canonical: 'perf/scenarios/graphql-sitemap.ts',
    vendored:
      'packages/boject-cli/src/vendor/perf/scenarios/graphql-sitemap.ts',
  },
  {
    canonical: 'perf/scenarios/rest-crud-cycle.ts',
    vendored:
      'packages/boject-cli/src/vendor/perf/scenarios/rest-crud-cycle.ts',
  },
  {
    canonical: 'apps/cms/utils/apiKeyScopes.ts',
    vendored: 'packages/boject-cli/src/vendor/apiKeyScopes.ts',
  },
  {
    canonical: 'apps/cms/utils/slugify.ts',
    vendored: 'packages/boject-cli/src/vendor/slugify.ts',
  },
  {
    canonical: 'apps/cms/utils/fieldTypes.ts',
    vendored: 'packages/boject-cli/src/vendor/fieldTypes.ts',
  },
  {
    canonical: 'apps/cms/utils/contentStatus.ts',
    vendored: 'packages/boject-cli/src/vendor/contentStatus.ts',
  },
  {
    canonical: 'packages/create-boject-cms/src/templates/apiKey.ts',
    vendored: 'packages/boject-cli/src/vendor/scaffoldApiKey.ts',
  },
  {
    canonical: 'apps/cms/utils/identifiers.ts',
    vendored: 'packages/boject-cli/src/vendor/identifiers.ts',
  },
  {
    canonical: 'apps/cms/utils/reservedFieldIdentifiers.ts',
    vendored: 'packages/boject-cli/src/vendor/reservedFieldIdentifiers.ts',
  },
  {
    canonical: 'apps/cms/utils/jsonFieldValue.ts',
    vendored: 'packages/boject-cli/src/vendor/jsonFieldValue.ts',
  },
  {
    canonical: 'apps/cms/utils/isObject.ts',
    vendored: 'packages/boject-cli/src/vendor/isObject.ts',
  },
  {
    canonical: 'apps/cms/utils/isUuid.ts',
    vendored: 'packages/boject-cli/src/vendor/isUuid.ts',
  },
];

describe('vendored files are byte-identical to canonicals', () => {
  for (const pair of PAIRS) {
    it(`${pair.vendored} matches ${pair.canonical}`, async () => {
      const a = await readFile(resolve(REPO_ROOT, pair.canonical), 'utf8');
      const b = await readFile(resolve(REPO_ROOT, pair.vendored), 'utf8');
      expect(b).toBe(a);
    });
  }
});
