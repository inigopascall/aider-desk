import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { QuickChatModal } from '../QuickChatModal';
import { QuickChatContext } from '../context';

import type { QuickChat } from '@common/types';

import { createMockApi } from '@/__tests__/mocks/api';
import { useApi } from '@/contexts/ApiContext';
import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/contexts/ApiContext', () => ({ useApi: vi.fn() }));
vi.mock('focus-trap-react', () => ({ FocusTrap: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/common/ConfirmDialog', () => ({
  ConfirmDialog: ({ children, onConfirm }: { children: React.ReactNode; onConfirm: () => void }) => (
    <div role="alertdialog">
      {children}
      <button onClick={onConfirm}>common.confirm</button>
    </div>
  ),
}));

let api = createMockApi();
const context = { baseDir: '/project', taskId: 'task-1', api };
const reset = () => useQuickChatStore.setState({ chatsByTask: {}, loadState: {}, loadErrors: {}, sessions: {}, openSession: null, operations: {} });
const renderModal = () =>
  render(
    <QuickChatContext.Provider value={context}>
      <QuickChatModal active />
    </QuickChatContext.Provider>,
  );
const chat: QuickChat = {
  id: 'c1',
  messageId: 'm1',
  createdAt: '2026-01-01',
  updatedAt: '',
  anchor: { text: 'quoted passage', offset: 0, prefix: '', suffix: '' },
  turns: [
    { id: 'u1', role: 'user', content: 'private prompt', kind: 'explain', createdAt: '2026-01-01' },
    { id: 'a1', role: 'assistant', content: '**answer**', model: 'model-x', truncated: true, createdAt: '2026-01-01' },
  ],
};

beforeEach(() => {
  reset();
  vi.clearAllMocks();
  api = createMockApi();
  context.api = api;
  vi.mocked(useApi).mockReturnValue(api);
});

describe('QuickChatModal', () => {
  it('renders passage, explain label, markdown answer, truncation, and latest model', () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    expect(screen.getByText('quoted passage')).toBeInTheDocument();
    expect(screen.getByText('quickChat.explain')).toBeInTheDocument();
    expect(screen.queryByText('private prompt')).not.toBeInTheDocument();
    expect(screen.getByText('answer').tagName).toBe('STRONG');
    expect(screen.getByText('quickChat.truncated')).toBeInTheDocument();
    expect(screen.getByText(/model-x/)).toBeInTheDocument();
  });

  it('sends Enter but preserves draft on Shift+Enter', async () => {
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'hello' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(api.sendQuickChatMessage).toHaveBeenCalledWith(context.baseDir, context.taskId, expect.objectContaining({ messageId: 'm1', text: 'hello' })),
    );
  });

  it('shows a sanitized error, keeps the draft, and retries', async () => {
    const rejected = vi.fn().mockRejectedValue(new Error("Error invoking remote method 'quickChat': Error: failed"));
    api.sendQuickChatMessage = rejected;
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'retry me' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('failed'));
    expect(input).toHaveValue('retry me');
    rejected.mockResolvedValue({ ...chat, id: 'c2' });
    fireEvent.click(screen.getByText('quickChat.retry'));
    await waitFor(() => expect(rejected).toHaveBeenCalledTimes(2));
  });

  it('closes on Escape', () => {
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useQuickChatStore.getState().openSession).toBeNull();
  });

  it('closes with the close button', () => {
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    fireEvent.click(screen.getByText('quickChat.close'));
    expect(useQuickChatStore.getState().openSession).toBeNull();
  });

  it('retains a draft when an existing chat is closed and reopened', () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    const view = renderModal();
    fireEvent.change(screen.getByLabelText('quickChat.input'), { target: { value: 'saved draft' } });
    fireEvent.click(screen.getByText('quickChat.close'));
    act(() => {
      useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    });
    view.rerender(
      <QuickChatContext.Provider value={context}>
        <QuickChatModal active />
      </QuickChatContext.Provider>,
    );
    expect(screen.getByLabelText('quickChat.input')).toHaveValue('saved draft');
  });

  it('does not render when inactive or without an open session', () => {
    const view = render(
      <QuickChatContext.Provider value={context}>
        <QuickChatModal active={false} />
      </QuickChatContext.Provider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    view.rerender(
      <QuickChatContext.Provider value={context}>
        <QuickChatModal active />
      </QuickChatContext.Provider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
