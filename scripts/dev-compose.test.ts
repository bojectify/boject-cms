import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// #654: `redis` and `meilisearch` join `db`'s network, so they have to be
// recreated whenever `db` is. The host shims run `docker compose up -d dev`,
// which only touches `dev` and what it depends on.
const compose = readFileSync(
  new URL('../docker-compose.yml', import.meta.url),
  'utf8'
);

/** Each service's lines, without comments, keyed by service name. */
function services(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current: string[] | undefined;
  let inServices = false;
  for (const line of compose.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\S/.test(line)) {
      inServices = line.startsWith('services:');
      continue;
    }
    if (!inServices) continue;
    const name = /^ {2}([\w-]+):\s*$/.exec(line)?.[1];
    if (name) {
      current = [];
      found.set(name, current);
    } else {
      current?.push(line);
    }
  }
  return found;
}

function dependencies(lines: string[]): string[] {
  const start = lines.findIndex((line) => /^ {4}depends_on:\s*$/.test(line));
  if (start === -1) return [];
  const names: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const name = /^ {6}- ([\w-]+)\s*$/.exec(line)?.[1];
    if (!name) break;
    names.push(name);
  }
  return names;
}

describe('docker-compose.yml (#654)', () => {
  it("starts everything on db's network whenever dev is started", () => {
    const all = services();
    const sidecars = [...all]
      .filter(([name]) => name !== 'dev')
      .filter(([, lines]) =>
        lines.some((line) => /network_mode: 'service:db'/.test(line))
      )
      .map(([name]) => name);

    expect(sidecars).toEqual(expect.arrayContaining(['meilisearch', 'redis']));
    expect(dependencies(all.get('dev') ?? [])).toEqual(
      expect.arrayContaining(['db', ...sidecars])
    );
  });

  it('pins the db image, so a pull elsewhere cannot replace the container', () => {
    const image = services()
      .get('db')
      ?.find((line) => line.trim().startsWith('image:'));
    expect(image).toMatch(/postgres:17[\w.-]*@sha256:[0-9a-f]{64}/);
  });
});
