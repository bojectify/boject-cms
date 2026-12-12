import { describe, expect, it } from 'vitest';
import {
  DOCKERIGNORE,
  renderDockerfile,
} from '../../src/templates/dockerfile.js';

const imageTag = 'ghcr.io/bojectify/boject-cms:0.0.3';

describe('renderDockerfile', () => {
  it('FROM is the image ref', () => {
    expect(renderDockerfile({ imageTag }).split('\n')).toContain(
      'FROM ghcr.io/bojectify/boject-cms:0.0.3'
    );
  });

  it('copies content-types owned by cms and sets BOJECT_SCHEMA_DIR', () => {
    const lines = renderDockerfile({ imageTag }).split('\n');
    expect(lines).toContain(
      'COPY --chown=cms:cms content-types/ /app/content-types/'
    );
    expect(lines).toContain('ENV BOJECT_SCHEMA_DIR=/app/content-types');
  });

  it('starts with the header comment', () => {
    const lines = renderDockerfile({ imageTag }).split('\n');
    expect(lines.slice(0, 3).every((l) => l.startsWith('#'))).toBe(true);
  });

  it('ends with a trailing newline', () => {
    expect(renderDockerfile({ imageTag }).endsWith('\n')).toBe(true);
  });
});

describe('DOCKERIGNORE', () => {
  it('.dockerignore is the allow-list', () => {
    expect(DOCKERIGNORE).toBe('*\n!content-types/\n');
  });
});
