import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crossesInto, runUpgrade } from '../../src/commands/upgrade.js';

vi.mock('../../src/registry.js', async () => {
  const actual = await vi.importActual<typeof import('../../src/registry.js')>(
    '../../src/registry.js'
  );
  return {
    ...actual,
    listTags: vi.fn(),
  };
});

vi.mock('../../src/dockerfile.js', async () => {
  const actual = await vi.importActual<
    typeof import('../../src/dockerfile.js')
  >('../../src/dockerfile.js');
  return {
    ...actual,
    writeDockerfile: vi.fn(actual.writeDockerfile),
  };
});

vi.mock('../../src/npmRegistry.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../src/npmRegistry.js')>();
  return { ...actual, cliVersionOnNpm: vi.fn() };
});

vi.mock('../../src/cliPin.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/cliPin.js')>();
  return { ...actual, writePinFile: vi.fn(actual.writePinFile) };
});

vi.mock('../../src/health.js', () => ({
  pollHealth: vi.fn(),
}));

import { listTags } from '../../src/registry.js';
import { pollHealth } from '../../src/health.js';
import * as dockerfileModule from '../../src/dockerfile.js';
import { cliVersionOnNpm } from '../../src/npmRegistry.js';
import * as cliPinModule from '../../src/cliPin.js';

const FIXTURE = `services:
  cms:
    image: ghcr.io/bojectify/boject-cms:1.0.0
  db:
    image: postgres:17
`;

let workDir: string;
const calls: Array<{ cmd: string; args: string[] }> = [];
const runner = {
  run: vi.fn(async (cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    return { status: 0 };
  }),
};

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'boject-upgrade-'));
  await writeFile(join(workDir, 'docker-compose.yml'), FIXTURE);
  calls.length = 0;
  runner.run.mockClear();
  vi.mocked(listTags).mockReset();
  vi.mocked(pollHealth).mockReset();
  const actualDockerfile = await vi.importActual<
    typeof import('../../src/dockerfile.js')
  >('../../src/dockerfile.js');
  vi.mocked(dockerfileModule.writeDockerfile)
    .mockReset()
    .mockImplementation(actualDockerfile.writeDockerfile);
  vi.mocked(cliVersionOnNpm).mockReset().mockResolvedValue({ available: true });
  const actualPin = await vi.importActual<typeof import('../../src/cliPin.js')>(
    '../../src/cliPin.js'
  );
  vi.mocked(cliPinModule.writePinFile)
    .mockReset()
    .mockImplementation(actualPin.writePinFile);
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe('runUpgrade', () => {
  it('applies the upgrade: rewrite + pull + up + health poll', async () => {
    vi.mocked(listTags).mockResolvedValueOnce(['1.0.0', '1.1.0', 'latest']);
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { exitCode, message } = await runUpgrade({
      cwd: workDir,
      runner,
      stdout: () => {},
      stderr: () => {},
    });
    expect(exitCode).toBe(0);
    expect(message).toContain('Upgraded 1.0.0 → 1.1.0');
    const out = await readFile(join(workDir, 'docker-compose.yml'), 'utf8');
    expect(out).toContain('image: ghcr.io/bojectify/boject-cms:1.1.0');
    expect(calls).toEqual([
      { cmd: 'docker', args: ['compose', 'pull', 'cms'] },
      { cmd: 'docker', args: ['compose', 'up', '-d'] },
    ]);
    expect(vi.mocked(pollHealth)).toHaveBeenCalledOnce();
  });

  it('exits 0 with "Already on" when the latest semver matches current', async () => {
    vi.mocked(listTags).mockResolvedValueOnce(['0.9.0', '1.0.0']);
    const { exitCode, message } = await runUpgrade({
      cwd: workDir,
      runner,
      stdout: () => {},
      stderr: () => {},
    });
    expect(exitCode).toBe(0);
    expect(message).toContain('Already on 1.0.0');
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('--dry-run prints the diff and leaves the file untouched', async () => {
    vi.mocked(listTags).mockResolvedValueOnce(['1.0.0', '1.2.0']);
    const { exitCode, message } = await runUpgrade({
      cwd: workDir,
      runner,
      flags: { dryRun: true },
      stdout: () => {},
      stderr: () => {},
    });
    expect(exitCode).toBe(0);
    expect(message).toContain('- image: bojectify/boject-cms:1.0.0');
    expect(message).toContain('+ image: bojectify/boject-cms:1.2.0');
    const out = await readFile(join(workDir, 'docker-compose.yml'), 'utf8');
    expect(out).toContain('image: ghcr.io/bojectify/boject-cms:1.0.0');
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('--check exits 1 with "Update available" when an upgrade exists', async () => {
    vi.mocked(listTags).mockResolvedValueOnce(['1.0.0', '1.2.0']);
    const { exitCode, message } = await runUpgrade({
      cwd: workDir,
      runner,
      flags: { check: true },
      stdout: () => {},
      stderr: () => {},
    });
    expect(exitCode).toBe(1);
    expect(message).toContain('Update available: 1.0.0 → 1.2.0');
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('--check exits 0 with "Up to date" when no upgrade exists', async () => {
    vi.mocked(listTags).mockResolvedValueOnce(['0.9.0', '1.0.0']);
    const { exitCode, message } = await runUpgrade({
      cwd: workDir,
      runner,
      flags: { check: true },
      stdout: () => {},
      stderr: () => {},
    });
    expect(exitCode).toBe(0);
    expect(message).toContain('Up to date: 1.0.0');
  });

  it('--to <version> bypasses tag discovery', async () => {
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { exitCode, message } = await runUpgrade({
      cwd: workDir,
      runner,
      flags: { to: '0.5.0' },
      stdout: () => {},
      stderr: () => {},
    });
    expect(vi.mocked(listTags)).not.toHaveBeenCalled();
    expect(exitCode).toBe(0);
    expect(message).toContain('Upgraded 1.0.0 → 0.5.0');
  });

  it('exits 1 when tag discovery yields no semver tags and no --to is given', async () => {
    vi.mocked(listTags).mockResolvedValueOnce(['latest', 'dev']);
    const { exitCode, message } = await runUpgrade({
      cwd: workDir,
      runner,
      stdout: () => {},
      stderr: () => {},
    });
    expect(exitCode).toBe(1);
    expect(message).toMatch(/no semver tags/i);
  });

  describe('health check URL (#503)', () => {
    async function writeConfig(cmsUrl: string): Promise<void> {
      await writeFile(
        join(workDir, '.boject.config.json'),
        JSON.stringify({
          cms: { url: cmsUrl },
          schema: { path: 'content-types/schema.boject.json' },
        })
      );
    }

    async function upgrade(
      flags: { url?: string } = {},
      stderr: (line: string) => void = () => {}
    ) {
      return runUpgrade({
        cwd: workDir,
        runner,
        flags: { to: '1.1.0', ...flags },
        // Matches the target, so the CLI version warning (#522) stays out of
        // these stderr assertions.
        cliVersion: '1.1.0',
        stdout: () => {},
        stderr,
      });
    }

    it('polls cms.url from .boject.config.json (non-default port)', async () => {
      await writeConfig('http://localhost:4100');
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { exitCode } = await upgrade();
      expect(exitCode).toBe(0);
      expect(vi.mocked(pollHealth)).toHaveBeenCalledWith(
        'http://localhost:4100/api/health',
        expect.anything()
      );
    });

    it('strips a trailing slash from cms.url', async () => {
      await writeConfig('http://localhost:4100/');
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      await upgrade();
      expect(vi.mocked(pollHealth)).toHaveBeenCalledWith(
        'http://localhost:4100/api/health',
        expect.anything()
      );
    });

    it('--url overrides cms.url', async () => {
      await writeConfig('http://localhost:4100');
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      await upgrade({ url: 'http://cms.internal:8080' });
      expect(vi.mocked(pollHealth)).toHaveBeenCalledWith(
        'http://cms.internal:8080/api/health',
        expect.anything()
      );
    });

    it('falls back to http://localhost:4000 when there is no config file', async () => {
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const stderr = vi.fn();
      await upgrade({}, stderr);
      expect(vi.mocked(pollHealth)).toHaveBeenCalledWith(
        'http://localhost:4000/api/health',
        expect.anything()
      );
      expect(stderr).not.toHaveBeenCalled();
    });

    it('warns and falls back to the default when the config is invalid', async () => {
      await writeFile(join(workDir, '.boject.config.json'), '{ not json');
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const stderr = vi.fn();
      const { exitCode } = await upgrade({}, stderr);
      expect(exitCode).toBe(0);
      expect(vi.mocked(pollHealth)).toHaveBeenCalledWith(
        'http://localhost:4000/api/health',
        expect.anything()
      );
      expect(stderr).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Warning: .*\.boject\.config\.json.*localhost:4000/
        )
      );
    });

    it('reports a health-check failure after a successful restart as such', async () => {
      await writeConfig('http://localhost:4100');
      vi.mocked(pollHealth).mockRejectedValueOnce(
        new Error(
          'Health check at http://localhost:4100/api/health timed out after 120000ms'
        )
      );
      const { exitCode, message } = await upgrade();
      expect(exitCode).toBe(1);
      expect(message).toContain('1.0.0 → 1.1.0');
      expect(message).toMatch(/restarted/i);
      expect(message).toContain('http://localhost:4100/api/health');
      expect(message).toContain('docker compose logs cms');
      const out = await readFile(join(workDir, 'docker-compose.yml'), 'utf8');
      expect(out).toContain('image: ghcr.io/bojectify/boject-cms:1.1.0');
    });
  });

  describe('drift pre-flight (#445)', () => {
    const fixtureAt = (tag: string) =>
      FIXTURE.replace('boject-cms:1.0.0', `boject-cms:${tag}`);
    const composePath = () => join(workDir, 'docker-compose.yml');

    async function setup(tag: string) {
      await writeFile(composePath(), fixtureAt(tag));
      await writeFile(
        join(workDir, '.env'),
        'DATABASE_URL=postgres://u:p@localhost/db\n'
      );
      return readFile(composePath(), 'utf8');
    }

    function upgrade(
      flags: Parameters<typeof runUpgrade>[0]['flags'],
      isGitIgnored: () => Promise<boolean> = async () => true
    ) {
      const lines: string[] = [];
      const result = runUpgrade({
        cwd: workDir,
        runner,
        flags,
        shellEnv: {},
        isGitIgnored,
        stdout: (l) => lines.push(l),
        stderr: () => {},
      });
      return result.then((r) => ({ ...r, lines }));
    }

    it('blocks when crossing into a required check', async () => {
      const before = await setup('0.0.1-rc.1');
      const { exitCode, message, lines } = await upgrade({ to: '0.0.3' });
      expect(exitCode).toBe(1);
      expect(message).toContain('not applied');
      expect(lines.join('\n')).toContain('search-and-cache-services');
      expect(await readFile(composePath(), 'utf8')).toBe(before);
      expect(runner.run).not.toHaveBeenCalled();
    });

    it('still shows the CLI version warning when the pre-flight blocks (#522)', async () => {
      await setup('0.0.1-rc.1');
      const stderr = vi.fn();
      const { exitCode, message } = await runUpgrade({
        cwd: workDir,
        runner,
        flags: { to: '0.0.3' },
        cliVersion: '0.0.1',
        shellEnv: {},
        isGitIgnored: async () => true,
        stdout: () => {},
        stderr,
      });
      expect(exitCode).toBe(1);
      expect(message).toContain('not applied');
      expect(stderr).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Warning: this CLI is 0\.0\.1 but the target CMS version is 0\.0\.3\./
        )
      );
    });

    it('--force proceeds past a blocking finding', async () => {
      await setup('0.0.1-rc.1');
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { exitCode } = await upgrade({ to: '0.0.3', force: true });
      expect(exitCode).toBe(0);
      expect(await readFile(composePath(), 'utf8')).toContain(
        'boject-cms:0.0.3'
      );
    });

    it('already past appliesFrom: required downgrades to warning, upgrade proceeds', async () => {
      await setup('0.0.2');
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { exitCode, lines } = await upgrade({ to: '0.0.3' });
      expect(exitCode).toBe(0);
      expect(lines.join('\n')).toContain(
        '! warning   search-and-cache-services'
      );
    });

    it('non-semver current tag blocks on required', async () => {
      await setup('latest');
      const { exitCode, message } = await upgrade({ to: '0.0.3' });
      expect(exitCode).toBe(1);
      expect(message).toContain('not applied');
    });

    it("advice doesn't block", async () => {
      await writeFile(composePath(), fixtureAt('0.0.2'));
      await writeFile(
        join(workDir, '.env'),
        'DATABASE_URL=x\nMEILI_MASTER_KEY=k\nMEILI_URL=http://m\nREDIS_URL=redis://r\n'
      );
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { exitCode, lines } = await upgrade(
        { to: '0.0.3' },
        async () => false
      );
      expect(exitCode).toBe(0);
      expect(lines.join('\n')).toContain('· advice    env-local-gitignored');
    });

    it('--dry-run prints findings and the diff; exit 1 when blocking', async () => {
      const before = await setup('0.0.1-rc.1');
      const { exitCode, message, lines } = await upgrade({
        to: '0.0.3',
        dryRun: true,
      });
      expect(exitCode).toBe(1);
      expect(lines.join('\n')).toContain('search-and-cache-services');
      expect(message).toContain('+ image: bojectify/boject-cms:0.0.3');
      expect(message).toContain(
        'A real upgrade would be blocked: 1 required change(s) above. Pass --force'
      );
      expect(await readFile(composePath(), 'utf8')).toBe(before);
    });

    it('--dry-run --force exits 0', async () => {
      await setup('0.0.1-rc.1');
      const { exitCode } = await upgrade({
        to: '0.0.3',
        dryRun: true,
        force: true,
      });
      expect(exitCode).toBe(0);
    });

    it("--check doesn't run drift checks", async () => {
      await setup('0.0.1-rc.1');
      const { exitCode, lines } = await upgrade({ to: '0.0.3', check: true });
      expect(exitCode).toBe(1);
      expect(lines).toEqual([]);
    });
  });

  describe('CLI version warning (#522)', () => {
    const WARN = /^Warning: this CLI is .* but the target CMS version is /;

    async function upgrade(
      flags: Parameters<typeof runUpgrade>[0]['flags'],
      cliVersion: string
    ) {
      const stdout = vi.fn();
      const stderr = vi.fn();
      const result = await runUpgrade({
        cwd: workDir,
        runner,
        flags,
        cliVersion,
        stdout,
        stderr,
      });
      const warnings = stderr.mock.calls
        .map(([line]) => String(line))
        .filter((line) => WARN.test(line));
      return { ...result, stdout, stderr, warnings };
    }

    it('warns on stderr before a real upgrade when the CLI is older', async () => {
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { exitCode, message, warnings } = await upgrade(
        { to: '1.1.0' },
        '1.0.0'
      );
      expect(exitCode).toBe(0);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('@boject/cli@1.1.0 ');
      expect(message).toBe(
        'Upgraded 1.0.0 → 1.1.0.\n' +
          'Reminder: this CLI (1.0.0) is older than the CMS (1.1.0). Update it with: pnpm add -g @boject/cli@1.1.0'
      );
    });

    it('a successful upgrade with an up-to-date CLI has no reminder', async () => {
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { message } = await upgrade({ to: '1.1.0' }, '1.1.0');
      expect(message).toBe('Upgraded 1.0.0 → 1.1.0.');
    });

    it('no warning when the CLI matches the target', async () => {
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { warnings } = await upgrade({ to: '1.1.0' }, '1.1.0');
      expect(warnings).toEqual([]);
    });

    it('without --to: no warning when the CLI matches the discovered tag', async () => {
      vi.mocked(listTags).mockResolvedValueOnce(['1.0.0', '1.1.0', 'latest']);
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { warnings } = await upgrade({}, '1.1.0');
      expect(vi.mocked(listTags)).toHaveBeenCalledOnce();
      expect(warnings).toEqual([]);
    });

    it('without --to: warns against the discovered tag when the CLI is older', async () => {
      vi.mocked(listTags).mockResolvedValueOnce(['1.0.0', '1.1.0', 'latest']);
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { warnings } = await upgrade({}, '1.0.0');
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('the target CMS version is 1.1.0.');
      expect(warnings[0]).toContain('@boject/cli@1.1.0 ');
    });

    it('--check: warning on stderr only, stdout and exit code unchanged', async () => {
      const { exitCode, message, stdout, warnings } = await upgrade(
        { check: true, to: '1.1.0' },
        '0.0.1'
      );
      expect(exitCode).toBe(1);
      expect(message).toBe('Update available: 1.0.0 → 1.1.0');
      expect(warnings).toHaveLength(1);
      expect(stdout).not.toHaveBeenCalledWith(expect.stringMatching(WARN));
    });

    it('--dry-run shows the warning', async () => {
      const { warnings } = await upgrade(
        { dryRun: true, to: '1.1.0' },
        '0.0.1'
      );
      expect(warnings).toHaveLength(1);
      const out = await readFile(join(workDir, 'docker-compose.yml'), 'utf8');
      expect(out).toBe(FIXTURE);
    });

    it('"Already on" still warns when the CLI is older', async () => {
      const { message, warnings } = await upgrade({ to: '1.0.0' }, '0.0.1');
      expect(message).toContain('Already on 1.0.0');
      expect(warnings).toHaveLength(1);
    });

    it('health-check failure repeats the mismatch and says the upgrade worked', async () => {
      vi.mocked(pollHealth).mockRejectedValueOnce(new Error('timed out'));
      const { exitCode, message } = await upgrade({ to: '1.1.0' }, '0.0.1');
      expect(exitCode).toBe(1);
      expect(message).toContain('Upgraded 1.0.0 → 1.1.0');
      expect(message).toContain(
        'Note: this CLI (0.0.1) is older than the CMS (1.1.0)'
      );
      expect(message).toContain('docker compose logs cms');
    });

    it('health-check failure with an up-to-date CLI has no note', async () => {
      vi.mocked(pollHealth).mockRejectedValueOnce(new Error('timed out'));
      const { message } = await upgrade({ to: '1.1.0' }, '1.1.0');
      expect(message).not.toContain('Note:');
    });

    it('non-semver target never warns', async () => {
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { warnings } = await upgrade({ to: 'latest' }, '0.0.1');
      expect(warnings).toEqual([]);
    });
  });

  describe('crossesInto', () => {
    it('handles null, semver, v-prefixed and non-semver tags', () => {
      expect(crossesInto(null, '0.0.1')).toBe(false);
      expect(crossesInto('0.0.3', '0.0.2')).toBe(true);
      expect(crossesInto('0.0.3', '0.0.3')).toBe(false);
      expect(crossesInto('0.0.3', 'v0.0.2')).toBe(true);
      expect(crossesInto('0.0.3', 'latest')).toBe(true);
      expect(crossesInto('0.0.1-rc.2', '0.0.1-rc.1')).toBe(true);
      expect(crossesInto('0.0.1-rc.2', '0.0.1-rc.2')).toBe(false);
      expect(crossesInto('0.0.1-rc.2', '0.0.1')).toBe(false);
    });
  });
});

describe('Dockerfile FROM (#523)', () => {
  const IMG = 'ghcr.io/bojectify/boject-cms';
  const dockerfilePath = () => join(workDir, 'Dockerfile');
  const composePath = () => join(workDir, 'docker-compose.yml');
  const dockerfileAt = (from: string) =>
    `# header\nFROM ${from}\nCOPY --chown=cms:cms content-types/ /app/content-types/\n`;

  async function run(flags: Parameters<typeof runUpgrade>[0]['flags']) {
    const out: string[] = [];
    const err: string[] = [];
    const result = await runUpgrade({
      cwd: workDir,
      runner,
      flags,
      cliVersion: flags?.to ?? '1.1.0',
      shellEnv: {},
      isGitIgnored: async () => true,
      stdout: (l) => out.push(l),
      stderr: (l) => err.push(l),
    });
    return { ...result, out: out.join('\n'), err: err.join('\n') };
  }

  it('real upgrade rewrites a matching FROM alongside compose', async () => {
    await writeFile(dockerfilePath(), dockerfileAt(`${IMG}:1.0.0`));
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { exitCode } = await run({ to: '1.1.0' });
    expect(exitCode).toBe(0);
    expect(await readFile(dockerfilePath(), 'utf8')).toBe(
      dockerfileAt(`${IMG}:1.1.0`)
    );
    expect(await readFile(composePath(), 'utf8')).toContain(`${IMG}:1.1.0`);
  });

  it('customised FROM is left alone with a note', async () => {
    const content = dockerfileAt('node:24');
    await writeFile(dockerfilePath(), content);
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: '1.1.0' });
    expect(await readFile(dockerfilePath(), 'utf8')).toBe(content);
    expect(out).toContain(
      `Dockerfile left unchanged: no FROM line uses ${IMG} with a plain tag.`
    );
  });

  it('missing Dockerfile: nothing written, no note', async () => {
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out, err, exitCode } = await run({ to: '1.1.0' });
    expect(exitCode).toBe(0);
    await expect(readFile(dockerfilePath(), 'utf8')).rejects.toThrow();
    expect(out).not.toContain('Dockerfile left unchanged');
    expect(err).not.toContain('Dockerfile left unchanged');
  });

  it('pre-existing mismatch is fixed by the upgrade', async () => {
    await writeFile(dockerfilePath(), dockerfileAt(`${IMG}:0.9.0`));
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    await run({ to: '1.1.0' });
    expect(await readFile(dockerfilePath(), 'utf8')).toBe(
      dockerfileAt(`${IMG}:1.1.0`)
    );
  });

  it('--dry-run shows the Dockerfile diff and writes nothing', async () => {
    const content = dockerfileAt(`${IMG}:1.0.0`);
    await writeFile(dockerfilePath(), content);
    const { message } = await run({ to: '1.1.0', dryRun: true });
    expect(message).toContain('--- Dockerfile (dry run)');
    expect(message).toContain(`- FROM ${IMG}:1.0.0`);
    expect(message).toContain(`+ FROM ${IMG}:1.1.0`);
    expect(await readFile(dockerfilePath(), 'utf8')).toBe(content);
    expect(await readFile(composePath(), 'utf8')).toBe(FIXTURE);
  });

  it('--check warns on a pre-existing mismatch, exit code unchanged', async () => {
    await writeFile(dockerfilePath(), dockerfileAt(`${IMG}:0.9.0`));
    const { exitCode, message, err } = await run({
      check: true,
      to: '1.1.0',
    });
    expect(exitCode).toBe(1);
    expect(message).toBe('Update available: 1.0.0 → 1.1.0');
    expect(err).toContain(
      'Warning: Dockerfile FROM is 0.9.0, but docker-compose.yml is 1.0.0.'
    );
  });

  it('--check is silent when in step', async () => {
    await writeFile(dockerfilePath(), dockerfileAt(`${IMG}:1.0.0`));
    const { err } = await run({ check: true, to: '1.1.0' });
    expect(err).not.toContain('Dockerfile');
  });

  it('"Already on" with a mismatch warns and writes nothing', async () => {
    const content = dockerfileAt(`${IMG}:0.9.0`);
    await writeFile(dockerfilePath(), content);
    const { err, message } = await run({ to: '1.0.0' });
    expect(message).toBe('Already on 1.0.0');
    expect(err).toContain(
      'Warning: Dockerfile FROM is 0.9.0, but docker-compose.yml is 1.0.0.'
    );
    expect(err).toContain(`Set it to: FROM ${IMG}:1.0.0`);
    expect(await readFile(dockerfilePath(), 'utf8')).toBe(content);
  });

  describe('blocked pre-flight', () => {
    async function blockedSetup() {
      await writeFile(
        composePath(),
        FIXTURE.replace('boject-cms:1.0.0', 'boject-cms:0.0.1-rc.1')
      );
      await writeFile(
        join(workDir, '.env'),
        'DATABASE_URL=postgres://u:p@localhost/db\n'
      );
      const content = dockerfileAt(`${IMG}:0.0.1-rc.1`);
      await writeFile(dockerfilePath(), content);
      return content;
    }

    it('leaves the Dockerfile untouched', async () => {
      const content = await blockedSetup();
      const { exitCode } = await run({ to: '0.0.3' });
      expect(exitCode).toBe(1);
      expect(await readFile(dockerfilePath(), 'utf8')).toBe(content);
    });

    it('--force rewrites the Dockerfile too', async () => {
      await blockedSetup();
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { exitCode } = await run({ to: '0.0.3', force: true });
      expect(exitCode).toBe(0);
      expect(await readFile(dockerfilePath(), 'utf8')).toBe(
        dockerfileAt(`${IMG}:0.0.3`)
      );
    });
  });

  it('Dockerfile write failure warns but the upgrade carries on', async () => {
    await writeFile(dockerfilePath(), dockerfileAt(`${IMG}:1.0.0`));
    vi.mocked(dockerfileModule.writeDockerfile).mockRejectedValueOnce(
      new Error('EACCES: permission denied')
    );
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { exitCode, err } = await run({ to: '1.1.0' });
    expect(exitCode).toBe(0);
    expect(err).toContain(
      `Warning: could not update Dockerfile (EACCES: permission denied); set its FROM to ${IMG}:1.1.0 by hand.`
    );
    expect(await readFile(composePath(), 'utf8')).toContain(`${IMG}:1.1.0`);
  });

  const UPDATED = (tag: string) =>
    `Dockerfile FROM updated to ${IMG}:${tag}; commit it with docker-compose.yml.`;

  it('prints a note when it rewrites an in-step Dockerfile', async () => {
    await writeFile(dockerfilePath(), dockerfileAt(`${IMG}:1.0.0`));
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: '1.1.0' });
    expect(out).toContain(UPDATED('1.1.0'));
  });

  it('prints a note when it rewrites a mismatched Dockerfile', async () => {
    await writeFile(dockerfilePath(), dockerfileAt(`${IMG}:0.9.0`));
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: '1.1.0' });
    expect(out).toContain(UPDATED('1.1.0'));
  });

  it('prints no update note when the write fails', async () => {
    await writeFile(dockerfilePath(), dockerfileAt(`${IMG}:1.0.0`));
    vi.mocked(dockerfileModule.writeDockerfile).mockRejectedValueOnce(
      new Error('EACCES')
    );
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: '1.1.0' });
    expect(out).not.toContain('Dockerfile FROM updated');
  });

  it('prints no update note without a Dockerfile', async () => {
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: '1.1.0' });
    expect(out).not.toContain('Dockerfile FROM updated');
  });

  it('digest-pinned FROM is left byte-identical with the plain-tag note', async () => {
    const content = dockerfileAt(`${IMG}@sha256:abc`);
    await writeFile(dockerfilePath(), content);
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: '1.1.0' });
    expect(await readFile(dockerfilePath(), 'utf8')).toBe(content);
    expect(out).toContain(
      `Dockerfile left unchanged: no FROM line uses ${IMG} with a plain tag.`
    );
  });

  it('--dry-run with a customised Dockerfile includes the note', async () => {
    await writeFile(dockerfilePath(), dockerfileAt('node:24'));
    const { message } = await run({ to: '1.1.0', dryRun: true });
    expect(message).toContain(
      `Dockerfile left unchanged: no FROM line uses ${IMG} with a plain tag.`
    );
  });

  it('a customised Dockerfile does not print the updated line', async () => {
    await writeFile(dockerfilePath(), dockerfileAt('node:24'));
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: '1.1.0' });
    expect(out).not.toContain('Dockerfile FROM updated to');
  });

  describe('unreadable Dockerfile', () => {
    const WARNING =
      /^Warning: could not read Dockerfile \(.+\); its FROM tag was not checked or updated\.$/m;

    beforeEach(async () => {
      await mkdir(dockerfilePath());
    });

    it('real upgrade still succeeds, rewrites compose and warns', async () => {
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { exitCode, err, out } = await run({ to: '1.1.0' });
      expect(exitCode).toBe(0);
      expect(await readFile(composePath(), 'utf8')).toContain(`${IMG}:1.1.0`);
      expect(err).toMatch(WARNING);
      expect(out).not.toContain('Dockerfile left unchanged');
      expect(out).not.toContain('Dockerfile FROM updated');
    });

    it('--check warns and keeps its exit code and message', async () => {
      const { exitCode, message, err } = await run({
        check: true,
        to: '1.1.0',
      });
      expect(exitCode).toBe(1);
      expect(message).toBe('Update available: 1.0.0 → 1.1.0');
      expect(err).toMatch(WARNING);
    });
  });
});

describe('CLI pin (#555)', () => {
  const IMG = 'ghcr.io/bojectify/boject-cms';
  const composePath = () => join(workDir, 'docker-compose.yml');
  const pkgPath = () => join(workDir, 'package.json');
  const mcpPath = () => join(workDir, '.mcp.json');
  const pkgAt = (v: string) =>
    `{\n  "name": "site",\n  "scripts": {\n    "boject": "pnpm dlx @boject/cli@${v}",\n    "upgrade": "pnpm dlx @boject/cli@latest upgrade"\n  }\n}\n`;
  const mcpAt = (v: string) =>
    `{\n  "mcpServers": {\n    "boject": { "command": "npx", "args": ["-y", "@boject/cli@${v}", "mcp"] }\n  }\n}\n`;

  async function setup(
    opts: { image?: string; pkg?: string | null; mcp?: string | null } = {}
  ) {
    await writeFile(
      composePath(),
      FIXTURE.replace(`${IMG}:1.0.0`, opts.image ?? `${IMG}:0.0.3`)
    );
    const pkg = opts.pkg === undefined ? pkgAt('0.0.3') : opts.pkg;
    const mcp = opts.mcp === undefined ? mcpAt('0.0.3') : opts.mcp;
    if (pkg !== null) await writeFile(pkgPath(), pkg);
    if (mcp !== null) await writeFile(mcpPath(), mcp);
  }

  async function run(flags: Parameters<typeof runUpgrade>[0]['flags']) {
    const out: string[] = [];
    const err: string[] = [];
    const result = await runUpgrade({
      cwd: workDir,
      runner,
      flags,
      cliVersion: flags?.to ?? '0.0.4',
      shellEnv: {},
      isGitIgnored: async () => true,
      stdout: (l) => out.push(l),
      stderr: (l) => err.push(l),
    });
    return { ...result, out: out.join('\n'), err: err.join('\n') };
  }

  it('real run rewrites both pins and says so', async () => {
    await setup();
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { exitCode, out } = await run({ to: '0.0.4' });
    expect(exitCode).toBe(0);
    expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.4'));
    expect(await readFile(mcpPath(), 'utf8')).toBe(mcpAt('0.0.4'));
    expect(out).toContain(
      'CLI pinned to @boject/cli@0.0.4 in package.json, .mcp.json; commit with docker-compose.yml.'
    );
    expect(cliVersionOnNpm).toHaveBeenCalledWith('0.0.4');
  });

  it('names only the files that exist', async () => {
    await setup({ mcp: null });
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: '0.0.4' });
    expect(out).toContain('in package.json;');
    expect(out).not.toContain('.mcp.json;');
  });

  it('--dry-run shows each pin diff and writes nothing', async () => {
    await setup();
    const { message } = await run({ to: '0.0.4', dryRun: true });
    expect(message).toContain('--- package.json (dry run)');
    expect(message).toContain('- "boject": "pnpm dlx @boject/cli@0.0.3",');
    expect(message).toContain('+ "boject": "pnpm dlx @boject/cli@0.0.4",');
    expect(message).toContain('--- .mcp.json (dry run)');
    expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.3'));
    expect(await readFile(mcpPath(), 'utf8')).toBe(mcpAt('0.0.3'));
  });

  describe('version not on npm', () => {
    const WARNING =
      "Warning: @boject/cli@0.0.4 isn't available on npm (HTTP 404); CLI pin left at 0.0.3. Set it by hand once it's published.";
    beforeEach(() => {
      vi.mocked(cliVersionOnNpm).mockResolvedValue({
        available: false,
        reason: 'HTTP 404',
      });
    });

    it('real run leaves the pins, warns, and still upgrades', async () => {
      await setup();
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { exitCode, err } = await run({ to: '0.0.4' });
      expect(exitCode).toBe(0);
      expect(err).toContain(WARNING);
      expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.3'));
      expect(await readFile(mcpPath(), 'utf8')).toBe(mcpAt('0.0.3'));
      expect(await readFile(composePath(), 'utf8')).toContain(`${IMG}:0.0.4`);
    });

    it('leaves out pins already at the target from the old list', async () => {
      await setup({ mcp: mcpAt('0.0.4') });
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { err } = await run({ to: '0.0.4' });
      expect(err).toContain('CLI pin left at 0.0.3.');
    });

    it('leaves out a target pin sharing a file with a stale one', async () => {
      await setup({
        pkg: pkgAt('0.0.3').replace(
          '"upgrade"',
          '"doctor": "pnpm dlx @boject/cli@0.0.4 doctor",\n    "upgrade"'
        ),
      });
      vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
      const { err } = await run({ to: '0.0.4' });
      expect(err).toContain('CLI pin left at 0.0.3.');
    });

    it('dry run carries the warning instead of the diff', async () => {
      await setup();
      const { message } = await run({ to: '0.0.4', dryRun: true });
      expect(message).toContain(WARNING);
      expect(message).not.toContain('--- package.json (dry run)');
    });
  });

  it('--to dev: no npm call, no change, says why', async () => {
    await setup();
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: 'dev' });
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
    expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.3'));
    expect(await readFile(mcpPath(), 'utf8')).toBe(mcpAt('0.0.3'));
    expect(out).toContain(
      'CLI pin left unchanged: dev is not a release version.'
    );
  });

  it('--to dev --dry-run carries the same line', async () => {
    await setup();
    const dry = await run({ to: 'dev', dryRun: true });
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
    expect(dry.message).toContain(
      'CLI pin left unchanged: dev is not a release version.'
    );
  });

  it('non-official image: silent, no npm call, no change', async () => {
    await setup({ image: 'registry.example.com/acme/site:1.3.0' });
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out, err } = await run({ to: '1.4.0' });
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
    expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.3'));
    // The drift pre-flight may now print its own cli-script / cli-pin-version
    // advice (or skip lines); assert only on upgrade's own pin messages.
    expect(out).not.toContain('CLI pinned to');
    expect(out).not.toContain('CLI pin left');
    expect(err).not.toContain('pin');
  });

  it('"Already on" warns about a stale pin and writes nothing', async () => {
    await setup({ pkg: pkgAt('0.0.2') });
    const { err, message } = await run({ to: '0.0.3' });
    expect(message).toBe('Already on 0.0.3');
    expect(err).toContain(
      'Warning: package.json pins @boject/cli@0.0.2, but docker-compose.yml is 0.0.3.'
    );
    expect(err).toContain('Set it to: @boject/cli@0.0.3');
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
    expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.2'));
  });

  it('official :latest compose, Already on: no pin warning, nothing written', async () => {
    await setup({ image: `${IMG}:latest` });
    const { err, message } = await run({ to: 'latest' });
    expect(message).toBe('Already on latest');
    expect(err).not.toContain('pins @boject/cli@');
    expect(err).not.toContain('Set it to: @boject/cli@');
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
    expect(cliPinModule.writePinFile).not.toHaveBeenCalled();
    expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.3'));
    expect(await readFile(mcpPath(), 'utf8')).toBe(mcpAt('0.0.3'));
  });

  describe('non-official compose image', () => {
    const OTHER = 'registry.example.com/acme/site:1.3.0';

    it('"Already on" prints no pin warning or Set it to', async () => {
      await setup({ image: OTHER, pkg: pkgAt('0.0.2') });
      const { err, message } = await run({ to: '1.3.0' });
      expect(message).toBe('Already on 1.3.0');
      expect(err).not.toContain('pins @boject/cli@');
      expect(err).not.toContain('Set it to: @boject/cli@');
    });

    it('--check prints no pin warning or Set it to', async () => {
      await setup({ image: OTHER, pkg: pkgAt('0.0.2') });
      const { err } = await run({ check: true, to: '1.4.0' });
      expect(err).not.toContain('pins @boject/cli@');
      expect(err).not.toContain('Set it to: @boject/cli@');
      expect(cliVersionOnNpm).not.toHaveBeenCalled();
    });
  });

  it('--to v0.0.4: no npm call, no change, says why', async () => {
    await setup();
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out } = await run({ to: 'v0.0.4' });
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
    expect(cliPinModule.writePinFile).not.toHaveBeenCalled();
    expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.3'));
    expect(out).toContain(
      'CLI pin left unchanged: v0.0.4 is not a release version.'
    );
  });

  it('--check warns about a stale pin without "Set it to"', async () => {
    await setup({ pkg: pkgAt('0.0.2') });
    const { err, exitCode } = await run({ check: true, to: '0.0.4' });
    expect(exitCode).toBe(1);
    expect(err).toContain(
      'Warning: package.json pins @boject/cli@0.0.2, but docker-compose.yml is 0.0.3.'
    );
    expect(err).not.toContain('Set it to: @boject/cli');
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
  });

  it('pins already at the target: no npm call, no rewrite, no message', async () => {
    await setup({ pkg: pkgAt('0.0.4'), mcp: mcpAt('0.0.4') });
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { out, err } = await run({ to: '0.0.4' });
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
    expect(cliPinModule.writePinFile).not.toHaveBeenCalled();
    // The drift pre-flight may now print its own cli-script / cli-pin-version
    // advice (or skip lines); assert only on upgrade's own pin messages.
    expect(out).not.toContain('CLI pinned to');
    expect(out).not.toContain('CLI pin left');
    expect(err).not.toContain('pin');
  });

  it('invalid package.json warns once; .mcp.json and compose still update', async () => {
    await setup({ pkg: '{ nope' });
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { exitCode, err, out } = await run({ to: '0.0.4' });
    expect(exitCode).toBe(0);
    expect(err.split('Warning: could not read package.json (')).toHaveLength(2);
    expect(await readFile(mcpPath(), 'utf8')).toBe(mcpAt('0.0.4'));
    expect(await readFile(pkgPath(), 'utf8')).toBe('{ nope');
    expect(await readFile(composePath(), 'utf8')).toContain(`${IMG}:0.0.4`);
    expect(out).toContain('in .mcp.json;');
  });

  it('a failed package.json write warns and the success line omits it', async () => {
    await setup();
    vi.mocked(cliPinModule.writePinFile).mockImplementationOnce(async () => {
      throw new Error('EACCES');
    });
    vi.mocked(pollHealth).mockResolvedValueOnce(undefined);
    const { exitCode, err, out } = await run({ to: '0.0.4' });
    expect(exitCode).toBe(0);
    expect(err).toContain(
      'Warning: could not update package.json (EACCES); set @boject/cli@0.0.4 by hand.'
    );
    expect(out).toContain('in .mcp.json;');
    expect(out).not.toContain('in package.json');
    expect(await readFile(mcpPath(), 'utf8')).toBe(mcpAt('0.0.4'));
  });

  it('blocked pre-flight: nothing written, no npm call', async () => {
    await setup({
      image: `${IMG}:0.0.1-rc.1`,
      pkg: pkgAt('0.0.1-rc.1'),
      mcp: mcpAt('0.0.1-rc.1'),
    });
    await writeFile(
      join(workDir, '.env'),
      'DATABASE_URL=postgres://u:p@localhost/db\n'
    );
    const { exitCode } = await run({ to: '0.0.3' });
    expect(exitCode).toBe(1);
    expect(cliVersionOnNpm).not.toHaveBeenCalled();
    expect(cliPinModule.writePinFile).not.toHaveBeenCalled();
    expect(await readFile(pkgPath(), 'utf8')).toBe(pkgAt('0.0.1-rc.1'));
  });
});
