import { describe, expect, it } from 'vitest';
import { detectPackageManager as scaffolderDetect } from '../../../create-boject-cms/src/packageManager.js';
import { detectPackageManager as cliDetect } from '../../src/packageManager.js';

// The CLI keeps a copy of the scaffolder's module; this keeps the twins equal.
const USER_AGENTS = [
  'pnpm/9.15.0 npm/? node/v22.0.0 darwin arm64',
  'npm/10.8.0 node/v22.0.0 darwin arm64',
  'yarn/1.22.22 npm/? node/v22.0.0 darwin arm64',
  'yarn/4.5.0 npm/? node/v22.0.0 darwin arm64',
  'yarn',
  'bun/1.1.0 npm/? node/v22.0.0 darwin arm64',
  'deno/2.0.0',
  '',
  undefined,
];

describe('detectPackageManager twin', () => {
  it.each(USER_AGENTS)('matches the scaffolder for %s', (ua) => {
    const a = cliDetect(ua);
    const b = scaffolderDetect(ua);
    expect(a.name).toBe(b.name);
    expect(a.dlx('@boject/cli@1.2.3')).toBe(b.dlx('@boject/cli@1.2.3'));
    expect(a.run('upgrade')).toBe(b.run('upgrade'));
    expect(a.runWithArgs('upgrade', '--check')).toBe(
      b.runWithArgs('upgrade', '--check')
    );
  });
});
