import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { ToolApprovalState, type AgentProfile, type ContextMessage, type SettingsData, type TaskData } from '@common/types';

import { QuickChatError, QuickChatManager, type QuickChatTask, type QuickChatManagerDependencies } from '../quick-chat-manager';
import { QUICK_CHAT_SYSTEM_PROMPT, buildExplainTurn } from '../quick-chat-context';
import { getQuickChatsPath } from '../quick-chat-store';

vi.mock('@/logger', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const assistantContext = (id: string, content: unknown): ContextMessage => ({ id, role: 'assistant', content }) as ContextMessage;
const userContext = (id: string, content: string): ContextMessage => ({ id, role: 'user', content }) as ContextMessage;

let root: string;
let task: FakeTask;
let generate: ReturnType<typeof vi.fn>;
let saveMessage: ReturnType<typeof vi.fn>;
let manager: QuickChatManager;

class FakeTask implements QuickChatTask {
  task = { id: 'task-1', projectDir: '', costs: { total: 42 } } as unknown as TaskData;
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
    projectManager: { getProjects: () => [{ baseDir: root, getTask: () => task }] },
    modelManager: {
      getProviders: () => [{ id: 'test', provider: { name: 'openai' } }],
      createLlm: vi.fn(async () => 'test-model' as any),
      getProviderOptions: () => undefined,
      getProviderParameters: () => ({}),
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
  root = await mkdtemp(join(tmpdir(), 'quick-chat-'));
  task = new FakeTask();
  generate = vi.fn(async () => ({ text: 'answer', usage: {} as any, providerMetadata: { test: { ok: true } } }));
  saveMessage = vi.fn();
  manager = new QuickChatManager(deps());
});
afterEach(async () => {
  manager.dispose();
  await rm(root, { recursive: true, force: true });
});

const anchor = { text: 'selected\ntext', prefix: 'before', suffix: 'after', offset: 2 };

describe('QuickChatManager', () => {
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
      const filesIndex = outbound.findIndex((message: any) => message.content === 'FILES');
      const assistantIndex = outbound.findIndex((message: any) => message.role === 'assistant');
      expect(filesIndex > assistantIndex).toBe(includeContextFiles);
      expect(outbound.at(-1)).toEqual({ role: 'user', content: 'question' });
      manager.dispose();
    }
  });
});
