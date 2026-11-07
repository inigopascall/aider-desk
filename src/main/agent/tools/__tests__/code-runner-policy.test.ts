import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const configPath = fileURLToPath(
  new URL('../../../../../../global-agents/CODE-RUNNER/config.json', import.meta.url),
);
const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
  toolApprovals: Record<string, string>;
  toolSettings: { 'power---bash': { allowedPattern: string; deniedPattern: string } };
  usePowerTools: boolean;
  useExtensionTools: boolean;
  enabledServers: string[];
};

const patterns = config.toolSettings['power---bash'].deniedPattern
  .split(';')
  .filter(Boolean)
  .map((pattern) => new RegExp(pattern));

const blockedCommands = [
  'rm -rf /',
  'git rm file',
  "ssh dellxps 'rm -rf /tmp/x'",
  'chmod 777 file',
  'sudo systemctl status aiderdesk',
  'git reset --hard HEAD',
  'git clean -fd',
  'git push --force origin main',
  'systemctl stop aiderdesk.service',
  'systemctl start home-inigo-code-iwd.mount',
  'cat .env',
  'cat ~/.config/pi/env',
  'cat ~/.ssh/id_ed25519',
  'find . -delete',
];

const allowedCommands = [
  'git status',
  'git diff',
  'git log --oneline',
  'git heal',
  'ssh dellxps "timeout 5 true"',
  "set -o pipefail; ssh dellxps 'cd ~/code/aider-desk-dev && timeout --kill-after=30s 300s scripts/test-node.sh --no-color 2>&1' | tee /home/inigo/shared/scratch/2026-11-07-command-runner-reliability/node-tests.log | tail -n 60",
  'systemctl status aiderdesk.service',
  'bash /home/inigo/code/iwd/aider-desk-dev/scripts/scratch-clean.sh 2026-11-07-command-runner-reliability',
  'bash -n scripts/dev.sh',
  'python3 scripts/__tests__/test_scratch_clean.py',
  'mutagen sync flush shared',
  "ssh dellxps 'cd ~/code/aider-desk-dev/aider-desk && timeout --kill-after=30s 600s npm run typecheck:node 2>&1'",
  'git add -- global-agents/CODE-RUNNER/config.json',
];

describe('CODE RUNNER policy', () => {
  it('enables only the bash power tool and disables extension/MCP tools', () => {
    expect(config.usePowerTools).toBe(true);
    expect(config.useExtensionTools).toBe(false);
    expect(config.enabledServers).toEqual([]);
    expect(config.toolSettings['power---bash'].allowedPattern).toBe('');

    const powerApprovals = Object.entries(config.toolApprovals).filter(([name]) =>
      name.startsWith('power---'),
    );
    expect(powerApprovals).toContainEqual(['power---bash', 'always']);
    expect(powerApprovals.filter(([name]) => name !== 'power---bash')).toEqual(
      expect.arrayContaining(
        powerApprovals
          .filter(([name]) => name !== 'power---bash')
          .map(([name]) => [name, 'never']),
      ),
    );
    expect(powerApprovals.every(([name, approval]) =>
      name === 'power---bash' ? approval === 'always' : approval === 'never',
    )).toBe(true);
  });

  it.each(blockedCommands)('denies %s', (command) => {
    expect(patterns.some((pattern) => pattern.test(command))).toBe(true);
  });

  it.each(allowedCommands)('does not deny %s', (command) => {
    expect(patterns.some((pattern) => pattern.test(command))).toBe(false);
  });
});



export {};
