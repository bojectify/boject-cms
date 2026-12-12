const HEADER = [
  "# Deployable image: the pinned CMS image plus this project's content-types/,",
  '# which the CMS applies to the database on every boot.',
  '# `boject upgrade` keeps the FROM tag in step with docker-compose.yml.',
].join('\n');

export function renderDockerfile({ imageTag }: { imageTag: string }): string {
  return `${HEADER}
FROM ${imageTag}
COPY --chown=cms:cms content-types/ /app/content-types/
ENV BOJECT_SCHEMA_DIR=/app/content-types
`;
}

/** Allow-list: the build context is only content-types/. */
export const DOCKERIGNORE = '*\n!content-types/\n';
