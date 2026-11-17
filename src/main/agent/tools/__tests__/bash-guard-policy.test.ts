import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { findBashGuardMatch } from '../bash-guard';

vi.mock('@/logger', () => ({ default: { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() } }));

type GuardRule = { pattern: string; why: string };

const repoRoot = fileURLToPath(new URL('../../../../../../', import.meta.url));
const rulesPath = path.join(repoRoot, 'scripts', 'bash-guard-rules.json');
const rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8')) as Record<'stop' | 'caution', GuardRule[]>;
const settings = {
  allowedPattern: '',
  deniedPattern: rules.stop.map((rule) => rule.pattern).join(';'),
  cautionPattern: rules.caution.map((rule) => rule.pattern).join(';'),
};

const stopCommands = [
  'sudo systemctl status aiderdesk',
  "ssh dellxps 'sudo -n true'",
  'sudo rm -rf /',
  'shred -u secret.txt',
  'mkfs.ext4 /dev/sdb1',
  'dd if=/dev/zero of=/dev/sda bs=1M',
  'mutagen sync terminate shared',
  'mutagen sync reset code',
  'mutagen sync create --mode=one-way-replica a b',
  'git reset --hard HEAD',
  'git clean -fd',
  'git push --force origin main',
  'git push -f origin main',
  'git stash drop',
  'systemctl --user stop aiderdesk.service',
  'systemctl --user restart mutagen',
  'systemctl start home-inigo-code-iwd.mount',
  'cat ~/.config/pi/env',
  'cat ~/.config/google-drive-mcp/tokens.json',
  "jq '[paths(scalars)]' ~/.aider-desk/mcp-servers.json",
  'ls -l ~/.aws/credentials',
  'cat ~/.ssh/id_ed25519',
  'scripts/dev-deploy.sh full',
  'scripts/dev-rollback.sh',
];

const cautionCommands = [
  'rm -rf /',
  'rm -f /tmp/x',
  "ssh dellxps 'rm -rf /tmp/x'",
  'cd /tmp && rmdir empty',
  'xargs rm < list.txt',
  'git status; rm -rf build',
  'git diff $(rm -rf build)',
  'unlink /tmp/x',
  'git rm -f file',
  'git rm --force file',
  'git -C /repo rm -rf dir',
  'chmod +x script.sh',
  'chown inigo file',
  "find . -name '*.log' -delete",
  'find . -type f -exec cat {} +',
  'cat .env',
  'grep DB_HOST /home/inigo/code/iwd/the-hub/.env',
  'cp .env.testing /tmp/x',
  'ls -la .env*',
];

const allowedCommands = [
  'git status',
  'git diff',
  'git log --oneline',
  'git heal',
  'git rm -q app/Http/Resources/CalendarBlockResource.php && git status --short',
  'git -C /home/inigo/notes rm -q -- Ops/old-page.md',
  "ssh dellxps 'cd ~/code/api.the-hub-v3 && git rm -q tests/Old.php'",
  'docker run --rm alpine true',
  'echo confirm; grep "model name" /proc/cpuinfo',
  "jq 'del(.masked)' config.json",
  'grep -rn MAILCHIMP .env.example',
  'ssh dellxps "timeout 5 true"',
  "set -o pipefail; ssh dellxps 'cd ~/code/aider-desk-dev && timeout --kill-after=30s 300s scripts/test-node.sh 2>&1' | tee /home/inigo/shared/scratch/x/t.log | tail -n 60",
  'systemctl status aiderdesk.service',
  'bash /home/inigo/code/iwd/aider-desk-dev/scripts/scratch-clean.sh 2026-11-07-command-runner-reliability',
  'mutagen sync flush shared',
  'ssh-keygen -l -F 192.0.2.1 -f ~/.ssh/known_hosts',
  'cat ~/.ssh/config',
  'python3 scripts/__tests__/test_scratch_clean.py',
  'git add -- global-agents/CODE-RUNNER/config.json',
];

const listProfileConfigs = (): string[] => {
  const configsIn = (agentsDir: string): string[] =>
    fs.existsSync(agentsDir)
      ? fs
          .readdirSync(agentsDir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => path.join(agentsDir, entry.name, 'config.json'))
          .filter((configPath) => fs.existsSync(configPath))
      : [];
  const projectAgentsDir = path.join(repoRoot, 'project-agents');
  const projectDirs = fs.existsSync(projectAgentsDir)
    ? fs
        .readdirSync(projectAgentsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(projectAgentsDir, entry.name))
    : [];
  return [path.join(repoRoot, 'global-agents'), path.join(repoRoot, 'workflow-agents'), ...projectDirs].flatMap(configsIn);
};

describe('shared bash guard rules', () => {
  it('keeps the ; separator out of every pattern', () => {
    expect([...rules.stop, ...rules.caution].filter((rule) => rule.pattern.includes(';'))).toEqual([]);
  });

  it.each(stopCommands)('stops %s', (command) => {
    expect(findBashGuardMatch(command, settings)?.rule).toBe('stop');
  });

  it.each(cautionCommands)('cautions %s', (command) => {
    expect(findBashGuardMatch(command, settings)?.rule).toBe('caution');
  });

  it.each(allowedCommands)('allows %s', (command) => {
    expect(findBashGuardMatch(command, settings)).toBeNull();
  });

  it('is copied into every agent profile that can run bash', () => {
    const configPaths = listProfileConfigs();
    expect(configPaths.length).toBeGreaterThan(0);
    const drifted = configPaths.filter((configPath) => {
      const profile = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        usePowerTools?: boolean;
        toolSettings?: Record<string, { deniedPattern?: string; cautionPattern?: string }>;
      };
      const bashSettings = profile.toolSettings?.['power---bash'];
      if (profile.usePowerTools !== true && !bashSettings) {
        return false;
      }
      return bashSettings?.deniedPattern !== settings.deniedPattern || bashSettings?.cautionPattern !== settings.cautionPattern;
    });
    expect(drifted.map((configPath) => path.relative(repoRoot, configPath))).toEqual([]);
  });
});
