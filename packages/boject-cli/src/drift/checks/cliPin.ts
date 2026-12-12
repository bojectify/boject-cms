import semver from 'semver';
import { imageName } from '../../dockerfile.js';
import {
  isPinManaged,
  PIN_FILES,
  readPinFile,
  type PinFile,
  type PinFileName,
} from '../../cliPin.js';
import { detectPackageManager } from '../../packageManager.js';
import { renderCliScriptLine } from '../scaffoldSnippets.js';
import type { DriftCheck, DriftContext } from '../types.js';
import { composeImage } from './composeImage.js';

const NOTES_VERSION = '0.0.4';

function tagOf(ref: string): string {
  return ref.slice(imageName(ref).length + 1);
}

function notRelease(tag: string): { skipped: string } {
  return {
    skipped: `image tag ${tag === '' ? '(none)' : tag} is not a release version`,
  };
}

/** The compose ref when the project's CLI pin is ours to advise on. */
function managedComposeRef(
  ctx: DriftContext
): { composeRef: string } | { skipped: string } {
  if (ctx.compose === null) return { skipped: 'no docker-compose.yml found' };
  const composeRef = composeImage(ctx);
  if (composeRef === null) {
    return { skipped: 'no services.cms.image in docker-compose.yml' };
  }
  if (!isPinManaged(composeRef)) {
    return {
      skipped: `CLI pin not managed: ${imageName(composeRef)} is not the official boject-cms image`,
    };
  }
  return { composeRef };
}

/** The pin file, null when absent, or a skip when it can't be read. */
async function readOrSkip(
  root: string,
  file: PinFileName
): Promise<{ pinFile: PinFile | null } | { skipped: string }> {
  try {
    return { pinFile: await readPinFile(root, file) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { skipped: `${file} unreadable: ${message}` };
  }
}

export const cliScript: DriftCheck = {
  id: 'cli-script',
  appliesFrom: null,
  severity: 'advice',
  async run(ctx) {
    const pre = managedComposeRef(ctx);
    if ('skipped' in pre) return pre;
    const read = await readOrSkip(ctx.root, 'package.json');
    if ('skipped' in read) return read;
    if (read.pinFile === null) return { skipped: 'no package.json found' };
    if (read.pinFile.pins.length > 0) return null;
    const tag = tagOf(ctx.imageRef ?? pre.composeRef);
    if (semver.valid(tag) !== tag) return notRelease(tag);
    const pm = detectPackageManager(ctx.shellEnv.npm_config_user_agent);
    return {
      title: 'No pinned boject CLI script in package.json',
      detail: [
        `A \`boject\` script that pins @boject/cli@${tag} keeps the CLI in step with your CMS image, and \`boject upgrade\` moves the pin for you.`,
        `Run upgrades with \`${pm.run('upgrade')}\`: \`${pm.name} upgrade\` is ${pm.name}'s own update command and never runs the script.`,
      ],
      snippets: [
        {
          file: 'package.json',
          text: `${renderCliScriptLine(pm, tag)},`,
        },
      ],
      notesVersion: NOTES_VERSION,
    };
  },
};

export const cliPinVersion: DriftCheck = {
  id: 'cli-pin-version',
  appliesFrom: null,
  severity: 'advice',
  async run(ctx) {
    const pre = managedComposeRef(ctx);
    if ('skipped' in pre) return pre;
    const composeTag = tagOf(pre.composeRef);
    if (semver.valid(composeTag) !== composeTag) return notRelease(composeTag);
    const files: PinFile[] = [];
    for (const name of PIN_FILES) {
      const read = await readOrSkip(ctx.root, name);
      if ('skipped' in read) return read;
      if (read.pinFile === null) {
        if (name === 'package.json') {
          return { skipped: 'no package.json found' };
        }
        continue;
      }
      files.push(read.pinFile);
    }
    const detail = files
      .map((f) => ({
        file: f.file,
        stale: f.pins.filter((p) => p !== composeTag),
      }))
      .filter((f) => f.stale.length > 0)
      .map(
        (f) =>
          `${f.file} pins @boject/cli@${f.stale.join(', @boject/cli@')}, but docker-compose.yml is ${composeTag}.`
      );
    if (detail.length === 0) return null;
    detail.push(
      'The next `boject upgrade` moves the pins along with the image.',
      `Set it to @boject/cli@${composeTag} to match now.`
    );
    return {
      title: "CLI pin doesn't match docker-compose.yml",
      detail,
      snippets: [],
      notesVersion: NOTES_VERSION,
    };
  },
};
