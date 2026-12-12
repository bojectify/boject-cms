import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderDockerfile } from '../../../create-boject-cms/src/templates/dockerfile.js';
import {
  findFromLines,
  imageName,
  readDockerfile,
  rewriteFromTags,
  writeDockerfile,
} from '../../src/dockerfile.js';

const ref = 'ghcr.io/bojectify/boject-cms:0.0.3';

describe('imageName', () => {
  it.each([
    [ref, 'ghcr.io/bojectify/boject-cms'],
    ['boject/cms:dev', 'boject/cms'],
    ['localhost:5555/boject/cms:0.0.1-rc.2', 'localhost:5555/boject/cms'],
    ['localhost:5555/boject/cms', 'localhost:5555/boject/cms'],
  ])('%s -> %s', (input, expected) => {
    expect(imageName(input)).toBe(expected);
  });
});

describe('findFromLines', () => {
  it('plain FROM', () => {
    expect(findFromLines(`FROM ${ref}\n`, ref)).toEqual([
      { line: 0, text: `FROM ${ref}`, tag: '0.0.3' },
    ]);
  });

  it('--platform and AS are tolerated', () => {
    const text =
      'FROM --platform=linux/amd64 ghcr.io/bojectify/boject-cms:0.0.2 AS base';
    expect(findFromLines(`${text}\n`, ref)).toEqual([
      { line: 0, text, tag: '0.0.2' },
    ]);
  });

  it('tab separator and trailing whitespace still match', () => {
    const line = 'FROM\tghcr.io/bojectify/boject-cms:0.0.3 \t';
    expect(findFromLines(`${line}\n`, ref)).toEqual([
      { line: 0, text: line, tag: '0.0.3' },
    ]);
  });

  it('lowercase from', () => {
    expect(findFromLines(`from ${ref}\n`, ref)).toHaveLength(1);
  });

  it('untagged', () => {
    const m = findFromLines('FROM ghcr.io/bojectify/boject-cms\n', ref);
    expect(m).toHaveLength(1);
    expect(m[0].tag).toBeNull();
  });

  it('two matching stages', () => {
    const c = `FROM ${ref} AS a\nRUN x\nFROM ${ref}\n`;
    expect(findFromLines(c, ref).map((m) => m.line)).toEqual([0, 2]);
  });

  it('keeps match text free of a trailing CR', () => {
    expect(findFromLines(`FROM ${ref}\r\nCOPY a b\r\n`, ref)[0].text).toBe(
      `FROM ${ref}`
    );
  });

  it.each([
    ['another image', 'FROM node:24-alpine'],
    ['a digest', 'FROM ghcr.io/bojectify/boject-cms@sha256:abc'],
    ['a tag and digest', 'FROM ghcr.io/bojectify/boject-cms:0.0.3@sha256:abc'],
    ['a variable', 'FROM ghcr.io/bojectify/boject-cms:${CMS_TAG}'],
    ['a comment', '# FROM ghcr.io/bojectify/boject-cms:0.0.3'],
  ])('ignores %s', (_n, line) => {
    expect(findFromLines(`${line}\n`, ref)).toEqual([]);
  });

  it('scaffold header comment is not matched', () => {
    const m = findFromLines(renderDockerfile({ imageTag: ref }), ref);
    expect(m).toHaveLength(1);
    expect(m[0].text).toBe(`FROM ${ref}`);
  });

  it('dev registry ref', () => {
    const m = findFromLines(
      'FROM localhost:5555/boject/cms:0.0.1-rc.1',
      'localhost:5555/boject/cms:0.0.1-rc.2'
    );
    expect(m).toHaveLength(1);
    expect(m[0].tag).toBe('0.0.1-rc.1');
  });
});

describe('rewriteFromTags', () => {
  it('rewrites the tag, keeps the rest', () => {
    expect(
      rewriteFromTags(
        'FROM --platform=linux/amd64 ghcr.io/bojectify/boject-cms:0.0.3 AS base',
        ref,
        '0.0.4'
      )
    ).toBe(
      'FROM --platform=linux/amd64 ghcr.io/bojectify/boject-cms:0.0.4 AS base'
    );
  });

  it('appends a tag when untagged', () => {
    expect(
      rewriteFromTags('FROM ghcr.io/bojectify/boject-cms\n', ref, '0.0.4')
    ).toBe('FROM ghcr.io/bojectify/boject-cms:0.0.4\n');
  });

  it('leaves other lines and other images untouched', () => {
    const before = `# FROM ${ref}\nFROM node:24 AS build\nRUN x\nFROM ${ref}\nCOPY a b\nFROM ghcr.io/bojectify/boject-cms@sha256:abc\n`;
    const after = `# FROM ${ref}\nFROM node:24 AS build\nRUN x\nFROM ghcr.io/bojectify/boject-cms:0.0.4\nCOPY a b\nFROM ghcr.io/bojectify/boject-cms@sha256:abc\n`;
    expect(rewriteFromTags(before, ref, '0.0.4')).toBe(after);
  });

  it('keeps a tab separator and trailing whitespace byte-for-byte', () => {
    expect(
      rewriteFromTags(
        'FROM\tghcr.io/bojectify/boject-cms:0.0.3 \t\n',
        ref,
        '0.0.4'
      )
    ).toBe('FROM\tghcr.io/bojectify/boject-cms:0.0.4 \t\n');
  });

  it('keeps CRLF', () => {
    expect(
      rewriteFromTags(
        'FROM ghcr.io/bojectify/boject-cms:0.0.3\r\nCOPY a b\r\n',
        ref,
        '0.0.4'
      )
    ).toBe('FROM ghcr.io/bojectify/boject-cms:0.0.4\r\nCOPY a b\r\n');
  });
});

describe('readDockerfile / writeDockerfile', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dockerfile-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('returns null for a missing file', async () => {
    expect(await readDockerfile(root)).toBeNull();
  });

  it('returns the content of a present file', async () => {
    await writeFile(join(root, 'Dockerfile'), 'FROM x\n');
    expect(await readDockerfile(root)).toBe('FROM x\n');
  });

  it('round-trips through writeDockerfile', async () => {
    await writeDockerfile(root, 'FROM y\n');
    expect(await readDockerfile(root)).toBe('FROM y\n');
  });
});
