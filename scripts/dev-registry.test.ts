import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// The whole loop needs Docker and is run by hand (see CONTRIBUTING.md). These
// tests cover what it does before and around Docker, with a stand-in `docker`
// that records how it was called.
const SCRIPT = fileURLToPath(new URL('./dev-registry.sh', import.meta.url));
const VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).version as string;

let dir: string;
let callLog: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'boject-dev-registry-'));
  callLog = join(dir, 'calls.log');
  mkdirSync(join(dir, 'bin'));
  mkdirSync(join(dir, 'empty-bin'));
  const docker = join(dir, 'bin', 'docker');
  // One line per call. A call containing the text in `fail-on` fails.
  const record = `#!/bin/sh
call="\${0##*/} $(printf %s "$*" | tr '\n' ' ')"
echo "$call" >> "${callLog}"
if [ -f "${dir}/fail-on" ]; then
  case "$call" in *"$(cat "${dir}/fail-on")"*) exit 1 ;; esac
fi
`;
  writeFileSync(
    docker,
    `${record}
case "$*" in
  "compose -p "*) env >> "${dir}/compose-env" ;;
esac
case "$*" in
  *" ps -q registry") [ -f "${dir}/registries-down" ] || echo registry-id ;;
  "ps -aq "*) echo old-container ;;
  "volume ls "*) echo old-volume ;;
  *" config "*) echo '{}' ;;
  *" upgrade "*) [ ! -f "${dir}/upgraded" ] || cp "${dir}/upgraded" "${dir}/site/docker-compose.yml" ;;
esac
`
  );
  const curl = join(dir, 'bin', 'curl');
  writeFileSync(
    curl,
    `${record}
case "$*" in *content-types*) echo '{"items":[{"id":"1"}]}' ;; esac
`
  );
  chmodSync(docker, 0o755);
  chmodSync(curl, 0o755);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(
  args: string[],
  path = `${join(dir, 'bin')}:/usr/bin:/bin`,
  env: Record<string, string> = {}
) {
  return spawnSync('/bin/bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    cwd: dir,
    env: { PATH: path, HOME: dir, SECRET_PROBE: 'leak', ...env },
  });
}

const calls = () =>
  existsSync(callLog) ? readFileSync(callLog, 'utf8').trim().split('\n') : [];

describe('dev-registry.sh (#446, #418)', () => {
  it.each([
    { args: [] },
    { args: ['nope'] },
    { args: ['scaffold'] },
    { args: ['scaffold', '--port', '4100'] },
    { args: ['scaffold', 'a', 'b'] },
    { args: ['scaffold', 'a', '--starter'] },
  ])('prints the usage for $args', ({ args }) => {
    const { status, stderr } = run(args);
    expect(status).toBe(1);
    for (const line of [
      'up',
      'down',
      'publish',
      'scaffold <dir> [--starter <name>] [--port <n>]',
      'verify <dir> [--upgrade]',
    ]) {
      expect(stderr).toContain(`bash scripts/dev-registry.sh ${line}`);
    }
    expect(calls()).toEqual([]);
  });

  it('prints the command to run outside the dev container', () => {
    const { status, stderr } = run(
      ['scaffold', '/tmp/try me', '--port', '4100'],
      join(dir, 'empty-bin')
    );
    expect(status).toBe(1);
    expect(stderr).toContain(
      "bash scripts/dev-registry.sh scaffold '/tmp/try me' --port 4100"
    );
  });

  it.each([
    ['0.0.4', '0.0.5'],
    ['1.2.9', '1.2.10'],
    ['0.0.4-rc.2', '0.0.4-rc.3'],
  ])('works out the version after %s', (from, to) => {
    const { status, stdout } = run(['next-version', from]);
    expect(stdout.trim()).toBe(to);
    expect(status).toBe(0);
  });

  it.each(['1.2', '1.2.3-beta.1', '1.2.3; rm -rf /', ''])(
    'refuses the version %j',
    (version) => {
      expect(run(['next-version', version]).status).toBe(1);
    }
  );

  describe('scaffold', () => {
    it("refuses a folder that holds someone else's files", () => {
      const target = join(dir, 'mine');
      mkdirSync(target);
      writeFileSync(join(target, '.env'), 'SECRET=1\n');
      const { status, stderr } = run(['scaffold', target]);
      expect(status).toBe(1);
      expect(stderr).toContain('is not empty');
      expect(calls()).toEqual([]);
      expect(readdirSync(target)).toEqual(['.env']);
    });

    it('creates the folder and gives the container nothing else', () => {
      const target = join(dir, 'try me');
      const { status, stdout, stderr } = run([
        'scaffold',
        target,
        '--port',
        '4100',
      ]);
      expect(stderr).toBe('');
      expect(status).toBe(0);
      // The scaffolder can only name the folder as its container sees it.
      expect(stdout).toMatch(
        /bash scripts\/dev-registry\.sh verify '\/.*\/try me'\n$/
      );
      const call = calls().find((c) => c.startsWith('docker run '));
      expect(call).toContain('--rm');
      expect(call).toContain('--cap-drop ALL');
      expect(call).toContain('--security-opt no-new-privileges');
      expect(call).toMatch(/--user \d+:\d+/);
      expect(call).toContain('--network container:registry-id');
      expect(call?.match(/(-v|--volume|--mount) /g)).toHaveLength(1);
      expect(call).toMatch(/\/try me:\/work\/try me /);
      expect(call).toContain(
        `create-boject-cms@${VERSION} try me --force --image localhost:5555/boject/cms:${VERSION} --starter web-base --port 4100`
      );
    });

    const project = (image: string) => {
      const target = join(dir, 'project');
      mkdirSync(target);
      writeFileSync(join(target, '.boject.config.json'), '{}');
      writeFileSync(
        join(target, 'docker-compose.yml'),
        `services:\n  cms:\n    image: ${image}\n`
      );
      return target;
    };

    it('uses the folder given, whatever CDPATH says', () => {
      mkdirSync(join(dir, 'elsewhere', 'try'), { recursive: true });
      mkdirSync(join(dir, 'try'));
      const { status } = run(['scaffold', 'try'], undefined, {
        CDPATH: join(dir, 'elsewhere'),
      });
      expect(status).toBe(0);
      expect(calls().at(-1)).toMatch(/-v \S*\/try:\/work\/try /);
      expect(calls().at(-1)).not.toContain('elsewhere');
    });

    it('warns against starting the project unchecked', () => {
      const { stdout } = run(['scaffold', join(dir, 'new')]);
      expect(stdout).toContain("Don't run `docker compose up` there");
    });

    it('runs again over a project it made', () => {
      const target = project('localhost:5555/boject/cms:0.0.0');
      expect(run(['scaffold', target]).status).toBe(0);
    });

    it('refuses a real Boject project', () => {
      const target = project('ghcr.io/bojectify/boject-cms:0.0.3');
      const { status, stderr } = run(['scaffold', target]);
      expect(status).toBe(1);
      expect(stderr).toContain('is not empty');
      expect(calls()).toEqual([]);
    });
  });

  describe('verify', () => {
    const NEXT = VERSION.replace(/\d+$/, (n) => String(Number(n) + 1));
    const compose = (tag: string) =>
      `services:\n  cms:\n    image: localhost:5555/boject/cms:${tag}\n`;
    let site: string;

    beforeEach(() => {
      site = join(dir, 'site');
      mkdirSync(site);
      writeFileSync(join(site, 'docker-compose.yml'), compose(VERSION));
      writeFileSync(
        join(site, '.env'),
        [
          'BOJECT_HOST_PORT=4100',
          'BOJECT_ADMIN_EMAIL=admin@local',
          'BOJECT_ADMIN_PASSWORD=abc-123_X',
          'BOJECT_INITIAL_STARTER=/starters/web-base.boject.json',
          '',
        ].join('\n')
      );
    });

    const failOn = (text: string) => writeFileSync(join(dir, 'fail-on'), text);
    const started = () => calls().filter((c) => / up -d /.test(c)).length > 0;
    /** The stack is removed again after the last thing that used it. */
    const cleanedUp = () =>
      calls().slice(-3).join('\n').includes('docker volume rm old-volume');

    it('starts the checked copy, signs in, and removes everything', () => {
      const { status, stdout, stderr } = run(['verify', site]);
      expect(stderr).toBe('');
      expect(status).toBe(0);
      expect(stdout).toContain('[dev-registry] OK: first boot');
      const all = calls();
      const check = all.findIndex((c) => c.includes('compose-check.mjs'));
      const up = all.findIndex((c) => c.includes(' up -d '));
      expect(check).toBeGreaterThan(-1);
      expect(up).toBeGreaterThan(check);
      expect(all[check]).toContain('--network none');
      expect(all[up]).not.toContain(`-f ${site}`);
      expect(all.join('\n')).toContain('http://localhost:4100/api/health');
      expect(all.join('\n')).not.toContain('abc-123_X');
      expect(cleanedUp()).toBe(true);
    });

    it('names its own project in every compose call, with a clean environment', () => {
      run(['verify', site]);
      const composeCalls = calls().filter(
        (c) => c.startsWith('docker compose ') && !c.includes('compose.dev.yml')
      );
      expect(composeCalls.length).toBeGreaterThan(0);
      for (const call of composeCalls) {
        expect(call).toMatch(/^docker compose -p boject-dev-loop .* -f /);
      }
      const env = readFileSync(join(dir, 'compose-env'), 'utf8');
      expect(env).toContain('PATH=');
      expect(env).not.toContain('SECRET_PROBE');
    });

    // `include` and `extends` can read any file, and fetch URLs, while Compose
    // works out the project. The check only sees the result.
    it('never reads the generated compose file outside a container', () => {
      run(['verify', site]);
      const host = calls().filter((c) => c.startsWith('docker compose '));
      expect(host.some((c) => c.includes(site))).toBe(false);
      const resolve = calls().filter((c) => c.includes(' config '));
      expect(resolve).toHaveLength(1);
      expect(resolve[0]).toMatch(/^docker run /);
      expect(resolve[0]).toContain('--network none');
      expect(resolve[0]).toContain('--cap-drop ALL');
      expect(resolve[0].match(/ -v /g)).toHaveLength(1);
      expect(resolve[0]).toContain(`-v ${site}:${site}:ro `);
    });

    it('uses the same Docker for every step', () => {
      run(['verify', site], undefined, { DOCKER_HOST: 'unix:///x.sock' });
      expect(readFileSync(join(dir, 'compose-env'), 'utf8')).toContain(
        'DOCKER_HOST=unix:///x.sock'
      );
    });

    it('says so when the registries are not running', () => {
      writeFileSync(join(dir, 'registries-down'), '');
      const { status, stderr } = run(['verify', site]);
      expect(status).toBe(1);
      expect(stderr).toContain('the registries are not running');
      expect(started()).toBe(false);
    });

    it('starts nothing when the check fails', () => {
      failOn('compose-check.mjs');
      const { status, stderr } = run(['verify', site]);
      expect(status).toBe(1);
      expect(stderr).toContain('refusing to start');
      expect(started()).toBe(false);
    });

    it('refuses a link in the project, before Compose reads anything', () => {
      mkdirSync(join(site, 'content-types'));
      symlinkSync('/etc', join(site, 'content-types', 'x'));
      const { status, stderr } = run(['verify', site]);
      expect(status).toBe(1);
      expect(stderr).toContain('content-types/x');
      expect(calls().some((c) => c.includes(' config '))).toBe(false);
      expect(started()).toBe(false);
    });

    it('removes everything when a later step fails', () => {
      failOn('/api/auth/login');
      const { status, stderr } = run(['verify', site]);
      expect(status).toBe(1);
      expect(stderr).toContain('could not sign in');
      expect(cleanedUp()).toBe(true);
    });

    it.each([
      'BOJECT_HOST_PORT=4100/../x',
      'BOJECT_ADMIN_EMAIL=a","x":"b',
      'BOJECT_ADMIN_PASSWORD=$(id)',
    ])('refuses %s', (line) => {
      writeFileSync(
        join(site, '.env'),
        `${readFileSync(join(site, '.env'), 'utf8')}${line}\n`
      );
      const { status, stderr } = run(['verify', site]);
      expect(status).toBe(1);
      expect(stderr).toContain(`unexpected ${line.split('=')[0]}`);
    });

    it("refuses a project this script didn't make", () => {
      writeFileSync(
        join(site, 'docker-compose.yml'),
        'services:\n  cms:\n    image: ghcr.io/bojectify/boject-cms:0.0.3\n'
      );
      expect(run(['verify', site]).status).toBe(1);
      expect(calls()).toEqual([]);
    });

    it('upgrades to the same image under the next version', () => {
      writeFileSync(join(dir, 'upgraded'), compose(NEXT));
      const { status, stdout, stderr } = run(['verify', site, '--upgrade']);
      expect(stderr).toBe('');
      expect(status).toBe(0);
      expect(stdout).toContain('[dev-registry] OK: after upgrade');
      const all = calls();
      const image = 'localhost:5555/boject/cms';
      expect(all).toContain(`docker tag ${image}:${VERSION} ${image}:${NEXT}`);
      expect(all).toContain(`docker push ${image}:${NEXT}`);
      const checks = all.filter((c) => c.includes('compose-check.mjs'));
      expect(checks).toHaveLength(2);
    });

    it("fails when the upgrade didn't change the project", () => {
      const { status, stderr } = run(['verify', site, '--upgrade']);
      expect(status).toBe(1);
      expect(stderr).toContain(`does not use ${NEXT}`);
    });

    it('needs a project on the current version to upgrade', () => {
      writeFileSync(join(site, 'docker-compose.yml'), compose(NEXT));
      const { status, stderr } = run(['verify', site, '--upgrade']);
      expect(status).toBe(1);
      expect(stderr).toContain('scaffold it again');
      expect(started()).toBe(false);
    });
  });

  it('never gives a container the Docker socket', () => {
    const lib = new URL('./lib/sandbox.sh', import.meta.url);
    expect(readFileSync(SCRIPT, 'utf8')).not.toContain('docker.sock');
    expect(readFileSync(lib, 'utf8')).not.toContain('docker.sock');
  });
});
