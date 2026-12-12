import { join } from 'node:path';
import semver from 'semver';
import {
  cliVersionNote,
  cliVersionReminder,
  cliVersionWarning,
} from '../cliVersion.js';
import {
  PIN_FILES,
  isPinManaged,
  readPinFile,
  rewritePins,
  writePinFile,
  type PinFile,
} from '../cliPin.js';
import { readComposeImage, writeComposeImage } from '../compose.js';
import { loadProjectConfig } from '../config.js';
import {
  findFromLines,
  imageName,
  readDockerfile,
  rewriteFromTags,
  writeDockerfile,
  type FromMatch,
} from '../dockerfile.js';
import { cliVersionOnNpm, type NpmLookup } from '../npmRegistry.js';
import { pollHealth } from '../health.js';
import { createDriftContext } from '../drift/context.js';
import { DRIFT_CHECKS } from '../drift/checks/index.js';
import { renderDriftReport } from '../drift/render.js';
import { runDriftChecks, toDriftVersion } from '../drift/runDriftChecks.js';
import { DRIFT_SEVERITIES, type DriftFinding } from '../drift/types.js';
import { listTags, parseImageRef, pickHighestSemver } from '../registry.js';
import { CLI_VERSION } from '../version.js';

export interface CommandRunner {
  run(
    cmd: string,
    args: string[],
    opts?: { cwd?: string }
  ): Promise<{ status: number | null }>;
}

export interface UpgradeFlags {
  to?: string;
  dryRun?: boolean;
  check?: boolean;
  /** CMS base URL for the post-upgrade health check (overrides cms.url). */
  url?: string;
  /** Upgrade even when required drift changes are outstanding. */
  force?: boolean;
}

export interface UpgradeParams {
  cwd: string;
  runner: CommandRunner;
  flags?: UpgradeFlags;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  /** Shell env captured before `.env` loading (drift checks read it). */
  shellEnv?: Readonly<Record<string, string | undefined>>;
  isGitIgnored?: (path: string, root: string) => Promise<boolean | null>;
  /** The running CLI's version; defaults to CLI_VERSION (tests override). */
  cliVersion?: string;
}

export interface UpgradeResult {
  exitCode: 0 | 1;
  message: string;
}

const DEFAULT_CMS_URL = 'http://localhost:4000';
const HEALTH_TIMEOUT_MS = 120_000;
const HEALTH_INTERVAL_MS = 2_000;

/**
 * True when upgrading from `currentTag` crosses the version a check applies
 * from, i.e. the project is moving onto an image that needs the change. A
 * non-semver current tag (e.g. `latest`) is treated as crossing.
 */
export function crossesInto(
  appliesFrom: string | null,
  currentTag: string
): boolean {
  return (
    appliesFrom !== null &&
    (toDriftVersion(currentTag) === null || semver.lt(currentTag, appliesFrom))
  );
}

const SEVERITY_RANK = {
  [DRIFT_SEVERITIES.required]: 0,
  [DRIFT_SEVERITIES.warning]: 1,
  [DRIFT_SEVERITIES.advice]: 2,
};

const NO_CONFIG_PREFIX = 'No .boject.config.json found';

/**
 * The CMS base URL to health-check after the restart (#503): `--url`, else
 * `cms.url` from `.boject.config.json`, else the scaffold default. A missing
 * config falls back silently (upgrade only needs docker-compose.yml); an
 * unreadable/invalid one falls back with a warning rather than blocking the
 * upgrade.
 */
async function resolveCmsUrl(
  cwd: string,
  flagUrl: string | undefined,
  stderr: (line: string) => void
): Promise<string> {
  if (flagUrl) return flagUrl;
  try {
    const { config } = await loadProjectConfig(cwd);
    return config.cms.url;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.startsWith(NO_CONFIG_PREFIX)) {
      stderr(
        `Warning: could not read cms.url from .boject.config.json (${message}); health-checking ${DEFAULT_CMS_URL} instead.`
      );
    }
    return DEFAULT_CMS_URL;
  }
}

/** One stderr line per FROM whose tag differs from the compose tag. */
function fromMismatchWarnings(
  matches: FromMatch[],
  composeTag: string
): string[] {
  return matches
    .filter((m) => m.tag !== composeTag)
    .map(
      (m) =>
        `Warning: Dockerfile FROM is ${m.tag ?? '(no tag)'}, but docker-compose.yml is ${composeTag}.`
    );
}

/** One stderr line per distinct pin per file that differs from the compose tag. */
function pinMismatchWarnings(files: PinFile[], composeTag: string): string[] {
  return files.flatMap((f) =>
    f.pins
      .filter((pin) => pin !== composeTag)
      .map(
        (pin) =>
          `Warning: ${f.file} pins @boject/cli@${pin}, but docker-compose.yml is ${composeTag}.`
      )
  );
}

/** `- old` / `+ new` pairs for each line a pin rewrite changes. */
function pinDiffLines(file: PinFile, targetTag: string): string[] {
  const before = file.content.split('\n');
  const after = rewritePins(file.content, targetTag).split('\n');
  return before.flatMap((line, i) =>
    line === after[i] ? [] : [`- ${line.trim()}`, `+ ${after[i].trim()}`]
  );
}

function customisedNote(currentRef: string): string {
  return `Dockerfile left unchanged: no FROM line uses ${imageName(currentRef)} with a plain tag.`;
}

export async function runUpgrade(
  params: UpgradeParams
): Promise<UpgradeResult> {
  const flags = params.flags ?? {};
  const composePath = join(params.cwd, 'docker-compose.yml');

  const currentRef = await readComposeImage(composePath);
  const { registry, repository, tag: currentTag } = parseImageRef(currentRef);

  let targetTag: string;
  if (flags.to) {
    targetTag = flags.to;
  } else {
    const tags = await listTags({ registry, repository });
    const highest = pickHighestSemver(tags);
    if (!highest) {
      return {
        exitCode: 1,
        message: `No semver tags found at ${registry}/${repository}.`,
      };
    }
    targetTag = highest;
  }

  // Before any early return, so --check, --dry-run and "Already on" all show
  // it: a stale CLI is the usual cause of a confusing post-upgrade failure.
  const cliVersion = params.cliVersion ?? CLI_VERSION;
  const cliWarning = cliVersionWarning(cliVersion, targetTag);
  if (cliWarning) params.stderr(cliWarning);

  // Read once: the same view drives warnings, the dry-run diff and the write.
  // An unreadable Dockerfile never blocks the upgrade: treat it as absent.
  let dockerfile: string | null = null;
  try {
    dockerfile = await readDockerfile(params.cwd);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    params.stderr(
      `Warning: could not read Dockerfile (${message}); its FROM tag was not checked or updated.`
    );
  }
  const fromMatches =
    dockerfile === null ? [] : findFromLines(dockerfile, currentRef);
  const mismatches = fromMismatchWarnings(fromMatches, currentTag);

  // Pins are only managed on the official image; elsewhere stay silent. An
  // unreadable or unparsable file is skipped with a warning, never a block.
  const pinManaged = isPinManaged(currentRef);
  const pinFiles: PinFile[] = [];
  if (pinManaged) {
    for (const file of PIN_FILES) {
      try {
        const pinFile = await readPinFile(params.cwd, file);
        if (pinFile) pinFiles.push(pinFile);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        params.stderr(
          `Warning: could not read ${file} (${message}); its CLI pin was not checked or updated.`
        );
      }
    }
  }
  // A non-release compose tag (latest, dev) is no pin to compare against.
  const pinMismatches =
    semver.valid(currentTag) === currentTag
      ? pinMismatchWarnings(pinFiles, currentTag)
      : [];

  if (currentTag === targetTag) {
    for (const w of mismatches) params.stderr(w);
    if (mismatches.length > 0) {
      params.stderr(`Set it to: FROM ${currentRef}`);
    }
    for (const w of pinMismatches) params.stderr(w);
    if (pinMismatches.length > 0) {
      params.stderr(`Set it to: @boject/cli@${currentTag}`);
    }
    if (flags.check) {
      return { exitCode: 0, message: `Up to date: ${currentTag}` };
    }
    return { exitCode: 0, message: `Already on ${currentTag}` };
  }

  if (flags.check) {
    for (const w of mismatches) params.stderr(w);
    for (const w of pinMismatches) params.stderr(w);
    return {
      exitCode: 1,
      message: `Update available: ${currentTag} → ${targetTag}`,
    };
  }

  // Drift pre-flight: required findings only block when this upgrade crosses
  // the version they apply from; otherwise they are already-present drift.
  const ctx = await createDriftContext({
    root: params.cwd,
    version: toDriftVersion(targetTag),
    shellEnv: params.shellEnv ?? {},
    isGitIgnored: params.isGitIgnored,
    imageRef: `${registry}/${repository}:${targetTag}`,
  });
  const report = await runDriftChecks(ctx, DRIFT_CHECKS);
  const findings: DriftFinding[] = report.findings
    .map((f) =>
      f.severity === DRIFT_SEVERITIES.required &&
      !crossesInto(f.appliesFrom, currentTag)
        ? { ...f, severity: DRIFT_SEVERITIES.warning }
        : f
    )
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  for (const line of renderDriftReport({ ...report, findings })) {
    params.stdout(line);
  }
  const blocking = findings.filter(
    (f) => f.severity === DRIFT_SEVERITIES.required
  );
  const blocked = blocking.length > 0 && !flags.force;

  if (blocked && !flags.dryRun) {
    return {
      exitCode: 1,
      message: `Upgrade to ${targetTag} not applied: ${blocking.length} required change(s) above. Make them and re-run, or pass --force to upgrade anyway.`,
    };
  }

  // Pins that would move; only then is the npm lookup worth making.
  const stalePinFiles = pinFiles.filter((f) =>
    f.pins.some((pin) => pin !== targetTag)
  );
  const releaseTarget = semver.valid(targetTag) === targetTag;
  const nonReleaseNote =
    stalePinFiles.length > 0 && !releaseTarget
      ? `CLI pin left unchanged: ${targetTag} is not a release version.`
      : null;
  const pinRewrite = stalePinFiles.length > 0 && releaseTarget;
  const pinLookup: NpmLookup | null = pinRewrite
    ? await cliVersionOnNpm(targetTag)
    : null;
  const pinUnavailableWarning =
    pinLookup && !pinLookup.available
      ? `Warning: @boject/cli@${targetTag} isn't available on npm (${pinLookup.reason}); CLI pin left at ${[
          ...new Set(
            stalePinFiles.flatMap((f) => f.pins.filter((p) => p !== targetTag))
          ),
        ].join(', ')}. Set it by hand once it's published.`
      : null;

  if (flags.dryRun) {
    return {
      exitCode: blocked ? 1 : 0,
      message: [
        '--- docker-compose.yml (dry run)',
        `- image: ${repository}:${currentTag}`,
        `+ image: ${repository}:${targetTag}`,
        ...(fromMatches.length > 0
          ? [
              '',
              '--- Dockerfile (dry run)',
              ...fromMatches.flatMap((m) => [
                `- ${m.text}`,
                `+ ${rewriteFromTags(m.text, currentRef, targetTag)}`,
              ]),
            ]
          : dockerfile !== null
            ? ['', customisedNote(currentRef)]
            : []),
        ...(pinUnavailableWarning
          ? ['', pinUnavailableWarning]
          : pinRewrite
            ? stalePinFiles.flatMap((f) => [
                '',
                `--- ${f.file} (dry run)`,
                ...pinDiffLines(f, targetTag),
              ])
            : nonReleaseNote
              ? ['', nonReleaseNote]
              : []),
        ...(blocked
          ? [
              '',
              `(A real upgrade would be blocked: ${blocking.length} required change(s) above. Pass --force to upgrade anyway.)`,
            ]
          : []),
      ].join('\n'),
    };
  }

  const cmsUrl = await resolveCmsUrl(params.cwd, flags.url, params.stderr);
  const healthUrl = `${cmsUrl.replace(/\/+$/, '')}/api/health`;

  const newRef = `${registry}/${repository}:${targetTag}`;
  await writeComposeImage(composePath, newRef);
  if (dockerfile !== null) {
    if (fromMatches.length > 0) {
      try {
        await writeDockerfile(
          params.cwd,
          rewriteFromTags(dockerfile, currentRef, targetTag)
        );
        params.stdout(
          `Dockerfile FROM updated to ${newRef}; commit it with docker-compose.yml.`
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        params.stderr(
          `Warning: could not update Dockerfile (${message}); set its FROM to ${newRef} by hand.`
        );
      }
    } else {
      params.stdout(customisedNote(currentRef));
    }
  }

  if (pinUnavailableWarning) {
    params.stderr(pinUnavailableWarning);
  } else if (pinRewrite) {
    const written: string[] = [];
    for (const f of stalePinFiles) {
      try {
        await writePinFile(
          params.cwd,
          f.file,
          rewritePins(f.content, targetTag)
        );
        written.push(f.file);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        params.stderr(
          `Warning: could not update ${f.file} (${message}); set @boject/cli@${targetTag} by hand.`
        );
      }
    }
    if (written.length > 0) {
      params.stdout(
        `CLI pinned to @boject/cli@${targetTag} in ${written.join(', ')}; commit with docker-compose.yml.`
      );
    }
  } else if (nonReleaseNote) {
    params.stdout(nonReleaseNote);
  }

  const pull = await params.runner.run('docker', ['compose', 'pull', 'cms'], {
    cwd: params.cwd,
  });
  if (pull.status !== 0) {
    return {
      exitCode: 1,
      message: `docker compose pull cms failed (exit ${pull.status}).`,
    };
  }
  const up = await params.runner.run('docker', ['compose', 'up', '-d'], {
    cwd: params.cwd,
  });
  if (up.status !== 0) {
    return {
      exitCode: 1,
      message: `docker compose up -d failed (exit ${up.status}).`,
    };
  }

  try {
    await pollHealth(healthUrl, {
      timeoutMs: HEALTH_TIMEOUT_MS,
      intervalMs: HEALTH_INTERVAL_MS,
    });
  } catch (err) {
    // The image swap itself succeeded — say so, rather than reading as a
    // failed upgrade (#503).
    const note = cliVersionNote(cliVersion, targetTag);
    return {
      exitCode: 1,
      message: [
        `Upgraded ${currentTag} → ${targetTag} and restarted the stack, but the health check did not pass.`,
        err instanceof Error ? err.message : String(err),
        ...(note ? [note] : []),
        `The CMS may still be starting, or be served on a different URL (set cms.url in .boject.config.json or pass --url).`,
        `Check: docker compose logs cms`,
      ].join('\n'),
    };
  }
  const reminder = cliVersionReminder(cliVersion, targetTag);
  return {
    exitCode: 0,
    message: [
      `Upgraded ${currentTag} → ${targetTag}.`,
      ...(reminder ? [reminder] : []),
    ].join('\n'),
  };
}
