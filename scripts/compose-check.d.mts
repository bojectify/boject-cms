// Types for scripts/compose-check.mjs (plain ESM so it runs in a bare Node
// container with no build step).
export declare function composeProblems(
  config: unknown,
  opts: { projectDir: string; projectName: string }
): string[];
