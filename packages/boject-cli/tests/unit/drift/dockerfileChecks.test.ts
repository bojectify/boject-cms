import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DOCKERIGNORE,
  renderDockerfile,
} from '../../../../create-boject-cms/src/templates/dockerfile.js';
import {
  deployDockerfile,
  dockerfileFromTag,
  dockerignoreMissing,
} from '../../../src/drift/checks/dockerfile.js';
import { createDriftContext } from '../../../src/drift/context.js';
import {
  DOCKERIGNORE_SNIPPET,
  renderDockerfileSnippet,
} from '../../../src/drift/scaffoldSnippets.js';

const COMPOSE_REF = 'ghcr.io/bojectify/boject-cms:0.0.3';
const TARGET_REF = 'ghcr.io/bojectify/boject-cms:0.0.4';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'boject-drift-df-'));
  await writeFile(
    join(root, 'docker-compose.yml'),
    `services:\n  cms:\n    image: ${COMPOSE_REF}\n`
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const ctxFor = (imageRef: string | null = COMPOSE_REF) =>
  createDriftContext({ root, version: null, shellEnv: {}, imageRef });
const write = (name: string, text: string) => writeFile(join(root, name), text);

describe('metadata', () => {
  it('has the expected ids, severities and appliesFrom', () => {
    expect([deployDockerfile, dockerignoreMissing, dockerfileFromTag]).toEqual([
      expect.objectContaining({
        id: 'deploy-dockerfile',
        severity: 'advice',
        appliesFrom: null,
      }),
      expect.objectContaining({
        id: 'dockerignore-missing',
        severity: 'warning',
        appliesFrom: null,
      }),
      expect.objectContaining({
        id: 'dockerfile-from-tag',
        severity: 'warning',
        appliesFrom: null,
      }),
    ]);
  });
});

describe('deployDockerfile', () => {
  it('suggests both files, using imageRef rather than compose', async () => {
    const out = await deployDockerfile.run(await ctxFor(TARGET_REF));
    expect(out).toMatchObject({
      notesVersion: '0.0.4',
      snippets: [
        { file: 'Dockerfile', text: renderDockerfileSnippet(TARGET_REF) },
        { file: '.dockerignore', text: DOCKERIGNORE_SNIPPET },
      ],
    });
    expect(JSON.stringify(out)).toContain('.env');
  });

  it('only suggests the Dockerfile when .dockerignore exists', async () => {
    await write('.dockerignore', DOCKERIGNORE);
    const out = await deployDockerfile.run(await ctxFor(TARGET_REF));
    expect(out).toMatchObject({
      snippets: [{ file: 'Dockerfile' }],
    });
    expect((out as { snippets: unknown[] }).snippets).toHaveLength(1);
  });

  it('null when a Dockerfile exists', async () => {
    await write('Dockerfile', renderDockerfile({ imageTag: COMPOSE_REF }));
    expect(await deployDockerfile.run(await ctxFor())).toBeNull();
  });

  it('skipped without an imageRef', async () => {
    const out = await deployDockerfile.run(await ctxFor(null));
    expect(out).toHaveProperty('skipped');
  });
});

describe('dockerignoreMissing', () => {
  it('flags a Dockerfile without .dockerignore', async () => {
    await write('Dockerfile', renderDockerfile({ imageTag: COMPOSE_REF }));
    const out = await dockerignoreMissing.run(await ctxFor());
    expect(out).toMatchObject({
      notesVersion: '0.0.4',
      snippets: [{ file: '.dockerignore', text: DOCKERIGNORE_SNIPPET }],
    });
    expect(JSON.stringify(out)).toContain('.env');
  });

  it('null when both exist', async () => {
    await write('Dockerfile', renderDockerfile({ imageTag: COMPOSE_REF }));
    await write('.dockerignore', DOCKERIGNORE);
    expect(await dockerignoreMissing.run(await ctxFor())).toBeNull();
  });

  it('null without a Dockerfile', async () => {
    expect(await dockerignoreMissing.run(await ctxFor())).toBeNull();
  });
});

describe('dockerfileFromTag', () => {
  it('flags a stale FROM tag, naming both tags', async () => {
    await write(
      'Dockerfile',
      renderDockerfile({ imageTag: 'ghcr.io/bojectify/boject-cms:0.0.2' })
    );
    const out = await dockerfileFromTag.run(await ctxFor(TARGET_REF));
    expect(out).toMatchObject({
      notesVersion: '0.0.4',
      snippets: [{ file: 'Dockerfile', text: `FROM ${TARGET_REF}` }],
    });
    const detail = (out as { detail: string[] }).detail.join('\n');
    expect(detail).toContain('0.0.2');
    expect(detail).toContain('0.0.3');
    // Appending a second FROM would ship the bare CMS image (#523).
    expect(detail).toContain('Replace');
    expect(detail).toContain('second `FROM`');
  });

  it('null when FROM matches compose, even if imageRef is the target', async () => {
    await write('Dockerfile', renderDockerfile({ imageTag: COMPOSE_REF }));
    expect(await dockerfileFromTag.run(await ctxFor(TARGET_REF))).toBeNull();
  });

  it('flags an untagged FROM as (no tag)', async () => {
    await write('Dockerfile', 'FROM ghcr.io/bojectify/boject-cms\n');
    const out = await dockerfileFromTag.run(await ctxFor());
    expect((out as { detail: string[] }).detail.join('\n')).toContain(
      '(no tag)'
    );
  });

  it('skipped when no FROM line is ours', async () => {
    await write('Dockerfile', 'FROM node:24\n');
    expect(await dockerfileFromTag.run(await ctxFor())).toEqual({
      skipped:
        "Dockerfile doesn't build FROM ghcr.io/bojectify/boject-cms with a plain tag",
    });
  });

  it('null without a Dockerfile', async () => {
    expect(await dockerfileFromTag.run(await ctxFor())).toBeNull();
  });

  it('one finding naming both tags when two FROM lines are stale', async () => {
    await write(
      'Dockerfile',
      'FROM ghcr.io/bojectify/boject-cms:0.0.1 AS a\nFROM ghcr.io/bojectify/boject-cms:0.0.2\n'
    );
    const out = (await dockerfileFromTag.run(await ctxFor())) as {
      detail: string[];
    };
    expect(out.detail[0]).toBe(
      'Dockerfile FROM is 0.0.1, 0.0.2, but docker-compose.yml is 0.0.3.'
    );
  });

  it('skipped without compose', async () => {
    await rm(join(root, 'docker-compose.yml'));
    await write('Dockerfile', renderDockerfile({ imageTag: COMPOSE_REF }));
    expect(await dockerfileFromTag.run(await ctxFor())).toHaveProperty(
      'skipped'
    );
  });
});

describe('unreadable Dockerfile', () => {
  it.each([
    ['deploy-dockerfile', deployDockerfile],
    ['dockerignore-missing', dockerignoreMissing],
    ['dockerfile-from-tag', dockerfileFromTag],
  ])('%s is skipped', async (_id, check) => {
    await mkdir(join(root, 'Dockerfile'));
    const out = await check.run(await ctxFor());
    expect(out).toEqual({
      skipped: expect.stringMatching(/^Dockerfile unreadable: .+/),
    });
  });
});

describe('shared skip preconditions', () => {
  const checks = [deployDockerfile, dockerignoreMissing, dockerfileFromTag];
  const conditions: Array<[string, () => Promise<unknown>]> = [
    [
      'no docker-compose.yml',
      async () => {
        await rm(join(root, 'docker-compose.yml'));
        return ctxFor();
      },
    ],
    [
      'compose without a cms image',
      async () => {
        await write('docker-compose.yml', 'services:\n  cms: {}\n');
        return ctxFor();
      },
    ],
    ['imageRef null', () => ctxFor(null)],
  ];

  for (const check of checks) {
    it.each(conditions)(`${check.id} skips: %s`, async (_name, setup) => {
      await write('Dockerfile', renderDockerfile({ imageTag: COMPOSE_REF }));
      const ctx = (await setup()) as Awaited<ReturnType<typeof ctxFor>>;
      expect(await check.run(ctx)).toHaveProperty('skipped');
    });
  }
});
