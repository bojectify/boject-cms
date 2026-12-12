import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface FromMatch {
  /** 0-based line index. */
  line: number;
  /** The line without its trailing `\r`. */
  text: string;
  /** The image tag, or null when the FROM line is untagged. */
  tag: string | null;
}

// 1: prefix up to the image, 2: image token, 3: remainder (optional AS name)
const FROM_LINE =
  /^(\s*FROM(?:\s+--platform=\S+)?\s+)(\S+)((?:\s+AS\s+\S+)?\s*)$/i;

function splitRef(ref: string): { name: string; tag: string | null } {
  // The tag colon is the last `:` after the last `/`; a registry port colon
  // sits before a `/`, so it never counts.
  const colon = ref.lastIndexOf(':');
  if (colon > ref.lastIndexOf('/')) {
    return { name: ref.slice(0, colon), tag: ref.slice(colon + 1) };
  }
  return { name: ref, tag: null };
}

/** The image ref without its tag. */
export function imageName(ref: string): string {
  return splitRef(ref).name;
}

function parseOurs(
  rawLine: string,
  composeRef: string
): { match: RegExpMatchArray; tag: string | null } | null {
  const text = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  const match = FROM_LINE.exec(text);
  if (!match) return null;
  const token = match[2];
  if (token.includes('@') || token.includes('$')) return null;
  const { name, tag } = splitRef(token);
  if (name !== imageName(composeRef)) return null;
  return { match, tag };
}

/** FROM lines whose image (minus tag) is the compose cms image. */
export function findFromLines(
  content: string,
  composeRef: string
): FromMatch[] {
  const out: FromMatch[] = [];
  content.split('\n').forEach((raw, line) => {
    const ours = parseOurs(raw, composeRef);
    if (!ours) return;
    out.push({
      line,
      text: raw.endsWith('\r') ? raw.slice(0, -1) : raw,
      tag: ours.tag,
    });
  });
  return out;
}

/** Set the tag on every matching FROM line; all other bytes are preserved. */
export function rewriteFromTags(
  content: string,
  composeRef: string,
  targetTag: string
): string {
  return content
    .split('\n')
    .map((raw) => {
      const ours = parseOurs(raw, composeRef);
      if (!ours) return raw;
      const [, prefix, token, rest] = ours.match;
      const cr = raw.endsWith('\r') ? '\r' : '';
      return `${prefix}${imageName(token)}:${targetTag}${rest}${cr}`;
    })
    .join('\n');
}

/** The project's Dockerfile, or null when it does not exist. */
export async function readDockerfile(root: string): Promise<string | null> {
  try {
    return await readFile(join(root, 'Dockerfile'), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function writeDockerfile(
  root: string,
  content: string
): Promise<void> {
  await writeFile(join(root, 'Dockerfile'), content);
}
