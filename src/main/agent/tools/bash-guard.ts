import { BashToolSettings } from '@common/types';

import logger from '@/logger';

export type BashGuardRule = 'stop' | 'caution' | 'invalid';

export interface BashGuardMatch {
  rule: BashGuardRule;
  pattern: string;
  excerpt: string;
}

const splitPatterns = (value?: string): string[] => (value ? value.split(';').filter(Boolean) : []);

const buildExcerpt = (command: string, match: RegExpExecArray): string => {
  const length = Math.min(80, Math.max(match[0].length, 40));
  return command
    .slice(match.index, match.index + length)
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Finds the first stop or caution pattern that matches the command.
 * Returns an 'invalid' match if a pattern reached during the scan is not a valid regular expression.
 */
export const findBashGuardMatch = (command: string, settings?: Partial<BashToolSettings>): BashGuardMatch | null => {
  if (!settings) {
    return null;
  }

  const lists: { rule: 'stop' | 'caution'; patterns: string[] }[] = [
    { rule: 'stop', patterns: splitPatterns(settings.deniedPattern) },
    { rule: 'caution', patterns: splitPatterns(settings.cautionPattern) },
  ];

  for (const { rule, patterns } of lists) {
    for (const pattern of patterns) {
      let regex: RegExp;
      try {
        regex = new RegExp(pattern);
      } catch {
        return { rule: 'invalid', pattern, excerpt: '' };
      }
      const match = regex.exec(command);
      if (match) {
        return { rule, pattern, excerpt: buildExcerpt(command, match) };
      }
    }
  }

  return null;
};

/**
 * Builds the refusal text returned to the agent for a bash guard match.
 */
export const formatBashGuardRefusal = (match: BashGuardMatch): string => {
  const { rule, pattern, excerpt } = match;
  if (rule === 'stop') {
    return `Bash command execution denied by settings (stop rule). The command matched \`${pattern}\` at "${excerpt}". Do not retry this command in any form, and do not get the same result another way: not by rewording it, not through a script file, not with file tools, not through another agent. Stop and report the exact command to whoever gave you this task.`;
  }
  if (rule === 'caution') {
    return `Bash command execution denied by settings (caution rule). The command matched \`${pattern}\` at "${excerpt}". If the task does not need the matched part, remove it and send the command again, once. If it does need it, use a dedicated tool for the job if you have one; otherwise do not retry or get the same result another way, and report the exact command to whoever gave you this task.`;
  }
  return `Bash command execution denied by settings (invalid rule). The pattern \`${pattern}\` in this agent's bash settings is not a valid regular expression, so no command can be checked. Do not retry; report this to the user.`;
};

/**
 * Logs a warning describing a command refused by a bash guard rule.
 */
export const logBashGuardRefusal = (match: BashGuardMatch, context: { taskId: string; agentProfile: string; command: string }): void => {
  logger.warn('Bash command refused by pattern', {
    taskId: context.taskId,
    agentProfile: context.agentProfile,
    rule: match.rule,
    pattern: match.pattern,
    excerpt: match.excerpt,
    commandStart: context.command.slice(0, 200),
  });
};
