import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  findPins,
  isPinManaged,
  OFFICIAL_IMAGE,
  PIN_FILES,
  readPinFile,
  rewritePins,
  writePinFile,
} from '../../src/cliPin.js';

const pkg = {
  name: 'site',
  description: 'uses @boject/cli@9.9.9',
  scripts: {
    boject: 'pnpm dlx @boject/cli@0.0.3',
    x: 'npx @boject/cli@0.0.1-rc.2 doctor',
    up: 'npx @boject/cli@latest upgrade',
    r: 'npx @boject/cli@^0.0.3',
    b: 'npx @boject/cli',
  },
};

const mcp = {
  mcpServers: {
    boject: { command: 'npx', args: ['-y', '@boject/cli@0.0.3', 'mcp'] },
  },
};

describe('constants', () => {
  it('exposes the official image and pin files', () => {
    expect(OFFICIAL_IMAGE).toBe('ghcr.io/bojectify/boject-cms');
    expect(PIN_FILES).toEqual(['package.json', '.mcp.json']);
  });
});

describe('isPinManaged', () => {
  it.each([
    ['ghcr.io/bojectify/boject-cms:0.0.3', true],
    ['ghcr.io/bojectify/boject-cms', true],
    ['localhost:5555/boject/cms:dev', false],
    ['acme/site:1.3.0', false],
  ])('%s -> %s', (ref, expected) => {
    expect(isPinManaged(ref)).toBe(expected);
  });
});

describe('findPins', () => {
  it('finds exact pins in package.json scripts only', () => {
    expect(findPins('package.json', JSON.stringify(pkg, null, 2))).toEqual([
      '0.0.3',
      '0.0.1-rc.2',
    ]);
  });

  it('finds pins in .mcp.json args', () => {
    expect(findPins('.mcp.json', JSON.stringify(mcp, null, 2))).toEqual([
      '0.0.3',
    ]);
  });

  it('de-duplicates, keeping first-appearance order', () => {
    const text = JSON.stringify({
      scripts: {
        a: '@boject/cli@0.0.2',
        b: '@boject/cli@0.0.2 @boject/cli@0.0.1',
      },
    });
    expect(findPins('package.json', text)).toEqual(['0.0.2', '0.0.1']);
  });

  it('finds no pins for missing or odd-shaped containers', () => {
    expect(findPins('package.json', '{}')).toEqual([]);
    expect(findPins('package.json', '{"scripts":"@boject/cli@0.0.3"}')).toEqual(
      []
    );
    expect(findPins('package.json', '{"scripts":{"a":1}}')).toEqual([]);
    expect(findPins('.mcp.json', '{"mcpServers":[]}')).toEqual([]);
    expect(findPins('.mcp.json', '{"mcpServers":{"a":{"args":"x"}}}')).toEqual(
      []
    );
    expect(findPins('.mcp.json', '{"mcpServers":{"a":null}}')).toEqual([]);
    expect(findPins('.mcp.json', 'null')).toEqual([]);
  });

  it('throws SyntaxError on invalid JSON', () => {
    expect(() => findPins('package.json', '{ nope')).toThrow(SyntaxError);
  });
});

describe('rewritePins', () => {
  // The `description` text is bumped on purpose: rewrite is whole-text, and
  // findPins alone decides whether a file is touched.
  it('replaces only pin versions, preserving all other bytes', () => {
    const input = JSON.stringify(pkg, null, 4).replace(/\n/g, '\r\n');
    const expected = input
      .replace('@boject/cli@0.0.3"', '@boject/cli@0.0.4"')
      .replace('@boject/cli@0.0.1-rc.2 ', '@boject/cli@0.0.4 ')
      .replace('@boject/cli@9.9.9', '@boject/cli@0.0.4');
    const out = rewritePins(input, '0.0.4');
    expect(out).toBe(expected);
    expect(out).toContain('@boject/cli@latest upgrade');
    expect(out).toContain('@boject/cli@^0.0.3');
    expect(out).toContain('"npx @boject/cli"');
    expect(out).toContain('\r\n');
  });

  it('writes the version literally, with no $ expansion', () => {
    expect(rewritePins('@boject/cli@0.0.3', '1.0.0-a$&b')).toBe(
      '@boject/cli@1.0.0-a$&b'
    );
  });

  it('does not match a partial longer version', () => {
    expect(rewritePins('@boject/cli@0.0.3.1', '0.0.4')).toBe(
      '@boject/cli@0.0.3.1'
    );
  });
});

describe('readPinFile / writePinFile', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'cliPin-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('returns null for a missing file', async () => {
    expect(await readPinFile(root, 'package.json')).toBeNull();
  });

  it('reads content and pins', async () => {
    const content = JSON.stringify(pkg);
    await writeFile(join(root, 'package.json'), content);
    expect(await readPinFile(root, 'package.json')).toEqual({
      file: 'package.json',
      content,
      pins: ['0.0.3', '0.0.1-rc.2'],
    });
  });

  it('rethrows non-ENOENT read errors', async () => {
    await mkdir(join(root, 'package.json'));
    await expect(readPinFile(root, 'package.json')).rejects.toThrow();
  });

  it('rethrows parse errors', async () => {
    await writeFile(join(root, '.mcp.json'), '{ nope');
    await expect(readPinFile(root, '.mcp.json')).rejects.toThrow(SyntaxError);
  });

  it('writePinFile writes the content', async () => {
    await writePinFile(root, '.mcp.json', '{}');
    expect((await readPinFile(root, '.mcp.json'))?.content).toBe('{}');
  });
});
