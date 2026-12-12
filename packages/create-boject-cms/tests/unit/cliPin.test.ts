import { describe, expect, it } from 'vitest';
import { OFFICIAL_IMAGE, scaffoldCliVersion } from '../../src/cliPin.js';
import { IMAGE_TAG } from '../../src/version.js';

const DEFAULT_TAG = IMAGE_TAG.split(':').pop();

describe('scaffoldCliVersion', () => {
  it('exposes the official image name', () => {
    expect(OFFICIAL_IMAGE).toBe('ghcr.io/bojectify/boject-cms');
  });

  it.each([
    ['ghcr.io/bojectify/boject-cms:0.0.2', '0.0.2'],
    ['ghcr.io/bojectify/boject-cms:0.0.1-rc.2', '0.0.1-rc.2'],
    ['ghcr.io/bojectify/boject-cms:latest', DEFAULT_TAG],
    ['localhost:5555/boject/cms:dev', DEFAULT_TAG],
    ['acme/site:1.3.0', DEFAULT_TAG],
    ['localhost:5000/ghcr.io/bojectify/boject-cms:0.0.2', DEFAULT_TAG],
  ])('%s -> %s', (image, expected) => {
    expect(scaffoldCliVersion(image)).toBe(expected);
  });
});
