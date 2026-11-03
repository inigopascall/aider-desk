import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type QuickChat, type TaskData } from '@common/types';

import { createMockApi } from '../../__tests__/mocks/api';
import { useQuickChatStore } from '../quickChatStore';

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (reason?: unknown) => void };
const deferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const chat = (id: string, messageId = 'message-1'): QuickChat => ({
  id,
  messageId,
  createdAt: 'now',
  updatedAt: 'now',
  turns: [{ id: `${id}-turn`, role: 'assistant', content: 'answer', createdAt: 'now' }],
});
const key = JSON.stringify(['/repo', 'task']);

beforeEach(() => {
  useQuickChatStore.setState({ chatsByTask: {}, loadState: {}, loadErrors: {}, sessions: {}, openSession: null, operations: {} });
  vi.clearAllMocks();
});

describe('quick chat store', () => {
  it('starts an explanation with the exact anchored request and stores the result', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockResolvedValue(chat('c1')) });
    const anchor = { text: 'selected', prefix: 'before', suffix: 'after', offset: 2 };
    useQuickChatStore.getState().actions.startExplanation(api, '/repo', 'task', 'message-1', anchor);
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, '');
    expect(api.sendQuickChatMessage).toHaveBeenCalledWith('/repo', 'task', { messageId: 'message-1', anchor });
    expect(useQuickChatStore.getState().chatsByTask[key]).toHaveLength(1);
  });

  it('closes an unsent anchored session without sending', () => {
    const api = createMockApi();
    const anchor = { text: 'selected', prefix: 'before', suffix: 'after', offset: 2 };
    useQuickChatStore.getState().actions.startExplanation(api, '/repo', 'task', 'message-1', anchor);
    const session = useQuickChatStore.getState().openSession!;
    useQuickChatStore.getState().actions.setDraft(session.key, 'typed');
    useQuickChatStore.getState().actions.close();
    expect(useQuickChatStore.getState().sessions).toEqual({});
    expect(useQuickChatStore.getState().operations).toEqual({});
    expect(useQuickChatStore.getState().chatsByTask).toEqual({});
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('sends a typed anchored first request exactly', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockResolvedValue(chat('c1')) });
    const anchor = { text: 'selected', prefix: 'before', suffix: 'after', offset: 2 };
    useQuickChatStore.getState().actions.startExplanation(api, '/repo', 'task', 'message-1', anchor);
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, 'typed');
    expect(api.sendQuickChatMessage).toHaveBeenCalledWith('/repo', 'task', { messageId: 'message-1', anchor, text: 'typed' });
  });

  it('shows an optimistic explanation turn only while a deferred send is pending', async () => {
    const pending = deferred<QuickChat>();
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockReturnValue(pending.promise) });
    useQuickChatStore.getState().actions.startExplanation(api, '/repo', 'task', 'message-1', { text: 'selected', prefix: '', suffix: '', offset: 0 });
    const session = useQuickChatStore.getState().openSession!;
    const sending = useQuickChatStore.getState().actions.send(api, session, '');
    expect(useQuickChatStore.getState().operations[session.key]?.optimisticTurn?.kind).toBe('explain');
    pending.resolve(chat('c1'));
    await sending;
    expect(useQuickChatStore.getState().operations[session.key]?.optimisticTurn).toBeUndefined();
  });

  it('folds an answered chat without deleting it', async () => {
    const api = createMockApi({ foldQuickChat: vi.fn().mockResolvedValue(undefined) });
    useQuickChatStore.setState({ chatsByTask: { [key]: [chat('c1')] } });
    useQuickChatStore.getState().actions.openChat('/repo', 'task', chat('c1'));
    await useQuickChatStore.getState().actions.fold(api, useQuickChatStore.getState().openSession!);
    expect(api.foldQuickChat).toHaveBeenCalled();
    expect(useQuickChatStore.getState().chatsByTask[key]).toHaveLength(0);
    expect(api.deleteQuickChat).not.toHaveBeenCalled();
    expect(useQuickChatStore.getState().openSession).toBeNull();
  });

  it('retries a failed fold with a sanitized error', async () => {
    const api = createMockApi({
      foldQuickChat: vi.fn().mockRejectedValueOnce(new Error("Error invoking remote method 'fold': Error: failed")).mockResolvedValueOnce(undefined),
    });
    useQuickChatStore.setState({ chatsByTask: { [key]: [chat('c1')] } });
    useQuickChatStore.getState().actions.openChat('/repo', 'task', chat('c1'));
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.fold(api, session);
    expect(useQuickChatStore.getState().operations[session.key]?.error).toBe('failed');
    await useQuickChatStore.getState().actions.retry(api, session);
    expect(api.foldQuickChat).toHaveBeenCalledTimes(2);
  });

  it('rejects folding unanswered and pending chats', async () => {
    const api = createMockApi();
    const unanswered = { ...chat('c1'), turns: [] };
    useQuickChatStore.getState().actions.openChat('/repo', 'task', unanswered);
    await expect(useQuickChatStore.getState().actions.fold(api, useQuickChatStore.getState().openSession!)).resolves.toBe(false);

    useQuickChatStore.setState({ chatsByTask: { [key]: [chat('c1')] } });
    useQuickChatStore.getState().actions.openChat('/repo', 'task', chat('c1'));
    const session = useQuickChatStore.getState().openSession!;
    useQuickChatStore.setState({ operations: { [session.key]: { pending: true, draft: '' } } });
    await expect(useQuickChatStore.getState().actions.fold(api, session)).resolves.toBe(false);
    expect(api.foldQuickChat).not.toHaveBeenCalled();
  });

  it('sends a general first message without anchor or chat id', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockResolvedValue(chat('c1')) });
    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, 'hello');
    expect(api.sendQuickChatMessage).toHaveBeenCalledWith('/repo', 'task', { messageId: 'message-1', text: 'hello' });
  });

  it('sends followups with the exact chat id, message id, and text', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockResolvedValue(chat('c1')) });
    useQuickChatStore.getState().actions.openChat('/repo', 'task', chat('c1'));
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, 'followup');
    expect(api.sendQuickChatMessage).toHaveBeenCalledWith('/repo', 'task', { chatId: 'c1', messageId: 'message-1', text: 'followup' });
  });

  it('sanitizes failures and preserves the chat list and draft', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'x': Error: remote failed")) });
    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    const session = useQuickChatStore.getState().openSession!;
    useQuickChatStore.getState().actions.setDraft(session.key, 'keep');
    await useQuickChatStore.getState().actions.send(api, session);
    expect(useQuickChatStore.getState().chatsByTask[key]).toBeUndefined();
    expect(useQuickChatStore.getState().operations[session.key]).toMatchObject({ draft: 'keep', error: 'remote failed' });
  });

  it('retries the saved request', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(chat('c1')) });
    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, 'retry me');
    await useQuickChatStore.getState().actions.retry(api, session);
    expect(api.sendQuickChatMessage).toHaveBeenCalledTimes(2);
    expect(api.sendQuickChatMessage).toHaveBeenLastCalledWith('/repo', 'task', { messageId: 'message-1', text: 'retry me' });
  });

  it('retries a failed text request with the saved text and retains an edited draft', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce(chat('c1')) });
    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, 'A');
    useQuickChatStore.getState().actions.setDraft(session.key, 'B');
    await useQuickChatStore.getState().actions.retry(api, session);
    expect(api.sendQuickChatMessage).toHaveBeenLastCalledWith('/repo', 'task', { messageId: 'message-1', text: 'A' });
    expect(useQuickChatStore.getState().operations[session.key]?.draft).toBe('B');
    expect(useQuickChatStore.getState().chatsByTask[key]).toEqual([chat('c1')]);
  });

  it('retries a failed confirmed explanation without text and retains its draft', async () => {
    const anchor = { text: 'selected', prefix: '', suffix: '', offset: 0 };
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce(chat('c1')) });
    useQuickChatStore.getState().actions.startExplanation(api, '/repo', 'task', 'message-1', anchor);
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, '');
    useQuickChatStore.getState().actions.setDraft(session.key, 'B');
    await useQuickChatStore.getState().actions.retry(api, session);
    expect(api.sendQuickChatMessage).toHaveBeenLastCalledWith('/repo', 'task', { messageId: 'message-1', anchor });
    expect(useQuickChatStore.getState().operations[session.key]?.draft).toBe('B');
  });

  it('resumes a failed explanation with the same key and draft without sending again', async () => {
    const anchor = { text: 'selected', prefix: '', suffix: '', offset: 0 };
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockRejectedValue(new Error('failed')) });
    useQuickChatStore.getState().actions.startExplanation(api, '/repo', 'task', 'message-1', anchor);
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, '');
    useQuickChatStore.getState().actions.setDraft(session.key, 'draft');
    useQuickChatStore.getState().actions.close();
    useQuickChatStore.getState().actions.resumeSession(session.key);
    expect(useQuickChatStore.getState().openSession?.key).toBe(session.key);
    expect(useQuickChatStore.getState().operations[session.key]).toMatchObject({ error: 'failed', draft: 'draft' });
    expect(api.sendQuickChatMessage).toHaveBeenCalledTimes(1);
  });

  it('deletes a successful chat', async () => {
    const api = createMockApi();
    useQuickChatStore.getState().actions.openChat('/repo', 'task', chat('c1'));
    const session = useQuickChatStore.getState().openSession!;
    useQuickChatStore.setState({ chatsByTask: { [key]: [chat('c1')] } });
    await useQuickChatStore.getState().actions.remove(api, session);
    expect(useQuickChatStore.getState().chatsByTask[key]).toEqual([]);
  });

  it('keeps a failed delete and retry deletes instead of sending', async () => {
    const api = createMockApi({ deleteQuickChat: vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined) });
    useQuickChatStore.getState().actions.openChat('/repo', 'task', chat('c1'));
    const session = useQuickChatStore.getState().openSession!;
    useQuickChatStore.setState({ chatsByTask: { [key]: [chat('c1')] } });
    await useQuickChatStore.getState().actions.remove(api, session);
    await useQuickChatStore.getState().actions.retry(api, session);
    expect(api.deleteQuickChat).toHaveBeenCalledTimes(2);
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('loads once for concurrent and repeated calls', async () => {
    const pending = deferred<QuickChat[]>();
    const api = createMockApi({ listQuickChats: vi.fn().mockReturnValue(pending.promise) });
    const first = useQuickChatStore.getState().actions.load(api, '/repo', 'task');
    const second = useQuickChatStore.getState().actions.load(api, '/repo', 'task');
    expect(api.listQuickChats).toHaveBeenCalledTimes(1);
    pending.resolve([chat('c1')]);
    await Promise.all([first, second]);
    await useQuickChatStore.getState().actions.load(api, '/repo', 'task');
    expect(api.listQuickChats).toHaveBeenCalledTimes(1);
  });

  it('loads independent tasks separately', async () => {
    const api = createMockApi();
    await Promise.all([useQuickChatStore.getState().actions.load(api, '/repo', 'a'), useQuickChatStore.getState().actions.load(api, '/repo', 'b')]);
    expect(api.listQuickChats).toHaveBeenCalledTimes(2);
  });

  it('lets a racing send result win over an existing list item with the same id', async () => {
    const list = deferred<QuickChat[]>();
    const api = createMockApi({
      listQuickChats: vi.fn().mockReturnValue(list.promise),
      sendQuickChatMessage: vi.fn().mockResolvedValue({ ...chat('c1'), updatedAt: 'sent' }),
    });
    const loading = useQuickChatStore.getState().actions.load(api, '/repo', 'task');
    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    await useQuickChatStore.getState().actions.send(api, useQuickChatStore.getState().openSession!, 'x');
    list.resolve([{ ...chat('c1'), updatedAt: 'old' }]);
    await loading;
    expect(useQuickChatStore.getState().chatsByTask[key]?.[0].updatedAt).toBe('sent');
  });

  it('does not reopen after close during a pending send', async () => {
    const pending = deferred<QuickChat>();
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockReturnValue(pending.promise) });
    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    const session = useQuickChatStore.getState().openSession!;
    const sending = useQuickChatStore.getState().actions.send(api, session, 'x');
    useQuickChatStore.getState().actions.close();
    pending.resolve(chat('c1'));
    await sending;
    expect(useQuickChatStore.getState().openSession).toBeNull();
  });

  it('reuses the promoted session and draft when opening a chat', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockResolvedValue(chat('c1')) });
    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    const session = useQuickChatStore.getState().openSession!;
    await useQuickChatStore.getState().actions.send(api, session, 'first');
    useQuickChatStore.getState().actions.setDraft(session.key, 'draft');
    useQuickChatStore.getState().actions.close();
    useQuickChatStore.getState().actions.openChat('/repo', 'task', chat('c1'));
    expect(useQuickChatStore.getState().openSession?.key).toBe(session.key);
    expect(useQuickChatStore.getState().operations[session.key]?.draft).toBe('draft');
    expect(api.sendQuickChatMessage).toHaveBeenCalledTimes(1);
  });

  it('ignores duplicate sends while pending and preserves an edited draft', async () => {
    const pending = deferred<QuickChat>();
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockReturnValue(pending.promise) });
    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    const session = useQuickChatStore.getState().openSession!;
    const first = useQuickChatStore.getState().actions.send(api, session, 'sent');
    useQuickChatStore.getState().actions.setDraft(session.key, 'edited');
    const second = await useQuickChatStore.getState().actions.send(api, session, 'again');
    expect(second).toBe(false);
    pending.resolve(chat('c1'));
    await first;
    expect(useQuickChatStore.getState().operations[session.key]?.draft).toBe('edited');
  });

  it('forks a successful chat with the remaining chats and closes its session', async () => {
    const api = createMockApi();
    const c1 = chat('c1');
    const c2 = chat('c2');
    useQuickChatStore.setState({ chatsByTask: { [key]: [c1, c2] } });
    useQuickChatStore.getState().actions.openChat('/repo', 'task', c1);
    const session = useQuickChatStore.getState().openSession!;
    useQuickChatStore.getState().actions.setDraft(session.key, 'draft');

    await expect(useQuickChatStore.getState().actions.fork(api, session)).resolves.toBe(true);
    expect(api.forkQuickChat).toHaveBeenCalledWith('/repo', 'task', 'c1');
    expect(useQuickChatStore.getState().chatsByTask[key]).toEqual([c2]);
    expect(useQuickChatStore.getState().openSession).toBeNull();
    expect(useQuickChatStore.getState().sessions[session.key]).toBeUndefined();
    expect(useQuickChatStore.getState().operations[session.key]).toBeUndefined();
    expect(api.foldQuickChat).not.toHaveBeenCalled();
    expect(api.deleteQuickChat).not.toHaveBeenCalled();
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('retries a failed fork with a sanitized error and retains the chat', async () => {
    const api = createMockApi({
      forkQuickChat: vi
        .fn()
        .mockRejectedValueOnce(new Error("Error invoking remote method 'forkQuickChat': Error: failed"))
        .mockResolvedValueOnce({ id: 'new-task' } as TaskData),
    });
    const c1 = chat('c1');
    useQuickChatStore.setState({ chatsByTask: { [key]: [c1] } });
    useQuickChatStore.getState().actions.openChat('/repo', 'task', c1);
    const session = useQuickChatStore.getState().openSession!;

    await expect(useQuickChatStore.getState().actions.fork(api, session)).resolves.toBe(false);
    expect(useQuickChatStore.getState().operations[session.key]).toMatchObject({ error: 'failed', failedAction: 'fork' });
    expect(useQuickChatStore.getState().chatsByTask[key]).toEqual([c1]);
    await expect(useQuickChatStore.getState().actions.retry(api, session)).resolves.toBe(true);
    expect(api.forkQuickChat).toHaveBeenCalledTimes(2);
    expect(api.forkQuickChat).toHaveBeenNthCalledWith(1, '/repo', 'task', 'c1');
    expect(api.forkQuickChat).toHaveBeenNthCalledWith(2, '/repo', 'task', 'c1');
    expect(api.deleteQuickChat).not.toHaveBeenCalled();
    expect(api.foldQuickChat).not.toHaveBeenCalled();
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('guards fork for answered, pending, unanswered, and missing chats', async () => {
    const api = createMockApi();
    const answered = chat('answered');
    const pending = chat('pending');
    const unanswered = { ...chat('unanswered'), turns: [{ id: 'user-turn', role: 'user' as const, content: 'question', createdAt: 'now' }] };
    useQuickChatStore.setState({ chatsByTask: { [key]: [answered, pending, unanswered] } });

    useQuickChatStore.getState().actions.openChat('/repo', 'task', pending);
    const pendingSession = useQuickChatStore.getState().openSession!;
    useQuickChatStore.setState({ operations: { [pendingSession.key]: { pending: true, draft: '' } } });
    await expect(useQuickChatStore.getState().actions.fork(api, pendingSession)).resolves.toBe(false);

    useQuickChatStore.getState().actions.openChat('/repo', 'task', unanswered);
    const unansweredSession = useQuickChatStore.getState().openSession!;
    await expect(useQuickChatStore.getState().actions.fork(api, unansweredSession)).resolves.toBe(false);

    useQuickChatStore.getState().actions.startGeneral('/repo', 'task', 'message-1');
    await expect(useQuickChatStore.getState().actions.fork(api, useQuickChatStore.getState().openSession!)).resolves.toBe(false);
    expect(api.forkQuickChat).not.toHaveBeenCalled();
  });
});
