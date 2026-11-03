import { promises as fs } from 'node:fs';
import path from 'node:path';

import { QuickChatError } from './errors';

import type { QuickChat } from '@common/types';

import { AIDER_DESK_TASKS_DIR } from '@/constants';
import logger from '@/logger';
import { withLock } from '@/utils';
import { atomicWriteJsonFile } from '@/utils/atomic-write';

const validateTaskId = (taskId: string): void => {
  if (!taskId || taskId === '..' || taskId.includes('/') || taskId.includes('\\')) {
    throw new QuickChatError('invalid', 'Invalid task ID.');
  }
};

const readUnlocked = async (filePath: string): Promise<QuickChat[]> => {
  let contents: string;
  try {
    contents = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    value = undefined;
  }

  if (
    value === undefined ||
    typeof value !== 'object' ||
    value === null ||
    (value as { version?: unknown }).version !== 1 ||
    !Array.isArray((value as { chats?: unknown }).chats)
  ) {
    const corruptPath = path.join(path.dirname(filePath), `quick-chats.corrupt-${Date.now()}.json`);
    await fs.rename(filePath, corruptPath);
    logger.warn('Invalid quick-chat store moved aside', { filePath, corruptPath });
    return [];
  }

  return (value as { chats: QuickChat[] }).chats;
};

export const getQuickChatsPath = (baseDir: string, taskId: string): string => {
  validateTaskId(taskId);
  return path.resolve(path.join(baseDir, AIDER_DESK_TASKS_DIR, taskId, 'quick-chats.json'));
};

export const readQuickChats = async (baseDir: string, taskId: string): Promise<QuickChat[]> => {
  const filePath = getQuickChatsPath(baseDir, taskId);
  return withLock(`quick-chat:${filePath}`, async () => {
    const chats = await readUnlocked(filePath);
    return [...chats].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  });
};

export const updateQuickChats = async <T>(baseDir: string, taskId: string, update: (chats: QuickChat[]) => { chats: QuickChat[]; result: T }): Promise<T> => {
  const filePath = getQuickChatsPath(baseDir, taskId);
  return withLock(`quick-chat:${filePath}`, async () => {
    const current = await readUnlocked(filePath);
    const updated = update(current);
    await atomicWriteJsonFile(filePath, { version: 1, chats: updated.chats });
    return updated.result;
  });
};

export const deleteQuickChat = async (baseDir: string, taskId: string, chatId: string): Promise<void> => {
  await updateQuickChats(baseDir, taskId, (chats) => {
    if (!chats.some((chat) => chat.id === chatId)) {
      throw new QuickChatError('not-found', 'This chat was not found.');
    }
    return { chats: chats.filter((chat) => chat.id !== chatId), result: undefined };
  });
};
