import { describe, expect, it } from 'vitest';
import { renderReadme as renderReadmeRaw } from '../../src/templates/readme.js';
import type { ReadmeParams } from '../../src/templates/readme.js';
import { detectPackageManager } from '../../src/packageManager.js';

const pnpm = detectPackageManager('pnpm/9.0.0 npm/? node/v22');
const npm = detectPackageManager('npm/10.0.0 node/v22');
const bun = detectPackageManager('bun/1.1.30 npm/? node/v22.6.0 darwin arm64');
const yarn = detectPackageManager(
  'yarn/1.22.22 npm/? node/v22.6.0 darwin arm64'
);

const renderReadme = (
  params: Omit<ReadmeParams, 'packageManager'> &
    Partial<Pick<ReadmeParams, 'packageManager'>>
) => renderReadmeRaw({ packageManager: pnpm, ...params });

describe('renderReadme', () => {
  it('includes the docker compose up command', () => {
    const md = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    expect(md).toContain('docker compose up -d');
  });

  it('references the login URL (http://localhost:4000/login)', () => {
    const md = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    expect(md).toContain('http://localhost:4000/login');
  });

  it('mentions the admin email', () => {
    const md = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    expect(md).toContain('admin@local');
  });

  it('tells the user the admin password lives in .env', () => {
    const md = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    expect(md).toMatch(/BOJECT_ADMIN_PASSWORD.*\.env/s);
  });

  it('mentions the selected starter when one was imported', () => {
    const md = renderReadme({
      starter: 'sport',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    expect(md).toContain('sport');
  });

  it('does not promise a starter import when starter is "none"', () => {
    const md = renderReadme({
      starter: 'none',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    expect(md.toLowerCase()).not.toContain('starter will be imported');
  });

  it('includes a Content types section explaining schema-as-code', () => {
    const out = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    expect(out).toContain('## Content types');
    expect(out).toContain('content-types/schema.boject.json');
  });

  it('uses the hostPort in the login URL and mentions BOJECT_HOST_PORT', () => {
    const out = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4100,
      aiAssist: false,
    });
    expect(out).toContain('http://localhost:4100/login');
    expect(out).toContain('BOJECT_HOST_PORT');
  });

  it('mentions the Meilisearch and Redis sidecars', () => {
    const md = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    expect(md).toContain('Meilisearch');
    expect(md).toContain('Redis');
  });
});

describe('renderReadme — AI-assisted modelling', () => {
  const base = {
    starter: 'none' as const,
    adminEmail: 'admin@local',
    hostPort: 4000,
  };

  it('includes the AI section and the exact prompt command when enabled', () => {
    const out = renderReadme({ ...base, aiAssist: true });
    expect(out).toContain('## AI-assisted content modelling');
    expect(out).toContain('/mcp__boject__model_content');
  });

  it('omits the AI section when disabled', () => {
    const out = renderReadme({ ...base, aiAssist: false });
    expect(out).not.toContain('AI-assisted content modelling');
    expect(out).not.toContain('/mcp__boject__');
  });

  describe('Create your first API key (#506)', () => {
    const md = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
    });
    const section = md.slice(md.indexOf('## Create your first API key'));

    it('has the section, after starting the CMS', () => {
      expect(md).toContain('## Create your first API key');
      expect(md.indexOf('## Create your first API key')).toBeGreaterThan(
        md.indexOf('## Start the CMS')
      );
    });

    it('shows the working create command', () => {
      expect(section).toContain(
        'docker compose exec cms tsx scripts/manage-api-keys/index.ts create cli --scopes schema:read,schema:write,content:export,content:import,apikey:read,apikey:write'
      );
    });

    it('says the key is printed once and where to put it', () => {
      expect(section).toMatch(/printed once/i);
      expect(section).toContain('BOJECT_API_KEY=');
    });

    it('stores the key in .env.local, which the CLI loads itself (#505)', () => {
      expect(section).toContain('.env.local');
      expect(section).toMatch(/loads? .*\.env\.local.*\sautomatically/s);
      expect(section).not.toContain('export BOJECT_API_KEY');
    });

    it('runs the CLI via the pinned boject script', () => {
      expect(section).toContain('pnpm boject schema pull');
      expect(md).not.toContain('pnpm exec boject');
    });

    it('lists the scopes each CLI command group needs', () => {
      for (const [command, scopes] of [
        ['boject schema pull', 'schema:read'],
        ['boject schema apply', 'schema:write'],
        ['boject entries export', 'content:export'],
        ['boject entries import', 'content:import'],
        ['boject apikey list', 'apikey:read'],
        ['boject apikey create', 'apikey:write'],
      ]) {
        expect(section).toContain(command);
        expect(section).toContain(scopes);
      }
    });
  });

  describe('Your CLI API key (#510)', () => {
    const md = renderReadme({
      starter: 'web-base',
      adminEmail: 'admin@local',
      hostPort: 4000,
      aiAssist: false,
      cliApiKey: true,
    });

    it('replaces "Create your first API key" when a key was generated', () => {
      expect(md).toContain('## Your CLI API key');
      expect(md).not.toContain('## Create your first API key');
    });

    it('documents a rotation that works with the (i) rule (#510 review)', () => {
      const section = md.slice(
        md.indexOf('## Your CLI API key'),
        md.indexOf('## Content types')
      );
      const rotate = section.slice(section.indexOf('To rotate'));
      // Mint the replacement via the in-container script FIRST (an API key
      // can't mint apikey:write keys), then remove both vars, then revoke.
      const mint = rotate.indexOf(
        'docker compose exec cms tsx scripts/manage-api-keys/index.ts create'
      );
      const revoke = rotate.indexOf('boject apikey revoke');
      expect(mint).toBeGreaterThanOrEqual(0);
      expect(revoke).toBeGreaterThan(mint);
      expect(rotate).toContain('BOJECT_BOOTSTRAP_API_KEY_SCOPES');
      expect(section).toMatch(/can't mint keys with `apikey:write`/);
    });

    it('says scope edits only apply when the key is created', () => {
      expect(md).toMatch(/scopes apply only when the key is first created/i);
    });

    it('explains where the key is and how to revoke or rotate it', () => {
      const section = md.slice(md.indexOf('## Your CLI API key'));
      expect(section).toContain('.env.local');
      expect(section).toContain('boject apikey revoke');
      expect(section).toContain('BOJECT_BOOTSTRAP_API_KEY');
      expect(section).toContain(
        'docker compose exec cms tsx scripts/manage-api-keys/index.ts create'
      );
    });
  });
});

describe('renderReadme GraphiQL section (#525)', () => {
  const md = renderReadme({
    starter: 'web-base',
    adminEmail: 'admin@local',
    hostPort: 4123,
    aiAssist: false,
    cliApiKey: true,
  });
  const start = md.indexOf('## Explore the GraphQL API');
  const section = md.slice(start, md.indexOf('\n## ', start + 1));

  it('has the section, after the API key section', () => {
    expect(start).toBeGreaterThan(md.indexOf('## Your CLI API key'));
  });

  it('links GraphiQL on the project host port and names the flag', () => {
    expect(section).toContain('http://localhost:4123/api/graphql');
    expect(section).toContain('BOJECT_GRAPHIQL=true');
  });

  it('shows how to mint a content:read key and where to paste it', () => {
    expect(section).toContain(
      'pnpm boject apikey create --name graphiql --scopes content:read'
    );
    expect(section).toContain('"Authorization": "Bearer boject_');
  });

  it('includes an example query', () => {
    expect(section).toContain('contentEntryList(first: 5)');
  });
});

describe('renderReadme Deploying section (#523)', () => {
  const md = renderReadme({
    starter: 'web-base',
    adminEmail: 'admin@local',
    hostPort: 4123,
    aiAssist: false,
  });
  const start = md.indexOf('## Deploying');

  it('has a host-neutral Deploying section', () => {
    expect(start).toBeGreaterThan(md.indexOf('## Content types'));
    expect(start).toBeLessThan(md.indexOf('## Stop the CMS'));
    const section = md.slice(start, md.indexOf('\n## ', start + 1));
    for (const needle of [
      'Dockerfile',
      '.dockerignore',
      '/app/storage',
      '/api/health',
      'BOJECT_SCHEMA_READONLY=true',
      'BOJECT_INITIAL_STARTER',
      'BOJECT_HOST_PORT',
      'DATABASE_URL',
      'MEILI_URL',
      'MEILI_MASTER_KEY',
      'REDIS_URL',
      'boject upgrade',
      'BOJECT_BOOTSTRAP_API_KEY',
      'BOJECT_BOOTSTRAP_API_KEY_SCOPES',
      'boject apikey create',
    ]) {
      expect(section).toContain(needle);
    }
  });
});

describe('renderReadme uses the detected runner (#555)', () => {
  const base = {
    starter: 'web-base' as const,
    adminEmail: 'admin@local',
    hostPort: 4000,
    aiAssist: false,
  };
  const releaseAgeNote =
    "If `pnpm boject` reports no matching version right after an upgrade, pnpm's minimum release age is holding the new CLI back. It resolves within a day, or run the command through `npx @boject/cli@<version>` meanwhile.";

  describe('pnpm', () => {
    const out = renderReadme({ ...base, packageManager: pnpm });

    it('runs commands through the pinned script', () => {
      expect(out).toContain('pnpm boject schema pull');
      expect(out).toContain('pnpm run upgrade');
      expect(out).toContain('pnpm boject doctor');
    });

    it('names the unpinned CLI only in the upgrade sentence', () => {
      expect(out.match(/@boject\/cli@latest/g)).toHaveLength(1);
      expect(out).toContain('`pnpm dlx @boject/cli@latest upgrade`');
      expect(out).not.toContain('npx @boject/cli@latest');
    });

    it("never tells the user to run the package manager's own `pnpm upgrade`", () => {
      expect(out.split('\n')).not.toContain('pnpm upgrade');
    });

    it('no longer claims there is no local @boject/cli dependency', () => {
      expect(out).not.toMatch(/no local `?@boject\/cli`? dependency/);
    });

    it('explains the pinned boject script where the CLI is introduced', () => {
      const at = out.indexOf('`boject` script');
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThan(out.indexOf('## Explore the GraphQL API'));
      const near = out.slice(at - 200, at + 400);
      expect(near).toContain('package.json');
      expect(near).toContain('pins the CLI version');
      expect(near).toContain('`pnpm run upgrade`');
    });

    it('names every file to commit after an upgrade', () => {
      const line = out.split('\n').find((l) => l.startsWith('- **Upgrades:**'));
      expect(line).toBeDefined();
      for (const f of [
        'docker-compose.yml',
        'Dockerfile',
        'package.json',
        '.mcp.json',
      ]) {
        expect(line).toContain(f);
      }
    });

    it('carries the release-age note in the upgrade section', () => {
      const start = out.indexOf('## Upgrade the CMS image');
      expect(start).toBeGreaterThanOrEqual(0);
      expect(out.slice(start)).toContain(releaseAgeNote);
    });
  });

  describe('npm', () => {
    const out = renderReadme({ ...base, packageManager: npm });

    it('runs commands through npm run', () => {
      expect(out).toContain('npm run boject -- schema pull');
      expect(out).toContain('npm run upgrade');
      expect(out).toContain('`npx @boject/cli@latest upgrade`');
    });

    it('omits the pnpm-only release-age note', () => {
      expect(out).not.toContain('minimum release age');
    });
  });

  describe('bun', () => {
    const out = renderReadme({ ...base, packageManager: bun });

    it('runs commands through bun run', () => {
      expect(out).toContain('bun run boject schema pull');
      expect(out).toContain('bun run upgrade');
    });
  });

  describe('yarn 1', () => {
    const out = renderReadme({ ...base, packageManager: yarn });

    it('runs commands through yarn', () => {
      expect(out).toContain('yarn boject schema pull');
      expect(out).toContain('yarn run upgrade');
    });
  });
});
