import { describe, expect, it } from 'vitest';
import { detectPackageManager } from '../../src/packageManager.js';

const SPEC = '@boject/cli@0.0.4';

describe('detectPackageManager', () => {
  it.each([
    [
      'pnpm/9.12.0 npm/? node/v22.0.0 darwin arm64',
      'pnpm',
      `pnpm dlx ${SPEC}`,
      'pnpm run upgrade',
      'pnpm boject schema pull',
    ],
    [
      'npm/10.8.0 node/v22.0.0 darwin arm64 workspaces/false',
      'npm',
      `npx ${SPEC}`,
      'npm run upgrade',
      'npm run boject -- schema pull',
    ],
    [
      'yarn/1.22.22 npm/? node/v22.0.0 darwin arm64',
      'yarn',
      `npx ${SPEC}`,
      'yarn run upgrade',
      'yarn boject schema pull',
    ],
    [
      'yarn/4.5.0 npm/? node/v22.0.0 darwin arm64',
      'npm',
      `npx ${SPEC}`,
      'npm run upgrade',
      'npm run boject -- schema pull',
    ],
    [
      'yarn npm/? node/v22.0.0',
      'npm',
      `npx ${SPEC}`,
      'npm run upgrade',
      'npm run boject -- schema pull',
    ],
    [
      'bun/1.1.30 npm/? node/v22.0.0 darwin arm64',
      'bun',
      `bunx ${SPEC}`,
      'bun run upgrade',
      'bun run boject schema pull',
    ],
    [
      'cnpm/9.0.0 npm/? node/v22.0.0',
      'npm',
      `npx ${SPEC}`,
      'npm run upgrade',
      'npm run boject -- schema pull',
    ],
    [
      '',
      'npm',
      `npx ${SPEC}`,
      'npm run upgrade',
      'npm run boject -- schema pull',
    ],
    [
      undefined,
      'npm',
      `npx ${SPEC}`,
      'npm run upgrade',
      'npm run boject -- schema pull',
    ],
  ])('%j', (agent, name, dlx, run, runWithArgs) => {
    const pm = detectPackageManager(agent);
    expect(pm.name).toBe(name);
    expect(pm.dlx(SPEC)).toBe(dlx);
    expect(pm.run('upgrade')).toBe(run);
    expect(pm.runWithArgs('boject', 'schema pull')).toBe(runWithArgs);
  });
});
