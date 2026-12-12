import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { imageName } from './dockerfile.js';

export const OFFICIAL_IMAGE = 'ghcr.io/bojectify/boject-cms';

/** Files that may carry an exact `@boject/cli@<version>` pin. */
export const PIN_FILES = ['package.json', '.mcp.json'] as const;
export type PinFileName = (typeof PIN_FILES)[number];

// Exact semver (optional prerelease) only; the lookahead stops a partial
// match inside a longer version. `@latest`, `^x`, `~x` and bare never match.
const PIN_TOKEN =
  /@boject\/cli@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?![0-9A-Za-z.+-])/g;

/** Whether the compose cms image is the official one (tag ignored). */
export function isPinManaged(composeRef: string): boolean {
  return imageName(composeRef) === OFFICIAL_IMAGE;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The strings in the file's managed locations. */
function managedStrings(file: PinFileName, parsed: unknown): string[] {
  if (!isRecord(parsed)) return [];
  if (file === 'package.json') {
    if (!isRecord(parsed.scripts)) return [];
    return Object.values(parsed.scripts).filter(
      (v): v is string => typeof v === 'string'
    );
  }
  if (!isRecord(parsed.mcpServers)) return [];
  return Object.values(parsed.mcpServers).flatMap((server) =>
    isRecord(server) && Array.isArray(server.args)
      ? server.args.filter((a): a is string => typeof a === 'string')
      : []
  );
}

/**
 * Distinct pin versions in the managed locations, in order of appearance.
 * Throws SyntaxError on invalid JSON.
 */
export function findPins(file: PinFileName, content: string): string[] {
  const found = new Set<string>();
  for (const text of managedStrings(file, JSON.parse(content))) {
    for (const match of text.matchAll(PIN_TOKEN)) found.add(match[1]);
  }
  return [...found];
}

/** Set the version of every pin token anywhere in the text. */
export function rewritePins(content: string, version: string): string {
  return content.replace(PIN_TOKEN, () => `@boject/cli@${version}`);
}

export interface PinFile {
  file: PinFileName;
  content: string;
  pins: string[];
}

/** The pin file, or null when it does not exist. */
export async function readPinFile(
  root: string,
  file: PinFileName
): Promise<PinFile | null> {
  let content: string;
  try {
    content = await readFile(join(root, file), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  return { file, content, pins: findPins(file, content) };
}

export async function writePinFile(
  root: string,
  file: PinFileName,
  content: string
): Promise<void> {
  await writeFile(join(root, file), content);
}
