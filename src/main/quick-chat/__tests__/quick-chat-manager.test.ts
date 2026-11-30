import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { DefaultTaskState, ToolApprovalState, type AgentProfile, type ContextMessage, type QuickChat, type SettingsData, type TaskData } from '@common/types';

import { QuickChatError, QuickChatManager, type QuickChatTask, type QuickChatManagerDependencies } from '../quick-chat-manager';
import { QUICK_CHAT_SYSTEM_PROMPT, buildExplainTurn } from '../quick-chat-context';
import { getQuickChatsPath, updateQuickChats } from '../quick-chat-store';

import logger from '@/logger';

vi.mock('@/logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const assistantContext = (id: string, content: unknown): ContextMessage => ({ id, role: 'assistant', content }) as ContextMessage;
const userContext = (id: string, content: string): ContextMessage => ({ id, role: 'user', content }) as ContextMessage;

let root: string;
let task: FakeTask;
let generate: ReturnType<typeof vi.fn>;
let saveMessage: ReturnType<typeof vi.fn>;
let forkTask: ReturnType<typeof vi.fn<(taskId: string, messageId: string, appendMessages?: ContextMessage[]) => Promise<TaskData>>>;
let manager: QuickChatManager;

class FakeTask implements QuickChatTask {
  task = { id: 'task-1', projectDir: '', costs: { total: 42 } } as unknown as TaskData;
  isPromptRunning = vi.fn(() => false);
  replaceContextMessages = vi.fn<(messages: ContextMessage[]) => Promise<void>>(async () => undefined);
  getProjectDir = vi.fn(() => root);
  getContextMessages = vi.fn(async () => [
    userContext('u', 'earlier user'),
    assistantContext('c', [{ type: 'tool-call', toolCallId: 'x', toolName: 'read', input: {} }]),
    {
      id: 'r',
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId: 'x', toolName: 'read', output: { type: 'text', value: 'visible tool result' } }],
    } as ContextMessage,
    assistantContext('a', [
      { type: 'text', text: 'earlier assistant' },
      { type: 'reasoning', text: 'thinking' },
    ]),
    userContext('later', 'later user'),
  ]);
  getContextMessagesUpTo = vi.fn(async (id: string) => {
    const all = await this.getContextMessages();
    return all.slice(0, all.findIndex((m) => m.id === id) + 1);
  });
  getTaskAgentProfile = vi.fn(async () => null as AgentProfile | null);
  getContextFileMessages = vi.fn(async () => [{ role: 'user', content: 'FILES' }] as any);
}

const deps = () =>
  ({
    store: { getSettings: vi.fn(() => ({ quickChat: { model: 'test/model' } }) as unknown as SettingsData) },
    projectManager: { getProjects: () => [{ baseDir: root, getTask: () => task, forkTask }] },
    modelManager: {
      getProviders: () => [{ id: 'test', provider: { name: 'openai' } }],
      createLlm: vi.fn(async () => 'test-model' as any),
      getProviderOptions: vi.fn(() => undefined),
      getProviderParameters: vi.fn(() => ({})),
      getCacheControl: () => undefined,
      normalizeMessages: vi.fn((_p, _m, messages) => messages),
      getModelSettings: () => undefined,
      getUsageReport: vi.fn(() => ({
        model: 'test/model',
        sentTokens: 11,
        receivedTokens: 3,
        cacheReadTokens: 2,
        cacheWriteTokens: 1,
        messageCost: 0.04,
        agentTotalCost: 42.04,
      })),
    },
    dataManager: { saveMessage },
    generate,
  }) as unknown as QuickChatManagerDependencies;

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), 'quick-chat-'));
  task = new FakeTask();
  generate = vi.fn(async () => ({ text: 'answer', usage: {} as any, providerMetadata: { test: { ok: true } } }));
  saveMessage = vi.fn();
  forkTask = vi.fn(async () => ({ id: 'fork-1', name: 'fork result' }) as TaskData);
  manager = new QuickChatManager(deps());
});
afterEach(async () => {
  manager.dispose();
  await rm(root, { recursive: true, force: true });
});

describe('QuickChatManager fold', () => {
  it('folds a chat into the conversation', async () => {
    const chat = await seed();
    const original = await task.getContextMessages();
    const before = structuredClone(task.task);
    await manager.fold(root, 'task-1', chat.id);
    expect(task.replaceContextMessages).toHaveBeenCalledOnce();
    const messages = task.replaceContextMessages.mock.calls[0][0];
    expect(messages).toHaveLength(original.length + 2);
    expect(messages.slice(0, 4)).toEqual(original.slice(0, 4));
    expect(messages[4]).toMatchObject({
      role: 'user',
      content: chat.turns[0].content,
      promptContext: { id: messages[4].id, quickChatFold: { sourceMessageId: 'c' } },
    });
    expect(messages[5]).toMatchObject({ role: 'assistant', content: 'side answer', model: 'test/model' });
    expect(messages[5].promptContext).toEqual({ id: messages[5].id, quickChatFold: { sourceMessageId: 'c' } });
    expect(messages[6]).toEqual(original[4]);
    expect(JSON.parse(await readFile(getQuickChatsPath(root, 'task-1'), 'utf8'))).toEqual({ version: 1, chats: [] });
    expect(task.task).toEqual(before);
    expect(saveMessage).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it.each(['prompt', 'state'] as const)('rejects while the task is busy (%s)', async (busy) => {
    const chat = await seed();
    if (busy === 'prompt') {
      task.isPromptRunning.mockReturnValue(true);
    } else {
      task.task.state = DefaultTaskState.InProgress as never;
    }
    await expect(manager.fold(root, 'task-1', chat.id)).rejects.toMatchObject({
      code: 'busy',
      message: 'The task is busy. Fold the chat in when it has finished.',
    });
    expect(task.replaceContextMessages).not.toHaveBeenCalled();
    expect((await manager.list(root, 'task-1')).map((x) => x.id)).toEqual([chat.id]);
  });

  it('rejects an unknown chat', async () => {
    await expect(manager.fold(root, 'task-1', 'missing')).rejects.toMatchObject({ code: 'not-found', message: 'This chat was not found.' });
    expect(task.replaceContextMessages).not.toHaveBeenCalled();
  });

  it('rejects a missing source message', async () => {
    const chat = await seed('missing-2');
    await expect(manager.fold(root, 'task-1', chat.id)).rejects.toMatchObject({
      code: 'not-found',
      message: 'The reply this chat is about is no longer in the conversation.',
    });
    expect(task.replaceContextMessages).not.toHaveBeenCalled();
    expect((await manager.list(root, 'task-1')).map((x) => x.id)).toEqual([chat.id]);
  });

  it('rejects a chat without an answer', async () => {
    const chat = await seed();
    await updateQuickChats(root, 'task-1', () => ({ chats: [{ ...chat, turns: [chat.turns[0]] }], result: undefined }));
    await expect(manager.fold(root, 'task-1', chat.id)).rejects.toMatchObject({
      code: 'invalid',
      message: 'This chat has no answer to fold in yet.',
    });
    expect(task.replaceContextMessages).not.toHaveBeenCalled();
  });

  it('rejects folding during a send and releases the reservation', async () => {
    const chat = await seed();
    let release!: (value: any) => void;
    generate.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const pending = manager.send(root, 'task-1', { chatId: chat.id, messageId: 'c-2', text: 'follow up' });
    await vi.waitFor(() => expect(generate).toHaveBeenCalled());
    await expect(manager.fold(root, 'task-1', chat.id)).rejects.toMatchObject({ code: 'busy', message: 'An answer is already being written for this chat.' });
    release({ text: 'answer', usage: {} });
    await pending;
    await manager.fold(root, 'task-1', chat.id);
  });

  it('rejects sends and second folds during a fold', async () => {
    const chat = await seed();
    let release!: () => void;
    task.replaceContextMessages.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = manager.fold(root, 'task-1', chat.id);
    await vi.waitFor(() => expect(task.replaceContextMessages).toHaveBeenCalled());
    await expect(manager.send(root, 'task-1', { chatId: chat.id, messageId: 'c-2', text: 'follow up' })).rejects.toMatchObject({
      code: 'busy',
      message: 'An answer is already being written for this chat.',
    });
    await expect(manager.fold(root, 'task-1', chat.id)).rejects.toMatchObject({ code: 'busy', message: 'An answer is already being written for this chat.' });
    release();
    await pending;
    expect(await manager.list(root, 'task-1')).toEqual([]);
  });

  it('releases the reservation after replacement failure', async () => {
    const chat = await seed();
    const bytes = await readFile(getQuickChatsPath(root, 'task-1'));
    task.replaceContextMessages.mockRejectedValueOnce(new Error('save failed'));
    await expect(manager.fold(root, 'task-1', chat.id)).rejects.toThrow('save failed');
    expect(await readFile(getQuickChatsPath(root, 'task-1'))).toEqual(bytes);
    await manager.fold(root, 'task-1', chat.id);
    expect(await manager.list(root, 'task-1')).toEqual([]);
  });

  it('rejects when the task instance is swapped and is not open', async () => {
    const chat = await seed();
    const originalTask = task;
    originalTask.getContextMessages.mockImplementationOnce(async () => {
      task = new FakeTask();
      return [assistantContext('c', 'source')];
    });
    await expect(manager.fold(root, 'task-1', chat.id)).rejects.toMatchObject({ code: 'not-found', message: 'The task is not open.' });
    expect(originalTask.replaceContextMessages).not.toHaveBeenCalled();
    expect((await manager.list(root, 'task-1')).map((x) => x.id)).toEqual([chat.id]);
  });

  it('warns when the chat was already deleted after folding', async () => {
    const chat = await seed();
    task.replaceContextMessages.mockImplementationOnce(async () => {
      const storeModule = await import('../quick-chat-store');
      await storeModule.deleteQuickChat(root, 'task-1', chat.id);
    });
    await manager.fold(root, 'task-1', chat.id);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to delete quick chat after folding into the conversation',
      expect.objectContaining({
        taskId: 'task-1',
        chatId: chat.id,
        error: expect.objectContaining({ code: 'not-found' }),
      }),
    );
    expect(await manager.list(root, 'task-1')).toEqual([]);
  });
});

const anchor = { text: 'selected\ntext', prefix: 'before', suffix: 'after', offset: 2 };
const seed = async (messageId = 'c-2'): Promise<QuickChat> => {
  const chat: QuickChat = {
    id: 'fold-chat',
    messageId,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:01.000Z',
    turns: [
      {
        id: 'c-1',
        role: 'user',
        kind: 'explain',
        content: buildExplainTurn(anchor.text),
        createdAt: '2024-01-01T00:00:00.000Z',
      },
      {
        id: 'side-assistant',
        role: 'assistant',
        content: 'side answer',
        model: 'test/model',
        usage: { sentTokens: 1, receivedTokens: 2, cost: 0.03 },
        createdAt: '2024-01-01T00:00:01.000Z',
      },
    ],
  };
  await updateQuickChats(root, 'task-1', () => ({ chats: [chat], result: undefined }));
  return chat;
};

describe('QuickChatManager fork', () => {
  it('forks a chat and preserves the original', async () => {
    const chat = await seed();
    chat.turns.push(
      { id: 'c-3', role: 'user', content: '  fourth turn  ', createdAt: '2024-01-01T00:00:02.000Z' },
      {
        id: 'c-4',
        role: 'assistant',
        content: '  fourth answer  ',
        model: 'test/model',
        createdAt: '2024-01-01T00:00:03.000Z',
      },
    );
    await updateQuickChats(root, 'task-1', () => ({ chats: [chat], result: undefined }));
    const before = structuredClone(task.task);
    const expectedMessages = chat.turns.map(({ role, content }) => ({ role, content }));
    const expectedResult = { id: 'fork-1', name: 'fork result' } as TaskData;
    forkTask.mockResolvedValueOnce(expectedResult);

    const result = await manager.fork(root, 'task-1', chat.id);

    expect(result).toBe(expectedResult);
    expect(forkTask).toHaveBeenCalledOnce();
    const [sourceId, storedId, messages] = forkTask.mock.calls[0];
    expect(sourceId).toBe('task-1');
    expect(storedId).toBe('c');
    expect(messages!.map(({ role, content }) => ({ role, content }))).toEqual(expectedMessages);
    expect(messages![1]).toMatchObject({ model: 'test/model' });
    for (const message of messages!) {
      expect(message.promptContext).toEqual({ id: message.id, quickChatFold: { sourceMessageId: 'c' } });
      expect(chat.turns.map((turn) => turn.id)).not.toContain(message.id);
    }
    expect(task.replaceContextMessages).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(saveMessage).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(getQuickChatsPath(root, 'task-1'), 'utf8'))).toEqual({ version: 1, chats: [] });
    expect(task.task).toEqual(before);
  });

  it('requires an open task', async () => {
    const dependencies = deps();
    dependencies.projectManager.getProjects = () => [];
    manager = new QuickChatManager(dependencies);
    await expect(manager.fork(root, 'task-1', 'c')).rejects.toMatchObject({ code: 'not-found', message: 'The task is not open.' });
  });

  it('forks while the task is in progress', async () => {
    const chat = await seed();
    task.isPromptRunning.mockReturnValue(true);
    task.task.state = DefaultTaskState.InProgress as never;
    await manager.fork(root, 'task-1', chat.id);
    expect(forkTask).toHaveBeenCalledOnce();
  });

  it('rejects a fork during a send', async () => {
    const chat = await seed();
    let release!: (value: any) => void;
    generate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const pending = manager.send(root, 'task-1', { chatId: chat.id, messageId: 'c-2', text: 'followup' });
    await vi.waitFor(() => expect(generate).toHaveBeenCalled());
    await expect(manager.fork(root, 'task-1', chat.id)).rejects.toMatchObject({ code: 'busy', message: 'An answer is already being written for this chat.' });
    release({ text: 'answer', usage: {} });
    await pending;
    await manager.fork(root, 'task-1', chat.id);
  });

  it('rejects operations during a fork', async () => {
    const chat = await seed();
    let resolve!: (value: TaskData) => void;
    forkTask.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const pending = manager.fork(root, 'task-1', chat.id);
    await vi.waitFor(() => expect(forkTask).toHaveBeenCalled());
    const message = 'An answer is already being written for this chat.';
    await expect(manager.send(root, 'task-1', { chatId: chat.id, messageId: 'c-2', text: 'followup' })).rejects.toMatchObject({ code: 'busy', message });
    await expect(manager.fold(root, 'task-1', chat.id)).rejects.toMatchObject({ code: 'busy', message });
    await expect(manager.fork(root, 'task-1', chat.id)).rejects.toMatchObject({ code: 'busy', message });
    resolve({ id: 'fork-1' } as TaskData);
    await pending;
  });

  it('rejects a fork during a fold', async () => {
    const chat = await seed();
    let release!: () => void;
    task.replaceContextMessages.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const pending = manager.fold(root, 'task-1', chat.id);
    await vi.waitFor(() => expect(task.replaceContextMessages).toHaveBeenCalled());
    await expect(manager.fork(root, 'task-1', chat.id)).rejects.toMatchObject({ code: 'busy', message: 'An answer is already being written for this chat.' });
    release();
    await pending;
  });

  it('rejects unknown, missing-source, and unanswered chats', async () => {
    await expect(manager.fork(root, 'task-1', 'missing')).rejects.toMatchObject({ code: 'not-found', message: 'This chat was not found.' });
    const chat = await seed('missing-2');
    await expect(manager.fork(root, 'task-1', chat.id)).rejects.toMatchObject({
      code: 'not-found',
      message: 'The reply this chat is about is no longer in the conversation.',
    });
    await updateQuickChats(root, 'task-1', () => ({ chats: [{ ...chat, turns: [chat.turns[0]] }], result: undefined }));
    await expect(manager.fork(root, 'task-1', chat.id)).rejects.toMatchObject({ code: 'invalid', message: 'This chat has no answer to fold in yet.' });
    expect(forkTask).not.toHaveBeenCalled();
  });

  it('preserves the chat after fork failure and removes it after success', async () => {
    const chat = await seed();
    const bytes = await readFile(getQuickChatsPath(root, 'task-1'));
    const error = new Error('fork failed');
    forkTask.mockRejectedValueOnce(error);
    await expect(manager.fork(root, 'task-1', chat.id)).rejects.toBe(error);
    expect(await readFile(getQuickChatsPath(root, 'task-1'))).toEqual(bytes);
    await manager.fork(root, 'task-1', chat.id);
    expect(await manager.list(root, 'task-1')).toEqual([]);
  });

  it('warns when deletion after fork fails', async () => {
    const chat = await seed();
    const result = { id: 'fork-1' } as TaskData;
    forkTask.mockImplementationOnce(async () => {
      const store = await import('../quick-chat-store');
      await store.deleteQuickChat(root, 'task-1', chat.id);
      return result;
    });
    expect(await manager.fork(root, 'task-1', chat.id)).toBe(result);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to delete quick chat after folding into a fork',
      expect.objectContaining({ chatId: chat.id, taskId: 'task-1', error: expect.objectContaining({ code: 'not-found' }) }),
    );
  });
});

describe('QuickChatManager', () => {
  it.each([
    ['low', 'low'],
    [undefined, undefined],
    ['provider-default', undefined],
  ] as const)('passes quick-chat reasoning to the model call (%s)', async (configured, expected) => {
    const dependencies = deps();
    dependencies.store.getSettings = () => ({ quickChat: { model: 'test/model', reasoning: configured } }) as SettingsData;
    manager = new QuickChatManager(dependencies);
    await manager.send(root, 'task-1', { messageId: 'a', text: 'question' });
    expect(dependencies.modelManager.getProviderOptions).toHaveBeenCalledWith(expect.anything(), 'model', expected);
    expect(dependencies.modelManager.getProviderParameters).toHaveBeenCalledWith(expect.anything(), 'model', expected);
    expect(generate.mock.calls[0][0]).toEqual(expect.objectContaining(expected ? { reasoning: expected } : {}));
    if (!expected) {
      expect(generate.mock.calls[0][0]).not.toHaveProperty('reasoning');
    }
  });

  it('creates anchored explain chats, flattens context, persists usage, and preserves the task', async () => {
    const before = structuredClone(task.task);
    const chat = await manager.send(root, 'task-1', { messageId: 'a-2#dup3', anchor });
    expect(chat.turns[0]).toMatchObject({ role: 'user', kind: 'explain', content: buildExplainTurn(anchor.text) });
    expect(task.getContextMessagesUpTo).toHaveBeenCalledWith('a');
    const options = generate.mock.calls[0][0];
    expect(options.instructions).toBe(QUICK_CHAT_SYSTEM_PROMPT);
    expect(options).not.toHaveProperty('tools');
    expect(options.messages.at(-1)).toMatchObject({ role: 'user', content: chat.turns[0].content });
    expect(options.messages.some((message: any) => message.role === 'tool')).toBe(false);
    for (const message of options.messages) {
      if (Array.isArray(message.content)) {
        expect(message.content.some((part: any) => ['tool-call', 'tool-result', 'reasoning'].includes(part.type))).toBe(false);
      }
    }
    expect(JSON.stringify(options.messages)).toContain('visible tool result');
    expect(JSON.stringify(options.messages)).toContain('[Called tool read with input: {}]');
    expect(JSON.parse(await readFile(getQuickChatsPath(root, 'task-1'), 'utf8'))).toMatchObject({ version: 1, chats: [{ id: chat.id }] });
    expect(chat.turns[1]).toMatchObject({
      role: 'assistant',
      content: 'answer',
      model: 'test/model',
      usage: { sentTokens: 11, receivedTokens: 3, cacheReadTokens: 2, cacheWriteTokens: 1, cost: 0.04 },
    });
    expect(saveMessage).toHaveBeenCalledWith(expect.any(String), 'assistant', root, 'task-1', 'test/model', expect.anything(), {
      quickChatId: chat.id,
      content: 'answer',
    });
    expect(task.task).toEqual(before);
  });

  it('supports follow-ups and list/delete', async () => {
    const first = await manager.send(root, 'task-1', { messageId: 'a', anchor });
    const second = await manager.send(root, 'task-1', { messageId: 'different', chatId: first.id, text: '  follow up  ' });
    expect(second.turns).toHaveLength(4);
    expect(second.id).toBe(first.id);
    expect(generate.mock.calls[1][0].messages.slice(-3)).toEqual(
      first.turns.map(({ role, content }) => ({ role, content })).concat({ role: 'user', content: '  follow up  ' }),
    );
    expect(task.getContextMessagesUpTo).toHaveBeenLastCalledWith('a');
    await expect(manager.send(root, 'task-1', { chatId: first.id, messageId: 'a', anchor })).rejects.toMatchObject({ code: 'invalid' });
    expect((await manager.list(root, 'task-1')).map((x) => x.id)).toEqual([first.id]);
    await manager.delete(root, 'task-1', first.id);
    expect(await manager.list(root, 'task-1')).toEqual([]);
  });

  it('falls back to all context and rejects invalid requests', async () => {
    await manager.send(root, 'task-1', { messageId: 'general', text: 'question' });
    expect(task.getContextMessagesUpTo).not.toHaveBeenCalled();
    for (const request of [
      { messageId: '', anchor },
      { messageId: 'x', text: ' ' },
      { messageId: 'x', anchor: { ...anchor, text: ' ' } },
      { messageId: 'x', chatId: 'missing', text: 'x' },
    ]) {
      await expect(manager.send(root, 'task-1', request as any)).rejects.toBeInstanceOf(QuickChatError);
    }
    await expect(manager.send(root, 'task-1', { messageId: 'x' })).rejects.toThrow('text is required');
  });

  it('does not write empty or failed answers', async () => {
    generate.mockResolvedValueOnce({ text: '', usage: {} as any });
    await expect(manager.send(root, 'task-1', { messageId: 'x', anchor })).rejects.toThrow('empty answer');
    expect(saveMessage).not.toHaveBeenCalled();
    generate.mockRejectedValueOnce(new Error('failed'));
    await expect(manager.send(root, 'task-1', { messageId: 'y', anchor })).rejects.toThrow('failed');
    expect(saveMessage).not.toHaveBeenCalled();
    await expect(readFile(getQuickChatsPath(root, 'task-1'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    const first = await manager.send(root, 'task-1', { messageId: 'a', text: 'hello' });
    const bytes = await readFile(getQuickChatsPath(root, 'task-1'));
    expect(saveMessage).toHaveBeenCalledTimes(1);
    generate.mockRejectedValueOnce(new Error('again'));
    await expect(manager.send(root, 'task-1', { messageId: 'a', chatId: first.id, text: 'follow up' })).rejects.toThrow('again');
    expect(await readFile(getQuickChatsPath(root, 'task-1'))).toEqual(bytes);
    expect(saveMessage).toHaveBeenCalledTimes(1);
  });

  it('requires an open task', async () => {
    const dependencies = deps();
    dependencies.projectManager.getProjects = () => [];
    manager = new QuickChatManager(dependencies);
    await expect(manager.list(root, 'task-1')).rejects.toMatchObject({ code: 'not-found', message: 'The task is not open.' });
    await expect(manager.send(root, 'task-1', { messageId: 'a', text: 'question' })).rejects.toMatchObject({
      code: 'not-found',
      message: 'The task is not open.',
    });
  });

  it('rejects an existing-chat concurrent send and does not resurrect a deleted chat', async () => {
    const first = await manager.send(root, 'task-1', { messageId: 'a', text: 'hello' });
    generate.mockClear();
    let resolve!: (value: any) => void;
    generate.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const pending = manager.send(root, 'task-1', { messageId: 'a', chatId: first.id, text: 'follow up' });
    await vi.waitFor(() => expect(generate).toHaveBeenCalled());
    await expect(manager.send(root, 'task-1', { messageId: 'a', chatId: first.id, text: 'again' })).rejects.toThrow('already');
    await manager.delete(root, 'task-1', first.id);
    const rejection = expect(pending).rejects.toMatchObject({ code: 'not-found' });
    resolve({ text: 'answer', usage: {} });
    await rejection;
    expect(await manager.list(root, 'task-1')).toEqual([]);
    expect(saveMessage).toHaveBeenCalledTimes(1);
  });

  it('handles deferred reservations and disposal', async () => {
    let resolve!: (x: any) => void;
    generate.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const pending = manager.send(root, 'task-1', { messageId: 'x', anchor });
    await vi.waitFor(() => expect(generate).toHaveBeenCalled());
    await expect(manager.send(root, 'task-1', { messageId: 'x', anchor })).rejects.toThrow('already');
    manager.dispose();
    resolve({ text: 'answer', usage: {} as any });
    await expect(pending).rejects.toThrow('not open');
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])('maps profile flags %s/%s', async (profileMappings, settingMappings) => {
    for (const includeContextFiles of [false, true]) {
      task = new FakeTask();
      const profile = {
        includeRepoMappings: profileMappings,
        includeContextFiles,
        toolApprovals: { x: ToolApprovalState.Ask },
      } as unknown as AgentProfile;
      task.getTaskAgentProfile.mockResolvedValue(profile);
      const dependencies = deps();
      dependencies.store.getSettings = () => ({ quickChat: { model: 'test/model', includeRepoMappings: settingMappings } }) as SettingsData;
      manager = new QuickChatManager(dependencies);
      await manager.send(root, 'task-1', { messageId: 'a', text: 'question' });
      expect(task.getContextFileMessages).toHaveBeenLastCalledWith(
        expect.objectContaining({
          includeRepoMappings: profileMappings && settingMappings,
          toolApprovals: expect.objectContaining({ 'power---file_read': ToolApprovalState.Never }),
        }),
        'test/model',
      );
      expect(profile.toolApprovals).toEqual({ x: ToolApprovalState.Ask });
      const outbound = generate.mock.calls.at(-1)![0].messages;
      // Consecutive user messages are merged before the model call, so read the text out of each outbound message.
      const textOf = (message: any): string =>
        typeof message.content === 'string' ? message.content : (message.content as any[]).map((part: any) => (part.type === 'text' ? part.text : '')).join('');
      const filesIndex = outbound.findIndex((message: any) => textOf(message).includes('FILES'));
      const assistantIndex = outbound.findIndex((message: any) => message.role === 'assistant');
      expect(assistantIndex).toBeGreaterThanOrEqual(0);
      if (includeContextFiles) {
        expect(filesIndex).toBeGreaterThanOrEqual(0);
      }
      expect(filesIndex > assistantIndex).toBe(includeContextFiles);
      expect(outbound.at(-1).role).toBe('user');
      expect(textOf(outbound.at(-1)).endsWith('question')).toBe(true);
      manager.dispose();
    }
  });
});
