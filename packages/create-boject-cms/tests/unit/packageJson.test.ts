import { describe, expect, it } from 'vitest';
import { detectPackageManager } from '../../src/packageManager.js';
import { renderPackageJson } from '../../src/templates/packageJson.js';

const pnpm = detectPackageManager('pnpm/10.18.0 npm/? node/v24.11.0');
const npm = detectPackageManager(undefined);

function render(name = 'x', packageManager = pnpm, cliVersion = '0.0.4') {
  return renderPackageJson({ name, packageManager, cliVersion });
}

describe('renderPackageJson', () => {
  it('returns valid JSON', () => {
    expect(() => JSON.parse(render('my-site'))).not.toThrow();
  });

  it('sets the name from the parameter', () => {
    expect(JSON.parse(render('my-site')).name).toBe('my-site');
  });

  it('is private and unversioned (0.1.0)', () => {
    const parsed = JSON.parse(render());
    expect(parsed.private).toBe(true);
    expect(parsed.version).toBe('0.1.0');
  });

  it('defines start/stop/logs/boject/upgrade scripts, in order, pinned for pnpm', () => {
    const { scripts } = JSON.parse(render());
    expect(scripts).toEqual({
      start: 'docker compose up -d',
      stop: 'docker compose down',
      logs: 'docker compose logs -f cms',
      boject: 'pnpm dlx @boject/cli@0.0.4',
      upgrade: 'pnpm dlx @boject/cli@latest upgrade',
    });
    expect(Object.keys(scripts)).toEqual([
      'start',
      'stop',
      'logs',
      'boject',
      'upgrade',
    ]);
  });

  it('uses npx for npm', () => {
    const { scripts } = JSON.parse(render('x', npm));
    expect(scripts.boject).toBe('npx @boject/cli@0.0.4');
    expect(scripts.upgrade).toBe('npx @boject/cli@latest upgrade');
  });

  it('declares no dependencies', () => {
    const parsed = JSON.parse(render());
    expect(parsed.dependencies).toBeUndefined();
    expect(parsed.devDependencies).toBeUndefined();
  });

  it('ends with a trailing newline', () => {
    expect(render().endsWith('\n')).toBe(true);
  });
});
