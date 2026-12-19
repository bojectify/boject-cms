import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setup as nuxtTestSetup } from '@nuxt/test-utils/e2e';
import { resolveWorkerId } from './workerScope';

/**
 * `setup()` from `@nuxt/test-utils/e2e`, building into this worker's own
 * `.nuxt-test-<id>` folder (#409). Integration tests must import it from here.
 *
 * By default test-utils builds into a new random folder per test file and
 * deletes it afterwards. That delete can race a late write from the build and
 * fail the file with ENOTEMPTY after all its tests passed. test-utils only
 * deletes folders it created, so the folder has to exist before it runs.
 */
export async function setup(
  options: Parameters<typeof nuxtTestSetup>[0] = {}
): Promise<void> {
  const id = resolveWorkerId();
  const buildDir = fileURLToPath(
    new URL(
      id === null ? '../.nuxt-test' : `../.nuxt-test-${id}`,
      import.meta.url
    )
  );
  mkdirSync(buildDir, { recursive: true });
  await nuxtTestSetup({ ...options, buildDir });
}
