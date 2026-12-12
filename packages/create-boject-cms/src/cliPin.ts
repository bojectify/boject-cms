import { IMAGE_TAG } from './version.js';

export const OFFICIAL_IMAGE = 'ghcr.io/bojectify/boject-cms';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * The `@boject/cli` version to pin in a scaffolded project: the image tag for
 * an official image with a semver tag, otherwise the default image's tag.
 */
export function scaffoldCliVersion(imageTag: string): string {
  const colon = imageTag.lastIndexOf(':');
  if (colon > imageTag.lastIndexOf('/')) {
    const name = imageTag.slice(0, colon);
    const tag = imageTag.slice(colon + 1);
    if (name === OFFICIAL_IMAGE && SEMVER.test(tag)) return tag;
  }
  return IMAGE_TAG.slice(IMAGE_TAG.lastIndexOf(':') + 1);
}
