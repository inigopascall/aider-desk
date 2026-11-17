import { describe, expect, it, vi } from 'vitest';

import { findBashGuardMatch, formatBashGuardRefusal, logBashGuardRefusal } from '../bash-guard';

import logger from '@/logger';

vi.mock('@/logger', () => ({ default: { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() } }));

describe('bash-guard', () => {
  it('matches word-bounded denied patterns only', () => {
    const settings = { deniedPattern: '\\brm\\b;\\bchown\\b;\\bchgrp\\b;\\bchmod\\b' };
    expect(findBashGuardMatch('echo confirm', settings)).toBeNull();
    expect(findBashGuardMatch('cat /proc/cpuinfo | grep "model name"', settings)).toBeNull();
    expect(findBashGuardMatch('chmodx foo', settings)).toBeNull();
    const match = findBashGuardMatch('rm -f /tmp/x', settings);
    expect(match?.rule).toBe('stop');
    expect(match?.pattern).toBe('\\brm\\b');
  });

  it('returns stop when both denied and caution match', () => {
    const match = findBashGuardMatch('sudo ls', { deniedPattern: '\\bsudo\\b', cautionPattern: '\\bls\\b' });
    expect(match?.rule).toBe('stop');
  });

  it('returns caution when only a caution entry matches', () => {
    const match = findBashGuardMatch('git push', { deniedPattern: '\\brm\\b', cautionPattern: 'nope;\\bpush\\b' });
    expect(match?.rule).toBe('caution');
    expect(match?.pattern).toBe('\\bpush\\b');
  });

  it('returns null when nothing matches or settings are empty', () => {
    expect(findBashGuardMatch('ls', { deniedPattern: '\\brm\\b', cautionPattern: '\\bsudo\\b' })).toBeNull();
    expect(findBashGuardMatch('rm x', undefined)).toBeNull();
    expect(findBashGuardMatch('rm x', { deniedPattern: '', cautionPattern: '' })).toBeNull();
  });

  it('returns invalid for an invalid entry in either list', () => {
    const denied = findBashGuardMatch('ls', { deniedPattern: '(' });
    expect(denied).toEqual({ rule: 'invalid', pattern: '(', excerpt: '' });
    const caution = findBashGuardMatch('ls', { deniedPattern: '\\brm\\b', cautionPattern: '(' });
    expect(caution).toEqual({ rule: 'invalid', pattern: '(', excerpt: '' });
  });

  it('builds a single-line excerpt of limited length', () => {
    const match = findBashGuardMatch('sudo -n true\n&& echo ok', { deniedPattern: '\\bsudo\\b' });
    expect(match?.excerpt).not.toContain('\n');
    const long = findBashGuardMatch(`sudo ${'a'.repeat(500)}`, { deniedPattern: '\\bsudo\\b' });
    expect(long!.excerpt.length).toBeLessThanOrEqual(80);
  });

  it('formats refusals for each rule', () => {
    const matches = [
      { rule: 'stop' as const, pattern: '\\bsudo\\b', excerpt: 'sudo -n true' },
      { rule: 'caution' as const, pattern: '\\bpush\\b', excerpt: 'push origin' },
      { rule: 'invalid' as const, pattern: '(', excerpt: '' },
    ];
    for (const match of matches) {
      const text = formatBashGuardRefusal(match);
      expect(text.startsWith('Bash command execution denied by settings (')).toBe(true);
      expect(text).toContain(match.pattern);
      expect(text.toLowerCase()).not.toContain('denied by user');
    }
    const stop = findBashGuardMatch('sudo -n true', { deniedPattern: 'foo;\\bsudo\\b' })!;
    expect(formatBashGuardRefusal(stop)).not.toContain('foo');
  });

  it('logs a refusal once with context', () => {
    const command = 'x'.repeat(300);
    logBashGuardRefusal({ rule: 'stop', pattern: 'x', excerpt: 'xxx' }, { taskId: 't1', agentProfile: 'p1', command });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('Bash command refused by pattern', {
      taskId: 't1',
      agentProfile: 'p1',
      rule: 'stop',
      pattern: 'x',
      excerpt: 'xxx',
      commandStart: 'x'.repeat(200),
    });
  });
});
