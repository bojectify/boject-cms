import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cliPinVersion, cliScript } from '../../../src/drift/checks/cliPin.js';
import { createDriftContext } from '../../../src/drift/context.js';

const COMPOSE_REF = 'ghcr.io/bojectify/boject-cms:0.0.3';
const TARGET_REF = 'ghcr.io/bojectify/boject-cms:0.0.4';
const PNPM_UA = 'pnpm/9.15.0 npm/? node/v22.0.0 darwin arm64';

let root: string;

async function writeCompose(ref: string | null) {
  await writeFile(
    join(root, 'docker-compose.yml'),
    ref === null
      ? 'services:\n  cms: {}\n'
      : `services:\n  cms:\n    image: ${ref}\n`
  );
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'boject-drift-pin-'));
  await writeCompose(COMPOSE_REF);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const ctxFor = (
  imageRef: string | null = COMPOSE_REF,
  userAgent: string | undefined = PNPM_UA
) =>
  createDriftContext({
    root,
    version: null,
    shellEnv: { npm_config_user_agent: userAgent },
    imageRef,
  });
const pkg = (scripts: Record<string, string>) =>
  writeFile(join(root, 'package.json'), JSON.stringify({ scripts }));
const mcp = (arg: string) =>
  writeFile(
    join(root, '.mcp.json'),
    JSON.stringify({
      mcpServers: { boject: { command: 'npx', args: ['-y', arg, 'mcp'] } },
    })
  );

describe('metadata', () => {
  it('has the expected ids, severities and appliesFrom', () => {
    expect([cliScript, cliPinVersion]).toEqual([
      expect.objectContaining({
        id: 'cli-script',
        severity: 'advice',
        appliesFrom: null,
      }),
      expect.objectContaining({
        id: 'cli-pin-version',
        severity: 'advice',
        appliesFrom: null,
      }),
    ]);
  });
});

const NOT_OFFICIAL =
  'CLI pin not managed: example.com/me/cms is not the official boject-cms image';

describe.each([
  ['cliScript', cliScript],
  ['cliPinVersion', cliPinVersion],
])('%s skips', (_name, check) => {
  it('without a package.json', async () => {
    expect(await check.run(await ctxFor())).toEqual({
      skipped: expect.stringContaining('package.json'),
    });
  });

  it('on invalid package.json', async () => {
    await writeFile(join(root, 'package.json'), '{nope');
    const out = await check.run(await ctxFor());
    expect(out).toEqual({
      skipped: expect.stringMatching(/^package\.json unreadable:/),
    });
  });

  it('without a compose image', async () => {
    await pkg({});
    await writeCompose(null);
    const out = await check.run(await ctxFor(null));
    expect(out).toEqual({
      skipped: 'no services.cms.image in docker-compose.yml',
    });
  });

  it('on a non-official image', async () => {
    await pkg({});
    await writeCompose('example.com/me/cms:1.0.0');
    expect(await check.run(await ctxFor('example.com/me/cms:1.0.0'))).toEqual({
      skipped: NOT_OFFICIAL,
    });
  });

  it('on a non-semver compose tag', async () => {
    await pkg({});
    const ref = 'ghcr.io/bojectify/boject-cms:latest';
    await writeCompose(ref);
    expect(await check.run(await ctxFor(ref))).toEqual({
      skipped: 'image tag latest is not a release version',
    });
  });

  it('on an untagged official compose image', async () => {
    await pkg({});
    const ref = 'ghcr.io/bojectify/boject-cms';
    await writeCompose(ref);
    expect(await check.run(await ctxFor(ref))).toEqual({
      skipped: 'image tag (none) is not a release version',
    });
  });
});

describe('cliScript', () => {
  it('fires without a pin, snippet from imageRef and the detected pm', async () => {
    await pkg({ start: 'docker compose up -d' });
    const out = await cliScript.run(await ctxFor(TARGET_REF));
    expect(out).toMatchObject({
      notesVersion: '0.0.4',
      snippets: [
        {
          file: 'package.json',
          text: '"boject": "pnpm dlx @boject/cli@0.0.4",',
        },
      ],
    });
    const detail = (out as { detail: string[] }).detail.join('\n');
    expect(detail).toContain('pnpm run upgrade');
    expect(detail).toContain("`pnpm upgrade` is pnpm's own update command");
  });

  it('uses npx with no user agent', async () => {
    await pkg({});
    const out = await cliScript.run(await ctxFor(TARGET_REF, ''));
    expect(out).toMatchObject({
      snippets: [
        { file: 'package.json', text: '"boject": "npx @boject/cli@0.0.4",' },
      ],
    });
  });

  it('falls back to the compose tag without an imageRef', async () => {
    await pkg({});
    const out = await cliScript.run(await ctxFor(null));
    expect(out).toMatchObject({
      snippets: [{ text: '"boject": "pnpm dlx @boject/cli@0.0.3",' }],
    });
  });

  it('skips when the target tag is not semver', async () => {
    await pkg({});
    const out = await cliScript.run(
      await ctxFor('ghcr.io/bojectify/boject-cms:latest')
    );
    expect(out).toEqual({
      skipped: 'image tag latest is not a release version',
    });
  });

  it('returns null when a pin exists', async () => {
    await pkg({ boject: 'npx @boject/cli@0.0.3' });
    expect(await cliScript.run(await ctxFor())).toBeNull();
  });
});

describe('cliPinVersion', () => {
  it('fires when the package.json pin differs from compose', async () => {
    await pkg({ boject: 'npx @boject/cli@0.0.2' });
    const out = await cliPinVersion.run(await ctxFor(TARGET_REF));
    expect(out).toMatchObject({ notesVersion: '0.0.4', snippets: [] });
    const detail = (out as { detail: string[] }).detail.join('\n');
    expect(detail).toContain('package.json');
    expect(detail).toContain('0.0.2');
    expect(detail).toContain('docker-compose.yml');
    expect(detail).toContain('0.0.3');
    expect(detail).toContain('boject upgrade');
    expect(detail).not.toContain('0.0.4');
  });

  it('skips with the reason when .mcp.json is invalid JSON', async () => {
    await pkg({ boject: 'npx @boject/cli@0.0.3' });
    await writeFile(join(root, '.mcp.json'), '{nope');
    expect(await cliPinVersion.run(await ctxFor())).toEqual({
      skipped: expect.stringMatching(/^\.mcp\.json unreadable:/),
    });
  });

  it('fires on a .mcp.json-only mismatch and names it', async () => {
    await pkg({ boject: 'npx @boject/cli@0.0.3' });
    await mcp('@boject/cli@0.0.2');
    const out = await cliPinVersion.run(await ctxFor());
    const detail = (out as { detail: string[] }).detail.join('\n');
    expect(detail).toContain('.mcp.json pins @boject/cli@0.0.2');
    expect(detail).not.toContain('package.json pins');
  });

  it('lists a version once when a file pins it in several scripts', async () => {
    await pkg({
      boject: 'npx @boject/cli@0.0.2',
      doctor: 'npx @boject/cli@0.0.2 doctor',
    });
    const out = await cliPinVersion.run(await ctxFor());
    const detail = (out as { detail: string[] }).detail.join('\n');
    expect(detail).toContain('package.json pins @boject/cli@0.0.2, but');
  });

  it('lists only the stale pins of a file', async () => {
    await pkg({
      boject: 'npx @boject/cli@0.0.2',
      doctor: 'npx @boject/cli@0.0.3 doctor',
    });
    const out = await cliPinVersion.run(await ctxFor());
    const detail = (out as { detail: string[] }).detail.join('\n');
    expect(detail).toContain('package.json pins @boject/cli@0.0.2, but');
    expect(detail).not.toContain('@boject/cli@0.0.2, @boject/cli@0.0.3');
    expect(detail).not.toContain('pins @boject/cli@0.0.3');
  });

  it('says what to set and that the next upgrade moves the pins', async () => {
    await pkg({ boject: 'npx @boject/cli@0.0.2' });
    const out = await cliPinVersion.run(await ctxFor());
    const lines = (out as { detail: string[] }).detail;
    expect(lines).toContain('Set it to @boject/cli@0.0.3 to match now.');
    expect(lines.join('\n')).toContain(
      'The next `boject upgrade` moves the pins along with the image.'
    );
  });

  it('returns null when every pin equals compose', async () => {
    await pkg({ boject: 'npx @boject/cli@0.0.3' });
    await mcp('@boject/cli@0.0.3');
    expect(await cliPinVersion.run(await ctxFor())).toBeNull();
  });

  it('returns null with no pins at all', async () => {
    await pkg({});
    expect(await cliPinVersion.run(await ctxFor())).toBeNull();
  });

  it('names both files in one finding', async () => {
    await pkg({ boject: 'npx @boject/cli@0.0.2' });
    await mcp('@boject/cli@0.0.1');
    const out = await cliPinVersion.run(await ctxFor());
    const detail = (out as { detail: string[] }).detail.join('\n');
    expect(detail).toContain('package.json');
    expect(detail).toContain('.mcp.json');
    expect(detail).toContain('0.0.2');
    expect(detail).toContain('0.0.1');
  });
});
