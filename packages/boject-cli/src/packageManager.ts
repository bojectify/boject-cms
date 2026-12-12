// Twin of packages/create-boject-cms/src/packageManager.ts. The CLI can't
// import the scaffolder at runtime, so the module is copied; keep them equal.
// tests/unit/packageManager.test.ts fails when their behaviour diverges.

export const PACKAGE_MANAGERS = {
  pnpm: 'pnpm',
  npm: 'npm',
  yarn: 'yarn',
  bun: 'bun',
} as const;

export type PackageManagerName =
  (typeof PACKAGE_MANAGERS)[keyof typeof PACKAGE_MANAGERS];

export interface PackageManagerInfo {
  name: PackageManagerName;
  /** Run a package binary without installing it. */
  dlx(spec: string): string;
  /** Run a package.json script. */
  run(script: string): string;
  /** Run a package.json script with extra arguments. */
  runWithArgs(script: string, args: string): string;
}

const PNPM: PackageManagerInfo = {
  name: PACKAGE_MANAGERS.pnpm,
  dlx: (spec) => `pnpm dlx ${spec}`,
  run: (script) => `pnpm run ${script}`,
  runWithArgs: (script, args) => `pnpm ${script} ${args}`,
};

const NPM: PackageManagerInfo = {
  name: PACKAGE_MANAGERS.npm,
  dlx: (spec) => `npx ${spec}`,
  run: (script) => `npm run ${script}`,
  runWithArgs: (script, args) => `npm run ${script} -- ${args}`,
};

// Only classic yarn (1.x) keeps its own row. Yarn berry (2+) can't run a
// script in a project without a yarn.lock, which a fresh scaffold doesn't
// have, so it renders like npm.
const YARN_CLASSIC: PackageManagerInfo = {
  name: PACKAGE_MANAGERS.yarn,
  dlx: (spec) => `npx ${spec}`,
  run: (script) => `yarn run ${script}`,
  runWithArgs: (script, args) => `yarn ${script} ${args}`,
};

const BUN: PackageManagerInfo = {
  name: PACKAGE_MANAGERS.bun,
  dlx: (spec) => `bunx ${spec}`,
  run: (script) => `bun run ${script}`,
  runWithArgs: (script, args) => `bun run ${script} ${args}`,
};

/**
 * Pick the package manager from `npm_config_user_agent`. Anything absent or
 * unrecognised falls back to npm.
 */
export function detectPackageManager(
  userAgent: string | undefined
): PackageManagerInfo {
  const token = (userAgent ?? '').trim().split(/\s+/)[0] ?? '';
  const name = token.split('/')[0];
  switch (name) {
    case PACKAGE_MANAGERS.pnpm:
      return PNPM;
    case PACKAGE_MANAGERS.yarn: {
      const version = token.split('/')[1] ?? '';
      return version.startsWith('1.') ? YARN_CLASSIC : NPM;
    }
    case PACKAGE_MANAGERS.bun:
      return BUN;
    default:
      return NPM;
  }
}
