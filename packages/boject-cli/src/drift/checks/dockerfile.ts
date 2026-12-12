import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { findFromLines, imageName, readDockerfile } from '../../dockerfile.js';
import {
  DOCKERIGNORE_SNIPPET,
  renderDockerfileSnippet,
} from '../scaffoldSnippets.js';
import type { DriftCheck, DriftContext } from '../types.js';

const NOTES_VERSION = '0.0.4';

const ENV_LEAK_DETAIL =
  'Without a .dockerignore, `docker build` sends everything in the project, including .env, to the builder.';

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** The compose `services.cms.image` ref, or null when absent. */
function composeImage(ctx: DriftContext): string | null {
  const services = ctx.compose?.services;
  if (!isRecord(services)) return null;
  const cms = services.cms;
  if (!isRecord(cms)) return null;
  return typeof cms.image === 'string' && cms.image !== '' ? cms.image : null;
}

/**
 * Every check here needs the compose cms image (to know which FROM lines are
 * ours) and the ref snippets should name; without them, skip.
 */
function preconditions(
  ctx: DriftContext
): { composeRef: string; imageRef: string } | { skipped: string } {
  if (ctx.compose === null) return { skipped: 'no docker-compose.yml found' };
  const composeRef = composeImage(ctx);
  if (composeRef === null) {
    return { skipped: 'no services.cms.image in docker-compose.yml' };
  }
  if (ctx.imageRef === null) {
    return { skipped: "couldn't determine the CMS image to build FROM" };
  }
  return { composeRef, imageRef: ctx.imageRef };
}

/**
 * The Dockerfile text (null when absent), or a skip when it exists but can't
 * be read: drift advice must never fail the command.
 */
async function readDockerfileOrSkip(
  root: string
): Promise<{ content: string | null } | { skipped: string }> {
  try {
    return { content: await readDockerfile(root) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { skipped: `Dockerfile unreadable: ${message}` };
  }
}

async function hasDockerignore(root: string): Promise<boolean> {
  try {
    await access(join(root, '.dockerignore'));
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

export const deployDockerfile: DriftCheck = {
  id: 'deploy-dockerfile',
  appliesFrom: null,
  severity: 'advice',
  async run(ctx) {
    const pre = preconditions(ctx);
    if ('skipped' in pre) return pre;
    const df = await readDockerfileOrSkip(ctx.root);
    if ('skipped' in df) return df;
    if (df.content !== null) return null;
    const snippets = [
      { file: 'Dockerfile', text: renderDockerfileSnippet(pre.imageRef) },
    ];
    if (!(await hasDockerignore(ctx.root))) {
      snippets.push({ file: '.dockerignore', text: DOCKERIGNORE_SNIPPET });
    }
    return {
      title: 'No Dockerfile to deploy your content types',
      detail: [
        'A Dockerfile that builds FROM the CMS image and copies content-types/ lets you deploy the image with your schema baked in.',
        ENV_LEAK_DETAIL,
      ],
      snippets,
      notesVersion: NOTES_VERSION,
    };
  },
};

export const dockerignoreMissing: DriftCheck = {
  id: 'dockerignore-missing',
  appliesFrom: null,
  severity: 'warning',
  async run(ctx) {
    const pre = preconditions(ctx);
    if ('skipped' in pre) return pre;
    const df = await readDockerfileOrSkip(ctx.root);
    if ('skipped' in df) return df;
    if (df.content === null) return null;
    if (await hasDockerignore(ctx.root)) return null;
    return {
      title: 'No .dockerignore next to your Dockerfile',
      detail: [ENV_LEAK_DETAIL],
      snippets: [{ file: '.dockerignore', text: DOCKERIGNORE_SNIPPET }],
      notesVersion: NOTES_VERSION,
    };
  },
};

export const dockerfileFromTag: DriftCheck = {
  id: 'dockerfile-from-tag',
  appliesFrom: null,
  severity: 'warning',
  async run(ctx) {
    const pre = preconditions(ctx);
    if ('skipped' in pre) return pre;
    const { composeRef, imageRef } = pre;
    const df = await readDockerfileOrSkip(ctx.root);
    if ('skipped' in df) return df;
    const content = df.content;
    if (content === null) return null;
    const lines = findFromLines(content, composeRef);
    if (lines.length === 0) {
      return {
        skipped: `Dockerfile doesn't build FROM ${imageName(composeRef)} with a plain tag`,
      };
    }
    const composeTag = composeRef.slice(imageName(composeRef).length + 1);
    const stale = lines.filter((l) => l.tag !== composeTag);
    if (stale.length === 0) return null;
    const fromTags = [...new Set(stale.map((l) => l.tag ?? '(no tag)'))];
    return {
      title: "Dockerfile FROM doesn't match docker-compose.yml",
      detail: [
        `Dockerfile FROM is ${fromTags.join(', ')}, but docker-compose.yml is ${composeTag}.`,
        '`boject upgrade` keeps them in step. Replace the existing `FROM` line with the one below. Do not add a second `FROM`: the last stage is the image that ships, and a bare CMS image has no `content-types/`.',
      ],
      snippets: [{ file: 'Dockerfile', text: `FROM ${imageRef}` }],
      notesVersion: NOTES_VERSION,
    };
  },
};
