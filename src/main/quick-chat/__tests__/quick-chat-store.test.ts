import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { QuickChatError } from '../errors';
import { deleteQuickChat, getQuickChatsPath, readQuickChats, updateQuickChats } from '../quick-chat-store';

import type { QuickChat } from '@common/types';

vi.mock('@/logger', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

let baseDir: string;
const chat = (id: string, createdAt: string): QuickChat => ({ id, messageId: 'message', createdAt, updatedAt: createdAt, turns: [] });

beforeEach(async () => {
  baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quick-chat-test-'));
});
afterEach(async () => {
  await fs.rm(baseDir, { recursive: true, force: true });
});

describe('quick-chat store', () => {
  it('reads missing stores and round-trips the versioned container chronologically', async () => {
    expect(await readQuickChats(baseDir, 'task')).toEqual([]);
    await updateQuickChats(baseDir, 'task', (chats) => ({ chats: [...chats, chat('new', '2024-02-01')], result: undefined }));
    await updateQuickChats(baseDir, 'task', (chats) => ({ chats: [...chats, chat('old', '2024-01-01')], result: undefined }));
    expect(await readQuickChats(baseDir, 'task')).toEqual([chat('old', '2024-01-01'), chat('new', '2024-02-01')]);
    expect(JSON.parse(await fs.readFile(getQuickChatsPath(baseDir, 'task'), 'utf8'))).toEqual({
      version: 1,
      chats: [chat('new', '2024-02-01'), chat('old', '2024-01-01')],
    });
  });

  it('deletes existing chats and rejects unknown chats', async () => {
    await updateQuickChats(baseDir, 'task', () => ({ chats: [chat('one', '2024')], result: undefined }));
    await deleteQuickChat(baseDir, 'task', 'one');
    await expect(deleteQuickChat(baseDir, 'task', 'missing')).rejects.toMatchObject({ code: 'not-found', message: 'This chat was not found.' });
  });

  it('serializes concurrent updates', async () => {
    await Promise.all(['one', 'two'].map((id) => updateQuickChats(baseDir, 'task', (chats) => ({ chats: [...chats, chat(id, id)], result: id }))));
    expect((await readQuickChats(baseDir, 'task')).map(({ id }) => id)).toEqual(['one', 'two']);
  });

  it('quarantines corrupt and invalid stores, preserving exact bytes', async () => {
    const filePath = getQuickChatsPath(baseDir, 'task');
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const broken = '{broken';
    await fs.writeFile(filePath, broken);
    expect(await readQuickChats(baseDir, 'task')).toEqual([]);
    expect(await fs.readFile(filePath).catch(() => null)).toBeNull();
    const backups = (await fs.readdir(path.dirname(filePath))).filter((name) => /^quick-chats\.corrupt-\d+\.json$/.test(name));
    expect(backups).toHaveLength(1);
    expect(await fs.readFile(path.join(path.dirname(filePath), backups[0]), 'utf8')).toBe(broken);
    await updateQuickChats(baseDir, 'task', () => ({ chats: [chat('kept', '2024')], result: undefined }));
    expect((await fs.readdir(path.dirname(filePath))).filter((name) => /^quick-chats\.corrupt-\d+\.json$/.test(name))).toHaveLength(1);

    await fs.writeFile(filePath, JSON.stringify({ version: 2, chats: [] }));
    expect(await readQuickChats(baseDir, 'task')).toEqual([]);
    expect((await fs.readdir(path.dirname(filePath))).filter((name) => /^quick-chats\.corrupt-\d+\.json$/.test(name))).toHaveLength(2);
  });

  it.each(['', '..', '../escape', 'nested/task', 'nested\\task'])('rejects unsafe task id %s', async (taskId) => {
    await expect(readQuickChats(baseDir, taskId)).rejects.toBeInstanceOf(QuickChatError);
  });
});
