import type { PackageManagerInfo } from '../packageManager.js';

export interface PackageJsonParams {
  name: string;
  packageManager: PackageManagerInfo;
  /** The `@boject/cli` version the `boject` script is pinned to. */
  cliVersion: string;
}

export function renderPackageJson({
  name,
  packageManager,
  cliVersion,
}: PackageJsonParams): string {
  const pkg = {
    name,
    version: '0.1.0',
    private: true,
    scripts: {
      start: 'docker compose up -d',
      stop: 'docker compose down',
      logs: 'docker compose logs -f cms',
      boject: packageManager.dlx(`@boject/cli@${cliVersion}`),
      upgrade: `${packageManager.dlx('@boject/cli@latest')} upgrade`,
    },
  };
  return JSON.stringify(pkg, null, 2) + '\n';
}
