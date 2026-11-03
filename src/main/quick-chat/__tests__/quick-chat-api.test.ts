import { describe, expect, it, beforeEach, vi } from 'vitest';

import { QuickChatApi } from '../quick-chat-api';
import { QuickChatError } from '../errors';

const { getManager } = vi.hoisted(() => ({ getManager: vi.fn() }));
vi.mock('../instance', () => ({ getQuickChatManager: getManager }));

const routes = new Map<string, any>();
const router = { post: (path: string, handler: any) => routes.set(path, handler) } as any;
const manager = { send: vi.fn(async () => ({ id: 'chat' })), list: vi.fn(async () => []), delete: vi.fn(async () => undefined) };
const invoke = async (path: string, body: unknown) => {
  const response = {
    status: vi.fn(function (this: any) {
      return this;
    }),
    json: vi.fn(function (this: any) {
      return this;
    }),
    writableEnded: false,
  } as any;
  await routes.get(path)({ body, path, method: 'POST' }, response);
  return response;
};

beforeEach(() => {
  routes.clear();
  vi.clearAllMocks();
  getManager.mockReturnValue(manager);
  new QuickChatApi().registerRoutes(router);
});

describe('QuickChatApi', () => {
  it('sends valid requests and deletes', async () => {
    const body = { projectDir: '/p', taskId: 't', request: { messageId: 'm', text: 'hello' } };
    const response = await invoke('/quick-chat/send', body);
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith({ id: 'chat' });
    expect(manager.send).toHaveBeenCalledWith('/p', 't', body.request);
    const deleted = await invoke('/quick-chat/delete', { projectDir: '/p', taskId: 't', chatId: 'c' });
    expect(deleted.json).toHaveBeenCalledWith({ ok: true });
  });

  it('rejects malformed requests and missing managers', async () => {
    const malformed = await invoke('/quick-chat/send', {});
    expect(malformed.status).toHaveBeenCalledWith(400);
    expect(manager.send).not.toHaveBeenCalled();
    getManager.mockReturnValue(null);
    const unavailable = await invoke('/quick-chat/send', { projectDir: '/p', taskId: 't', request: { messageId: 'm', text: 'x' } });
    expect(unavailable.status).toHaveBeenCalledWith(503);
  });

  it.each([
    ['not-found', 404],
    ['busy', 409],
    ['invalid', 422],
    ['no-model', 422],
    ['too-long', 422],
    ['empty-answer', 422],
  ])('maps %s errors', async (code, status) => {
    manager.send.mockRejectedValueOnce(new QuickChatError(code as any, 'message'));
    const response = await invoke('/quick-chat/send', { projectDir: '/p', taskId: 't', request: { messageId: 'm', text: 'x' } });
    expect(response.status).toHaveBeenCalledWith(status);
    expect(response.json).toHaveBeenCalledWith({ error: 'message', details: 'message' });
  });

  it('returns ordinary provider errors as 500', async () => {
    const error = new Error('provider failed');
    manager.send.mockRejectedValueOnce(error);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await invoke('/quick-chat/send', { projectDir: '/p', taskId: 't', request: { messageId: 'm', text: 'x' } });
    expect(response.status).toHaveBeenCalledWith(500);
    spy.mockRestore();
  });
});
