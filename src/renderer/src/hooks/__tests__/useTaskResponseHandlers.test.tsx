import { act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isResponseMessage } from '@common/types';

import { useTaskResponseHandlers, cleanupProcessingResponseMessage } from '../useTaskResponseHandlers';

import type { Message, ResponseChunkData, ResponseCompletedData, ResponseMessage, UsageReportData } from '@common/types';

import { render } from '@/__tests__/render';
import { createMockApi } from '@/__tests__/mocks/api';
import { useApi } from '@/contexts/ApiContext';
import { setMessages, useTaskStore } from '@/stores/taskStore';

vi.mock('@/contexts/ApiContext', () => ({
  useApi: vi.fn(),
}));

const TestComponent = () => {
  useTaskResponseHandlers('/project', 'task-123');
  return null;
};

describe('useTaskResponseHandlers', () => {
  const mockApi = createMockApi();
  let chunkHandler: ((data: ResponseChunkData) => void) | undefined;
  let completedHandler: ((data: ResponseCompletedData) => void) | undefined;

  const createChunkData = (overrides: Partial<ResponseChunkData> = {}): ResponseChunkData => ({
    baseDir: '/project',
    taskId: 'task-123',
    messageId: 'resp-1',
    chunk: 'chunk',
    ...overrides,
  });

  const createCompletedData = (overrides: Partial<ResponseCompletedData> = {}): ResponseCompletedData => ({
    type: 'response-completed',
    baseDir: '/project',
    taskId: 'task-123',
    messageId: 'resp-1',
    content: '',
    timestamp: 100,
    ...overrides,
  });

  const getMessages = () => useTaskStore.getState().taskMessagesMap.get('task-123');

  const getResponseMessage = (): ResponseMessage | undefined => {
    const message = getMessages()?.[0];
    return message && isResponseMessage(message) ? message : undefined;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    chunkHandler = undefined;
    completedHandler = undefined;
    vi.mocked(useApi).mockReturnValue(mockApi);
    vi.mocked(mockApi.addResponseChunkListener).mockImplementation((_baseDir: string, _taskId: string, handler: (data: ResponseChunkData) => void) => {
      chunkHandler = handler;
      return () => {};
    });
    vi.mocked(mockApi.addResponseCompletedListener).mockImplementation((_baseDir: string, _taskId: string, handler: (data: ResponseCompletedData) => void) => {
      completedHandler = handler;
      return () => {};
    });
    useTaskStore.getState().unloadTask('task-123');
    setMessages('task-123', () => []);
    cleanupProcessingResponseMessage('task-123');
  });

  it('creates a new response message from the first chunk', async () => {
    render(<TestComponent />);

    act(() => {
      chunkHandler?.(createChunkData({ chunk: 'streamed', reasoning: 'thinking' }));
    });

    await waitFor(() => expect(getMessages())?.toHaveLength(1));
    expect(getMessages()?.[0]).toMatchObject({ id: 'resp-1', type: 'response', content: 'streamed', reasoning: 'thinking' });
  });

  it('completion with pending chunks produces a new immutable object and applies the usage report', async () => {
    render(<TestComponent />);

    act(() => {
      chunkHandler?.(createChunkData({ chunk: 'streamed', reasoning: 'thinking' }));
    });
    await waitFor(() => expect(getResponseMessage()).toMatchObject({ content: 'streamed' }));
    const beforeCompletion = getResponseMessage();
    const usageReport: UsageReportData = { model: 'test-model', sentTokens: 1, receivedTokens: 2, messageCost: 0.01 };

    act(() => {
      completedHandler?.(createCompletedData({ usageReport, promptContext: { id: 'prompt-1', userMessageId: 'user-1' } }));
    });

    await waitFor(() => expect(getResponseMessage()?.usageReport).toEqual(usageReport));

    const afterCompletion = getResponseMessage();
    expect(afterCompletion).not.toBe(beforeCompletion);
    expect(afterCompletion).toMatchObject({
      content: 'streamed',
      reasoning: 'thinking',
      usageReport,
      promptContext: { id: 'prompt-1', userMessageId: 'user-1' },
    });
    // the previously published object must not be mutated in place
    expect(beforeCompletion?.usageReport).toBeUndefined();
    expect(beforeCompletion?.promptContext).toBeUndefined();
  });

  it('completion with full content replaces the streaming message with a new finished object', async () => {
    render(<TestComponent />);

    act(() => {
      chunkHandler?.(createChunkData({ chunk: 'partial' }));
    });
    await waitFor(() => expect(getResponseMessage()).toMatchObject({ content: 'partial' }));
    const beforeCompletion = getResponseMessage();
    const usageReport: UsageReportData = { model: 'test-model', sentTokens: 5, receivedTokens: 6, messageCost: 0.02 };

    act(() => {
      completedHandler?.(createCompletedData({ content: 'final content', reasoning: 'final reasoning', usageReport }));
    });

    await waitFor(() => expect(getResponseMessage()).toMatchObject({ content: 'final content', finished: true, usageReport }));

    const afterCompletion = getResponseMessage();
    expect(afterCompletion).not.toBe(beforeCompletion);
    expect(beforeCompletion?.finished).toBeUndefined();
  });

  it('accepts late chunks after completion by appending to the published message', async () => {
    render(<TestComponent />);

    act(() => {
      chunkHandler?.(createChunkData({ chunk: 'streamed' }));
    });
    await waitFor(() => expect(getMessages()?.[0]).toMatchObject({ content: 'streamed' }));

    act(() => {
      completedHandler?.(createCompletedData({}));
    });
    await waitFor(() => expect(getMessages()?.[0]).toMatchObject({ content: 'streamed' }));

    act(() => {
      chunkHandler?.(createChunkData({ chunk: '-late' }));
    });

    await waitFor(() => expect(getMessages()?.[0]).toMatchObject({ content: 'streamed-late' }));
  });

  it('adds a reflected message before a newly created response message on a chunk', async () => {
    render(<TestComponent />);

    act(() => {
      chunkHandler?.(createChunkData({ messageId: 'resp-new', chunk: 'c', reflectedMessage: 'reflection' }));
    });

    await waitFor(() => expect(getMessages()).toHaveLength(2));
    expect(getMessages()?.[0]).toMatchObject({ type: 'reflected-message', content: 'reflection', responseMessageId: 'resp-new' });
    expect(getMessages()?.[1]).toMatchObject({ id: 'resp-new', type: 'response', content: 'c' });
  });

  it('adds a reflected message with a finished response on completion when the message is unknown', async () => {
    render(<TestComponent />);

    act(() => {
      completedHandler?.(createCompletedData({ messageId: 'resp-new', content: 'final', reflectedMessage: 'reflection' }));
    });

    await waitFor(() => expect(getMessages()).toHaveLength(2));
    expect(getMessages()?.[0]).toMatchObject({ type: 'reflected-message', content: 'reflection', responseMessageId: 'resp-new' });
    expect(getMessages()?.[1]).toMatchObject({ id: 'resp-new', type: 'response', content: 'final', finished: true });
  });

  it('removes loading messages on interrupt while keeping published messages untouched', async () => {
    render(<TestComponent />);
    const responseMessage: Message = { id: 'resp-1', type: 'response', content: 'answer' };
    setMessages('task-123', () => [responseMessage, { id: 'loading-1', type: 'loading', content: '' }]);

    act(() => {
      completedHandler?.(createCompletedData({}));
    });

    await waitFor(() => expect(getMessages()).toHaveLength(1));
    expect(getMessages()?.[0]).toBe(responseMessage);
  });

  it('recreates the message stream after task unload', async () => {
    render(<TestComponent />);

    act(() => {
      chunkHandler?.(createChunkData({ chunk: 'streamed' }));
    });
    await waitFor(() => expect(getMessages())?.toHaveLength(1));

    act(() => {
      useTaskStore.getState().unloadTask('task-123');
      cleanupProcessingResponseMessage('task-123');
    });
    expect(getMessages()).toBeUndefined();

    act(() => {
      setMessages('task-123', () => []);
      chunkHandler?.(createChunkData({ chunk: 'recreated' }));
    });

    await waitFor(() => expect(getMessages())?.toHaveLength(1));
    expect(getMessages()?.[0]).toMatchObject({ id: 'resp-1', content: 'recreated' });
  });
});
