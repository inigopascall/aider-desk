import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const configPath = fileURLToPath(new URL('../../../../../../global-agents/CODE-RUNNER/config.json', import.meta.url));
const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
  toolApprovals: Record<string, string>;
  toolSettings: { 'power---bash': { allowedPattern: string; deniedPattern: string } };
  usePowerTools: boolean;
  useExtensionTools: boolean;
  enabledServers: string[];
};

describe('CODE RUNNER policy', () => {
  it('enables only the bash power tool and disables extension/MCP tools', () => {
    expect(config.usePowerTools).toBe(true);
    expect(config.useExtensionTools).toBe(false);
    expect(config.enabledServers).toEqual([]);
    expect(config.toolSettings['power---bash'].allowedPattern).toBe('');

    const powerApprovals = Object.entries(config.toolApprovals).filter(([name]) => name.startsWith('power---'));
    expect(powerApprovals).toContainEqual(['power---bash', 'always']);
    expect(powerApprovals.filter(([name]) => name !== 'power---bash')).toEqual(
      expect.arrayContaining(powerApprovals.filter(([name]) => name !== 'power---bash').map(([name]) => [name, 'never'])),
    );
    expect(powerApprovals.every(([name, approval]) => (name === 'power---bash' ? approval === 'always' : approval === 'never'))).toBe(true);
  });
});

export {};
