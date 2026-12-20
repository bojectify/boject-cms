import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runEntriesValidate } from '../../src/commands/entries/validate.js';

let workDir: string;
beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'boject-entries-validate-'));
});
afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const lines: string[] = [];
const stdout = (l: string) => lines.push(l);
const stderr = (l: string) => lines.push(l);
beforeEach(() => {
  lines.length = 0;
});

describe('runEntriesValidate', () => {
  it('exits 0 for a well-formed entries bundle', async () => {
    const path = join(workDir, 'entries.boject.json');
    await writeFile(
      path,
      JSON.stringify({
        version: 2,
        exportedAt: '2026-05-01T00:00:00.000Z',
        portable: true,
        entries: [],
      })
    );
    const r = await runEntriesValidate({ path, stdout, stderr });
    expect(r.exitCode).toBe(0);
    expect(lines.some((l) => l.includes('Bundle valid'))).toBe(true);
  });

  it('exits 1 for a bundle with a bad version', async () => {
    const path = join(workDir, 'entries.boject.json');
    await writeFile(
      path,
      JSON.stringify({ version: 999, exportedAt: 't', portable: true })
    );
    const r = await runEntriesValidate({ path, stdout, stderr });
    expect(r.exitCode).toBe(1);
    expect(lines.some((l) => /invalid|version/i.test(l))).toBe(true);
  });

  it('exits 1 for an entry with two PUBLISHED versions (two-slot rule)', async () => {
    const path = join(workDir, 'entries.boject.json');
    const version = {
      status: 'PUBLISHED',
      data: {},
      publishedAt: null,
    };
    await writeFile(
      path,
      JSON.stringify({
        version: 2,
        exportedAt: '2026-05-01T00:00:00.000Z',
        portable: false,
        entries: [
          {
            id: null,
            contentTypeId: null,
            contentTypeIdentifier: 'Page',
            entryTitle: 'Hello',
            entryKey: 'hello',
            slug: null,
            versions: [version, version],
          },
        ],
      })
    );
    const r = await runEntriesValidate({ path, stdout, stderr });
    expect(r.exitCode).toBe(1);
    expect(
      lines.some((l) => /at most one PUBLISHED version per entry/.test(l))
    ).toBe(true);
  });

  describe('when field values could not be checked', () => {
    const entry = {
      id: null,
      contentTypeId: null,
      contentTypeIdentifier: 'Page',
      entryTitle: 'Hello',
      entryKey: 'hello',
      slug: null,
      versions: [
        { status: 'DRAFT', data: { title: 'Hello' }, publishedAt: null },
      ],
    };
    const pageType = {
      id: null,
      identifier: 'Page',
      name: 'Page',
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
      ],
    };

    /** Output for a valid bundle made of `parts`. */
    async function outputFor(parts: Record<string, unknown>) {
      const path = join(workDir, 'entries.boject.json');
      await writeFile(
        path,
        JSON.stringify({
          version: 2,
          exportedAt: '2026-05-01T00:00:00.000Z',
          portable: true,
          ...parts,
        })
      );
      const r = await runEntriesValidate({ path, stdout, stderr });
      expect(r.exitCode).toBe(0);
      return { path, output: [...lines] };
    }

    it('says so, and how to check them', async () => {
      const { path, output } = await outputFor({ entries: [entry] });
      expect(output).toEqual([
        '✓ Bundle valid',
        '  1 entry',
        '  Field values not checked: this bundle has no content types.',
        `  Run \`boject entries import "${path}" --dry-run\` to check them against your CMS.`,
      ]);
    });

    it('prints an absolute path, because import resolves paths differently', async () => {
      const path = join(workDir, 'entries.boject.json');
      await outputFor({ entries: [entry] });
      lines.length = 0;
      await runEntriesValidate({
        path: relative(process.cwd(), path),
        stdout,
        stderr,
      });
      expect(lines.at(-1)).toContain(`import "${path}" --dry-run`);
    });

    it('names the content types that are missing from the bundle', async () => {
      const { output } = await outputFor({
        contentTypes: [pageType],
        entries: [entry, { ...entry, contentTypeIdentifier: 'Article' }],
      });
      expect(output[2]).toBe(
        "  Field values not checked for Article: not in this bundle's content types."
      );
      expect(output[3]).toContain('--dry-run');
    });

    it('says nothing when the bundle has content types, or no entries', async () => {
      expect(
        (await outputFor({ contentTypes: [pageType], entries: [entry] })).output
      ).toEqual(['✓ Bundle valid', '  1 entry']);
      lines.length = 0;
      expect((await outputFor({ entries: [] })).output).toEqual([
        '✓ Bundle valid',
        '  0 entries',
      ]);
    });
  });

  it('exits 1 for an unreadable / missing file', async () => {
    const path = join(workDir, 'does-not-exist.json');
    const r = await runEntriesValidate({ path, stdout, stderr });
    expect(r.exitCode).toBe(1);
    expect(lines.some((l) => /Error reading/i.test(l))).toBe(true);
  });
});
