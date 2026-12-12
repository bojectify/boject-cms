import { describe, expect, it } from 'vitest';
import { renderMcpConfig } from '../../src/templates/mcpConfig.js';

describe('renderMcpConfig', () => {
  it('emits the boject stdio MCP server config pinned to the CLI version', () => {
    const out = renderMcpConfig({ cliVersion: '0.0.4' });
    expect(JSON.parse(out)).toEqual({
      mcpServers: {
        boject: {
          command: 'npx',
          args: ['-y', '@boject/cli@0.0.4', 'mcp'],
        },
      },
    });
  });

  it('ends with a trailing newline and is deterministic', () => {
    const out = renderMcpConfig({ cliVersion: '0.0.4' });
    expect(out.endsWith('\n')).toBe(true);
    expect(out).toBe(renderMcpConfig({ cliVersion: '0.0.4' }));
  });
});
