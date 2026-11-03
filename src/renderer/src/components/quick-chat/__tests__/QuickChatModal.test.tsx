import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { QuickChatModal } from '../QuickChatModal';
import { QuickChatPassage } from '../QuickChatPassage';
import { QuickChatContext } from '../context';

import type { QuickChat } from '@common/types';

import { createMockApi } from '@/__tests__/mocks/api';
import { useApi } from '@/contexts/ApiContext';
import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/contexts/ApiContext', () => ({ useApi: vi.fn() }));
vi.mock('focus-trap-react', () => ({ FocusTrap: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/common/Tooltip', () => ({ Tooltip: ({ children }: { children: React.ReactNode }) => children }));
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
    fireEvent.click(screen.getByLabelText('quickChat.close'));
    expect(useQuickChatStore.getState().openSession).toBeNull();
  });

  it('retains a draft when an existing chat is closed and reopened', () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    const view = renderModal();
    fireEvent.change(screen.getByLabelText('quickChat.input'), { target: { value: 'saved draft' } });
    fireEvent.click(screen.getByLabelText('quickChat.close'));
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

  it('confirms an anchored explanation with the button without text', async () => {
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', chat.anchor!);
    renderModal();
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
    expect(screen.getByLabelText('quickChat.input')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'quickChat.explain' }));
    await waitFor(() => expect(api.sendQuickChatMessage).toHaveBeenCalledWith(context.baseDir, context.taskId, { messageId: 'm1', anchor: chat.anchor }));
  });
  it('confirms an anchored explanation with empty Enter', async () => {
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', chat.anchor!);
    renderModal();
    fireEvent.keyDown(screen.getByLabelText('quickChat.input'), { key: 'Enter' });
    await waitFor(() => expect(api.sendQuickChatMessage).toHaveBeenCalledWith(context.baseDir, context.taskId, { messageId: 'm1', anchor: chat.anchor }));
  });
  it('sends a typed first question with its anchor', async () => {
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', chat.anchor!);
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'what is this?' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(api.sendQuickChatMessage).toHaveBeenCalledWith(context.baseDir, context.taskId, {
        messageId: 'm1',
        anchor: chat.anchor,
        text: 'what is this?',
      }),
    );
  });
  it('discards an unsent passage and draft on Escape', () => {
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', chat.anchor!);
    renderModal();
    fireEvent.change(screen.getByLabelText('quickChat.input'), { target: { value: 'discard' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
    expect(useQuickChatStore.getState().sessions).toEqual({});
    expect(useQuickChatStore.getState().operations).toEqual({});
    expect(useQuickChatStore.getState().openSession).toBeNull();
  });
  it('shows an optimistic user turn and restores it to the input on rejection', async () => {
    let reject!: (reason: Error) => void;
    api.sendQuickChatMessage = vi.fn().mockReturnValue(
      new Promise<QuickChat>((_resolve, fail) => {
        reject = fail;
      }),
    );
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'optimistic question' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('optimistic question')).toHaveClass('font-bold');
    expect(screen.getByRole('status')).toHaveTextContent('quickChat.thinking');
    expect(input).toHaveValue('');
    await act(async () => {
      reject(new Error("Error invoking remote method 'send': Error: failed"));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('failed');
    expect(screen.queryByText('optimistic question', { selector: 'div' })).not.toBeInTheDocument();
    expect(input).toHaveValue('optimistic question');
    expect(screen.getByText('quickChat.retry')).toBeInTheDocument();
  });
  it('renders a blockquote and collapses only passages over five paragraphs', () => {
    const view = render(<QuickChatPassage text={'A\n\nB\n\nC\n\nD'} />);
    expect(view.container.querySelector('blockquote')).toBeInTheDocument();
    expect(screen.queryByText('quickChat.showMore')).not.toBeInTheDocument();
    view.rerender(<QuickChatPassage text={'A\n\nB\n\nC\n\nD\n\nE\n\nF'} />);
    expect(screen.queryByText('F')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('quickChat.showMore'));
    expect(screen.getByText('F')).toBeInTheDocument();
  });
  it('styles only the answer to an explain turn yellow and larger and makes users bold', () => {
    const extended: QuickChat = {
      ...chat,
      turns: [
        ...chat.turns,
        { id: 'u2', role: 'user', content: 'followup', createdAt: '' },
        { id: 'a2', role: 'assistant', content: 'followup answer', createdAt: '' },
      ],
    };
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [extended] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, extended);
    renderModal();
    expect(screen.getByText('answer').closest('p')?.parentElement).toHaveClass('text-warning-light', '[&_p]:text-sm', '[&_li]:text-sm');
    expect(screen.getByText('followup answer').parentElement).not.toHaveClass('text-warning-light');
    expect(screen.getByText('quickChat.explain')).toHaveClass('font-bold');
    expect(screen.getByText('followup')).toHaveClass('font-bold');
  });
  it('folds a confirmed chat and closes without deleting through the API', async () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    fireEvent.click(screen.getByLabelText('quickChat.fold'));
    fireEvent.click(screen.getByText('common.confirm'));
    await waitFor(() => expect(api.foldQuickChat).toHaveBeenCalledWith(context.baseDir, context.taskId, 'c1'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(useQuickChatStore.getState().chatsByTask[getQuickChatTaskKey(context.baseDir, context.taskId)]).toEqual([]);
    expect(api.deleteQuickChat).not.toHaveBeenCalled();
  });
  it('shows sanitized fold errors and retains the chat', async () => {
    api.foldQuickChat = vi.fn().mockRejectedValue(new Error("Error invoking remote method 'fold': Error: fold failed"));
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    fireEvent.click(screen.getByLabelText('quickChat.fold'));
    fireEvent.click(screen.getByText('common.confirm'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('fold failed'));
    expect(screen.getByRole('alert')).not.toHaveTextContent('Error invoking');
    expect(useQuickChatStore.getState().chatsByTask[getQuickChatTaskKey(context.baseDir, context.taskId)]).toEqual([chat]);
  });
  it('disables fold during sending and when there is no answer', () => {
    api.sendQuickChatMessage = vi.fn().mockReturnValue(new Promise<QuickChat>(() => {}));
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    const view = renderModal();
    fireEvent.change(screen.getByLabelText('quickChat.input'), { target: { value: 'next' } });
    fireEvent.keyDown(screen.getByLabelText('quickChat.input'), { key: 'Enter' });
    expect(screen.getByLabelText('quickChat.fold')).toBeDisabled();
    view.unmount();
    reset();
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, { ...chat, turns: [] });
    renderModal();
    expect(screen.getByLabelText('quickChat.fold')).toBeDisabled();
  });
});
