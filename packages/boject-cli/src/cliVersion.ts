import semver from 'semver';

/**
 * The minimum CLI version a CMS image needs (#522). The CLI and the image are
 * released together from one release commit, so today that is the image's own
 * version. If they ever version independently, this becomes a lookup of a
 * per-image minimum (an OCI label or a #445-style manifest) and callers stay
 * the same. Returns `null` for a tag that isn't a version (e.g. `latest`),
 * and normalises a `v` prefix away so it can go straight into an npm spec.
 */
export function requiredCliVersion(imageTag: string): string | null {
  return semver.valid(imageTag);
}

function olderThanRequired(
  cliVersion: string,
  imageTag: string
): string | null {
  const required = requiredCliVersion(imageTag);
  // A CLI version semver can't parse (a hand edit, a dev-build stamp) must not
  // throw: the check warns, it never blocks the upgrade.
  if (required === null || semver.valid(cliVersion) === null) return null;
  return semver.lt(cliVersion, required) ? required : null;
}

/** Warning printed before an upgrade when the CLI is older than the image. */
export function cliVersionWarning(
  cliVersion: string,
  imageTag: string
): string | null {
  const required = olderThanRequired(cliVersion, imageTag);
  if (required === null) return null;
  return [
    `Warning: this CLI is ${cliVersion} but the target CMS version is ${imageTag}.`,
    `Update the CLI first:  pnpm add -g @boject/cli@${required}   (or: npx @boject/cli@${required} upgrade --to ${imageTag})`,
  ].join('\n');
}

/** One-line note added to a failed post-upgrade health check. */
export function cliVersionNote(
  cliVersion: string,
  imageTag: string
): string | null {
  const required = olderThanRequired(cliVersion, imageTag);
  if (required === null) return null;
  return `Note: this CLI (${cliVersion}) is older than the CMS (${imageTag}); an outdated CLI is a common cause of this failure. Update it with: pnpm add -g @boject/cli@${required}`;
}

/** One-line reminder ending a successful upgrade, where the warning has scrolled away. */
export function cliVersionReminder(
  cliVersion: string,
  imageTag: string
): string | null {
  const required = olderThanRequired(cliVersion, imageTag);
  if (required === null) return null;
  return `Reminder: this CLI (${cliVersion}) is older than the CMS (${imageTag}). Update it with: pnpm add -g @boject/cli@${required}`;
}
