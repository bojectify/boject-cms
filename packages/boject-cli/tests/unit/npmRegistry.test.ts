import { describe, expect, it } from 'vitest';
import {
  NPM_LOOKUP_TIMEOUT_MS,
  cliVersionOnNpm,
} from '../../src/npmRegistry.js';

function okResponse(status: number): Response {
  return new Response(null, { status });
}

describe('cliVersionOnNpm', () => {
  it('exports a 5000 ms default timeout', () => {
    expect(NPM_LOOKUP_TIMEOUT_MS).toBe(5000);
  });

  it('requests the exact registry URL for the version', async () => {
    let requested: string | undefined;
    const fetchImpl = (async (url: string | URL | Request) => {
      requested = String(url);
      return okResponse(200);
    }) as typeof fetch;

    await cliVersionOnNpm('0.0.4', { fetchImpl });

    expect(requested).toBe('https://registry.npmjs.org/@boject%2fcli/0.0.4');
  });

  it('reports available on HTTP 200', async () => {
    const fetchImpl = (async () => okResponse(200)) as typeof fetch;

    await expect(cliVersionOnNpm('0.0.4', { fetchImpl })).resolves.toEqual({
      available: true,
    });
  });

  it('reports unavailable with the status on HTTP 404', async () => {
    const fetchImpl = (async () => okResponse(404)) as typeof fetch;

    await expect(cliVersionOnNpm('0.0.4', { fetchImpl })).resolves.toEqual({
      available: false,
      reason: 'HTTP 404',
    });
  });

  it('maps a network error to its message', async () => {
    const fetchImpl = (async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    }) as typeof fetch;

    await expect(cliVersionOnNpm('0.0.4', { fetchImpl })).resolves.toEqual({
      available: false,
      reason: 'getaddrinfo ENOTFOUND',
    });
  });

  it('maps a timeout to a timed-out reason without hanging', async () => {
    // Mirrors real fetch: rejects with the signal's reason once it aborts.
    const fetchImpl = ((
      _url: string | URL | Request,
      init?: { signal?: AbortSignal }
    ) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(init.signal?.reason)
        );
      })) as typeof fetch;

    const started = Date.now();
    const result = await cliVersionOnNpm('0.0.4', {
      fetchImpl,
      timeoutMs: 20,
    });

    expect(result).toEqual({
      available: false,
      reason: 'timed out after 20ms',
    });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
