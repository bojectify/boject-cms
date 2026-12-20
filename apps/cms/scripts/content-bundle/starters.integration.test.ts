import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import { getTestDatabaseUrl } from '../../test/dbUrl';
import { importBundle } from './import';

const STARTERS_DIR = resolve(import.meta.dirname, '../../../../starters');

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: getTestDatabaseUrl() }),
});

async function reset() {
  await prisma.contentEntry.deleteMany();
  await prisma.contentTypeField.deleteMany();
  await prisma.contentType.deleteMany();
}

describe('starter bundles', () => {
  beforeEach(reset);
  afterAll(async () => {
    await reset();
    await prisma.$disconnect();
  });

  it.each(['web-base', 'articles', 'sport', 'rugby'])(
    '%s imports into an empty site',
    async (name) => {
      const bundle = JSON.parse(
        readFileSync(resolve(STARTERS_DIR, `${name}.boject.json`), 'utf8')
      );
      const result = await importBundle(prisma, bundle, { mode: 'all' });
      expect(result.entriesCreated).toBe(1);
    }
  );
});
