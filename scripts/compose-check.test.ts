import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { composeProblems } from './compose-check.mjs';

const projectDir = '/Users/me/project';
const projectName = 'boject-dev-loop';

/**
 * What `docker compose config --no-env-resolution --format json` prints for a
 * new create-boject-cms project.
 */
function scaffold() {
  const common = {
    command: null as unknown,
    entrypoint: null,
    networks: { default: null },
    restart: 'unless-stopped',
  };
  const started = { condition: 'service_started', required: true };
  const bind = (source: string, target: string) => ({
    type: 'bind',
    source,
    target,
    read_only: true,
    bind: {},
  });
  const volume = (source: string, target: string) => ({
    type: 'volume',
    source,
    target,
    volume: {},
  });
  return {
    name: projectName,
    networks: { default: { name: `${projectName}_default`, ipam: {} } },
    services: {
      cms: {
        ...common,
        image: 'localhost:5555/boject/cms:0.0.0',
        depends_on: { db: started, meilisearch: started, redis: started },
        env_file: [{ path: `${projectDir}/.env` }],
        ports: [
          { mode: 'ingress', target: 3000, published: '4100', protocol: 'tcp' },
        ],
        volumes: [
          volume('storage', '/app/storage'),
          bind(`${projectDir}/content-types`, '/app/content-types'),
          bind(`${projectDir}/starters`, '/starters'),
        ],
      },
      db: {
        ...common,
        image: 'postgres:17',
        environment: { POSTGRES_USER: 'boject' },
        volumes: [volume('pgdata', '/var/lib/postgresql/data')],
      },
      meilisearch: {
        ...common,
        image: 'getmeili/meilisearch:v1.45.2',
        environment: { MEILI_ENV: 'production' },
        volumes: [volume('meilidata', '/meili_data')],
      },
      redis: {
        ...common,
        image: 'redis:7.4-alpine',
        command: ['redis-server', '--save', '', '--appendonly', 'no'],
      },
    },
    volumes: {
      meilidata: { name: `${projectName}_meilidata` },
      pgdata: { name: `${projectName}_pgdata` },
      storage: { name: `${projectName}_storage` },
    },
  };
}

const check = (config: unknown) =>
  composeProblems(config, { projectDir, projectName });

/** The scaffold with extra keys on the cms service. */
function withCms(extra: Record<string, unknown>) {
  const config = scaffold();
  return {
    ...config,
    services: { ...config.services, cms: { ...config.services.cms, ...extra } },
  };
}

const withBind = (source: string) =>
  withCms({ volumes: [{ type: 'bind', source, target: '/host' }] });

/** The scaffold with the `storage` volume replaced. */
function withStorage(storage: unknown) {
  const config = scaffold();
  return { ...config, volumes: { ...config.volumes, storage } };
}

describe('composeProblems (#446)', () => {
  it('accepts a new project', () => {
    expect(check(scaffold())).toEqual([]);
  });

  it.each([
    '/var/run/docker.sock',
    '/',
    '/Users/me',
    '/Users/me/project-evil',
    '/Users/me/project/../.ssh',
    '/Users/me/project',
  ])('refuses to mount %s', (source) => {
    expect(check(withBind(source))).toEqual([
      `cms: mounts ${source}, which is outside the project`,
    ]);
  });

  // A running container could replace a folder inside with a link to anywhere.
  it('refuses a folder the container can write to', () => {
    const source = `${projectDir}/content-types`;
    expect(check(withBind(source))).toEqual([
      `cms: mounts ${source} with write access`,
    ]);
  });

  it('refuses mount types other than a named volume or a folder', () => {
    expect(
      check(
        withCms({ volumes: [{ type: 'npipe', source: 'x', target: '/x' }] })
      )
    ).toEqual(['cms: mount type "npipe" is not allowed']);
  });

  it('refuses an env file outside the project', () => {
    const path = '/Users/me/.aws/credentials';
    expect(check(withCms({ env_file: [{ path }] }))).toEqual([
      `cms: reads ${path}, which is outside the project`,
    ]);
  });

  it.each([
    'privileged',
    'cap_add',
    'devices',
    'security_opt',
    'network_mode',
    'pid',
    'build',
    'provider',
    'secrets',
    'post_start',
  ])('refuses the service key %s, even when empty', (key) => {
    expect(check(withCms({ [key]: null }))).toEqual([
      `cms: "${key}" is not allowed`,
    ]);
  });

  it('refuses volumes that are really host folders or belong elsewhere', () => {
    const name = `${projectName}_storage`;
    expect(
      check(withStorage({ name, driver_opts: { type: 'none', device: '/' } }))
    ).toEqual(['volume storage: "driver_opts" is not allowed']);
    expect(check(withStorage({ name, external: true }))).toEqual([
      'volume storage: "external" is not allowed',
    ]);
    expect(check(withStorage({ name: 'boject-cms_pgdata' }))).toEqual([
      'volume storage: is named "boject-cms_pgdata", outside this project',
    ]);
    expect(check(withStorage(null))).toEqual([
      'volume storage: is named "undefined", outside this project',
    ]);
  });

  it('refuses networks that belong elsewhere', () => {
    expect(
      check({ ...scaffold(), networks: { default: { name: 'host' } } })
    ).toEqual(['network default: is named "host", outside this project']);
  });

  it.each(['secrets', 'configs', 'include'])(
    'refuses the top-level key %s',
    (key) => {
      expect(check({ ...scaffold(), [key]: {} })).toEqual([
        `"${key}" is not allowed`,
      ]);
    }
  );

  it('refuses another project name', () => {
    expect(check({ ...scaffold(), name: 'boject-cms' })).toEqual([
      'project is named "boject-cms", expected "boject-dev-loop"',
    ]);
  });

  it.each([null, [], 'x', {}, { services: [] }, { services: { cms: null } }])(
    'refuses %j',
    (config) => {
      expect(check(config)).toEqual(['not a compose file']);
    }
  );

  it('reports every problem', () => {
    expect(check(withCms({ privileged: true, pid: 'host' }))).toHaveLength(2);
  });
});

describe('compose-check command', () => {
  const run = (input: string) =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('./compose-check.mjs', import.meta.url)),
        projectDir,
        projectName,
      ],
      { input, encoding: 'utf8' }
    );

  it('exits 0 for a safe file', () => {
    expect(run(JSON.stringify(scaffold())).status).toBe(0);
  });

  it('prints the problems and exits 1', () => {
    const { status, stderr } = run(JSON.stringify(withCms({ pid: 'host' })));
    expect(status).toBe(1);
    expect(stderr).toBe('  - cms: "pid" is not allowed\n');
  });

  it.each(['', 'not json'])('exits 1 for %j', (input) => {
    expect(run(input).status).toBe(1);
  });
});
