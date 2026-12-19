import { describe, it, expect, beforeAll } from 'vitest';
import { fetch, url } from '@nuxt/test-utils/e2e';
import { setup } from '../../test/nuxtSetup';
import { TEST_USERNAME, TEST_PASSWORD } from '../test/credentials';
import { resetRateLimitStore } from '../utils/rateLimit';
import { FIELD_TYPES } from '../../utils/fieldTypes';

let _sessionCookie: string | null = null;

async function getSessionCookie(): Promise<string> {
  if (_sessionCookie) return _sessionCookie;
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: TEST_USERNAME,
      password: TEST_PASSWORD,
    }),
    headers: { 'Content-Type': 'application/json' },
  });
  const cookies = response.headers.getSetCookie();
  _sessionCookie = cookies.join('; ');
  return _sessionCookie;
}

describe('CSRF Origin check', async () => {
  await setup({ dev: true });

  let typeId: string;

  beforeAll(async () => {
    resetRateLimitStore();

    // Create a throwaway content type for the PUT probes below. We use a
    // nonce-suffixed name so parallel test files don't collide. POST must go
    // through the session cookie — API keys are read-only.
    const nonce = Math.random().toString(36).slice(2, 10);
    const createRes = await fetch('/api/content-types', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: await getSessionCookie(),
      },
      body: JSON.stringify({
        name: `Csrf Probe ${nonce}`,
        identifier: `CsrfProbe${nonce}`,
        fields: [
          {
            identifier: 'title',
            name: 'Title',
            type: FIELD_TYPES.ENTRY_TITLE,
            required: true,
          },
        ],
      }),
    });
    if (createRes.status !== 201) {
      throw new Error(
        `CSRF test setup: POST failed (${createRes.status}): ${await createRes.text()}`
      );
    }
    const created = (await createRes.json()) as { id: string };
    typeId = created.id;
  });

  it('rejects a mutating request with a foreign Origin header', async () => {
    const response = await fetch(`/api/content-types/${typeId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
        Cookie: await getSessionCookie(),
      },
      body: JSON.stringify({ description: 'foreign-origin probe' }),
    });
    expect(response.status).toBe(403);
  });

  it('allows a mutating request from the same Origin', async () => {
    // Use the test-utils `url()` helper to get the actual test server URL
    // (it runs on 127.0.0.1:<random-port>). Origin must match exactly the
    // Host header the server sees.
    const fullUrl = new URL(url('/'));
    const baseUrl = `${fullUrl.protocol}//${fullUrl.host}`;
    const response = await fetch(`/api/content-types/${typeId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: await getSessionCookie(),
      },
      body: JSON.stringify({ description: 'same-origin probe' }),
    });
    expect(response.status).toBe(200);
  });

  it('allows a Bearer request without an Origin header (server-to-server, e.g. API key)', async () => {
    // CSRF only guards mutations; a token-authed read with no browser Origin is
    // served normally. Admin content is session-only since #257, so this probes
    // the public read surface, where API keys are valid.
    const response = await fetch('/api/public/entries?contentType=Anything', {
      headers: {
        Authorization: `Bearer boject_test_key_for_integration_tests_only`,
      },
    });
    expect(response.status).toBe(200);
  });

  describe('Bearer auth bypass for public writes (#172/#257)', () => {
    it('skips Origin/Referer check on POST /api/public/entries with Bearer auth', async () => {
      // CSRF middleware bypasses the Origin/Referer check when the request
      // carries a Bearer API key — the public write surface relies on this
      // (machine consumers send no/foreign browser Origin). Admin /api/entries
      // is session-only since #257, so this probes the token-valid public write.
      const res = await fetch('/api/public/entries', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer boject_test_key_for_integration_tests_only',
          'Content-Type': 'application/json',
          // Deliberately mismatched Origin to confirm the Bearer bypass.
          Origin: 'https://attacker.example.com',
        },
        body: JSON.stringify({}),
      });
      // CSRF would have returned 403 with a clear "Origin mismatch" message.
      // We assert (a) the status isn't 403, AND (b) if there IS an error body,
      // it doesn't reference origin/referer/CSRF — a 400 for the empty body is
      // expected and fine (it proves the request reached the handler, i.e. CSRF
      // let it through).
      expect(res.status).not.toBe(403);
      if (res.status >= 400) {
        const body = (await res.json()) as {
          message?: string;
          statusMessage?: string;
          data?: { error?: string };
        };
        const messages = [
          body.message ?? '',
          body.statusMessage ?? '',
          body.data?.error ?? '',
        ].join(' ');
        expect(messages).not.toMatch(/origin|referer/i);
        expect(messages).not.toMatch(/csrf/i);
      }
    });
  });
});
