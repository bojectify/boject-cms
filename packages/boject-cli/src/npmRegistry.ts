/** How long to wait for the npm registry before treating a version as unknown. */
export const NPM_LOOKUP_TIMEOUT_MS = 5000;

export type NpmLookup =
  | { available: true }
  | { available: false; reason: string };

/**
 * Asks the npm registry whether `@boject/cli@<version>` exists. Never throws:
 * a timeout, a network error or any non-200 status is reported as
 * `available: false` with a human-readable reason.
 */
export async function cliVersionOnNpm(
  version: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<NpmLookup> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? NPM_LOOKUP_TIMEOUT_MS;
  const url = `https://registry.npmjs.org/@boject%2fcli/${version}`;
  try {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Release the connection; the body is never read.
    void res.body?.cancel().catch(() => {});
    if (res.status === 200) return { available: true };
    return { available: false, reason: `HTTP ${res.status}` };
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      return { available: false, reason: `timed out after ${timeoutMs}ms` };
    }
    return {
      available: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
