import { describe, expect, it } from 'vitest';
import {
  cliVersionNote,
  cliVersionReminder,
  cliVersionWarning,
  requiredCliVersion,
} from '../../src/cliVersion.js';

describe('requiredCliVersion', () => {
  it('returns the tag for a semver tag', () => {
    expect(requiredCliVersion('0.0.3')).toBe('0.0.3');
  });

  it('strips a v prefix', () => {
    expect(requiredCliVersion('v0.0.4')).toBe('0.0.4');
  });

  it('returns null for a non-semver tag', () => {
    expect(requiredCliVersion('latest')).toBeNull();
  });
});

describe('cliVersionWarning', () => {
  it('warns with a pinned install command when the CLI is older', () => {
    expect(cliVersionWarning('0.0.1', '0.0.3')).toBe(
      'Warning: this CLI is 0.0.1 but the target CMS version is 0.0.3.\n' +
        'Update the CLI first:  pnpm add -g @boject/cli@0.0.3   (or: npx @boject/cli@0.0.3 upgrade --to 0.0.3)'
    );
  });

  it.each([
    ['0.0.3', '0.0.3'],
    ['0.0.4', '0.0.3'],
    ['0.0.3', '0.0.3-rc.1'],
  ])('is null when CLI %s >= image %s', (cli, tag) => {
    expect(cliVersionWarning(cli, tag)).toBeNull();
  });

  it('orders prereleases: 0.0.1-rc.3 CLI vs 0.0.1 image warns', () => {
    expect(cliVersionWarning('0.0.1-rc.3', '0.0.1')).toContain(
      '@boject/cli@0.0.1 '
    );
  });

  it('prerelease CLI vs its final release warns', () => {
    expect(cliVersionWarning('0.0.4-rc.1', '0.0.4')).not.toBeNull();
  });

  it('pins the un-prefixed version for a v tag', () => {
    const w = cliVersionWarning('0.0.1', 'v0.0.4');
    expect(w).toContain('the target CMS version is v0.0.4.');
    expect(w).toContain('upgrade --to v0.0.4)');
    expect(w).toContain('@boject/cli@0.0.4 ');
    expect(w).not.toContain('@boject/cli@v');
  });

  it('is null for a non-semver image tag', () => {
    expect(cliVersionWarning('0.0.1', 'latest')).toBeNull();
  });
});

describe('cliVersionNote', () => {
  it('names both versions and the pinned install when the CLI is older', () => {
    expect(cliVersionNote('0.0.1', '0.0.3')).toBe(
      'Note: this CLI (0.0.1) is older than the CMS (0.0.3); an outdated CLI is a common cause of this failure. Update it with: pnpm add -g @boject/cli@0.0.3'
    );
  });

  it('is null when the CLI is not older', () => {
    expect(cliVersionNote('0.0.3', '0.0.3')).toBeNull();
  });
});

describe('cliVersionReminder', () => {
  it('gives the pinned install command when the CLI is older', () => {
    expect(cliVersionReminder('0.0.1', '0.0.3')).toBe(
      'Reminder: this CLI (0.0.1) is older than the CMS (0.0.3). Update it with: pnpm add -g @boject/cli@0.0.3'
    );
  });

  it('is null when the CLI is not older', () => {
    expect(cliVersionReminder('0.0.3', '0.0.3')).toBeNull();
  });
});

describe('a CLI version that is not valid semver', () => {
  it('never warns rather than throwing', () => {
    expect(cliVersionWarning('dev', '0.0.4')).toBeNull();
    expect(cliVersionNote('dev', '0.0.4')).toBeNull();
    expect(cliVersionReminder('dev', '0.0.4')).toBeNull();
  });
});
