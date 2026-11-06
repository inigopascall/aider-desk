import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DefaultTaskState, type QuickChat, type TaskData } from '@common/types';

import { QuickChatModal } from '../QuickChatModal';
import { QuickChatPassage } from '../QuickChatPassage';
import { QuickChatContext } from '../context';

import { createMockApi } from '@/__tests__/mocks/api';
import { useApi } from '@/contexts/ApiContext';
import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';
import { useProjectStore } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSettingsNavigationStore } from '@/stores/settingsNavigationStore';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/contexts/ApiContext', () => ({ useApi: vi.fn() }));
vi.mock('focus-trap-react', () => ({ FocusTrap: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/ui/Tooltip', () => ({ Tooltip: ({ children }: { children: React.ReactNode }) => children }));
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
const reset = () =>
  useQuickChatStore.setState({
    chatsByTask: {},
    loadState: {},
    loadErrors: {},
    sessions: {},
    openSession: null,
    operations: {},
  });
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
  useProjectStore.setState({ projectTasksMap: new Map() });
  useSettingsStore.setState({ settings: null });
  useSettingsNavigationStore.setState({ settingsPage: null });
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
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    await waitFor(() =>
      expect(api.sendQuickChatMessage).toHaveBeenCalledWith(context.baseDir, context.taskId, expect.objectContaining({ messageId: 'm1', text: 'hello' })),
    );
  });

  it('does not submit default Enter, submits Ctrl+Enter, and preserves Shift+Enter', async () => {
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'hello' } });
    const defaultEnter = fireEvent.keyDown(input, { key: 'Enter' });
    expect(defaultEnter).toBe(true);
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(api.sendQuickChatMessage).toHaveBeenCalled());
  });

  it('submits Enter when submitOnEnter is enabled', async () => {
    useSettingsStore.setState({ settings: { promptBehavior: { submitOnEnter: true } } as never });
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'hello' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(api.sendQuickChatMessage).toHaveBeenCalled());
  });

  it('inserts a Ctrl+Enter newline at the selection when submitOnEnter is enabled', () => {
    useSettingsStore.setState({ settings: { promptBehavior: { submitOnEnter: true } } as never });
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const input = screen.getByLabelText('quickChat.input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'abcd' } });
    input.setSelectionRange(1, 3);
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
    expect(input).toHaveValue('a\nd');
  });

  it('submits Ctrl+Shift+Enter for either setting and never submits during IME composition', async () => {
    for (const submitOnEnter of [false, true]) {
      reset();
      useSettingsStore.setState({ settings: { promptBehavior: { submitOnEnter } } as never });
      useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
      const view = renderModal();
      const input = screen.getByLabelText('quickChat.input');
      fireEvent.change(input, { target: { value: 'hello' } });
      fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true, shiftKey: true });
      await waitFor(() => expect(api.sendQuickChatMessage).toHaveBeenCalled());
      view.unmount();
      api.sendQuickChatMessage.mockClear();
      reset();
      useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
      const composingView = renderModal();
      const composingInput = screen.getByLabelText('quickChat.input');
      fireEvent.change(composingInput, { target: { value: 'hello' } });
      fireEvent.keyDown(composingInput, { key: 'Enter', ctrlKey: true, isComposing: true });
      expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
      composingView.unmount();
    }
  });

  it('quotes a Ctrl-dragged assistant answer into the focused draft', async () => {
    useQuickChatStore.setState({
      chatsByTask: {
        [getQuickChatTaskKey(context.baseDir, context.taskId)]: [{ ...chat, turns: [{ ...chat.turns[1], content: 'answer' }] }],
      },
    });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'draft' } });
    const answer = screen.getByText('answer');
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(answer);
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(answer, { ctrlKey: true });
    fireEvent.mouseUp(window, { ctrlKey: true });
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(input).toHaveValue('draft\n\n> answer\n\n');
    expect(input).toHaveFocus();
    expect((input as HTMLTextAreaElement).selectionStart).toBe((input as HTMLTextAreaElement).value.length);
    expect(api.sendQuickChatMessage).not.toHaveBeenCalled();
    expect(useQuickChatStore.getState().openSession).not.toBeNull();
  });

  it('does not quote user turns or Ctrl-free selections', () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    const answer = screen.getByText('answer');
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(answer);
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(answer, { ctrlKey: false });
    fireEvent.mouseUp(window, { ctrlKey: false });
    expect(input).toHaveValue('');
    fireEvent.mouseDown(document.querySelector('[data-quick-chat-turn="user"] [data-quick-chat-turn-box]')!, { ctrlKey: true });
    fireEvent.mouseUp(window, { ctrlKey: true });
    expect(input).toHaveValue('');
  });

  it('shows the send button only for nonblank drafts within the composer', () => {
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    const composer = input.parentElement!;
    expect(within(composer).queryByLabelText('quickChat.send')).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: '  text  ' } });
    const send = within(composer).getByLabelText('quickChat.send');
    expect(send).toBeInTheDocument();
    expect(send.querySelector('svg')).toHaveClass('h-4', 'w-4');
  });

  it('shows a sanitized error, keeps the draft, and retries', async () => {
    const rejected = vi.fn().mockRejectedValue(new Error("Error invoking remote method 'quickChat': Error: failed"));
    api.sendQuickChatMessage = rejected;
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'retry me' } });
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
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
    fireEvent.keyDown(screen.getByLabelText('quickChat.input'), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(api.sendQuickChatMessage).toHaveBeenCalledWith(context.baseDir, context.taskId, { messageId: 'm1', anchor: chat.anchor }));
  });
  it('sends a typed first question with its anchor', async () => {
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', chat.anchor!);
    renderModal();
    const input = screen.getByLabelText('quickChat.input');
    fireEvent.change(input, { target: { value: 'what is this?' } });
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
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
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    expect(screen.getByText('optimistic question').tagName).toBe('P');
    expect(screen.getByText('optimistic question').closest('[data-quick-chat-turn-box]')).not.toHaveClass('font-bold');
    expect(screen.getByText('optimistic question').closest('strong')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('quickChat.thinking');
    expect(input).toHaveValue('');
    await act(async () => {
      reject(new Error("Error invoking remote method 'send': Error: failed"));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('failed');
    expect(screen.queryByText('optimistic question', { selector: 'p' })).not.toBeInTheDocument();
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
  it('styles only the answer to an explain turn yellow and larger without bold user wrappers', () => {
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
    const answerBox = screen.getByText('answer').closest('[data-quick-chat-turn-box]');
    const followupBox = screen.getByText('followup answer').closest('[data-quick-chat-turn-box]');
    expect(answerBox).toHaveClass('text-warning-light', '[&_p]:text-sm', '[&_li]:text-sm');
    expect(followupBox).not.toHaveClass('text-warning-light');
    expect(screen.getByText('quickChat.explain').closest('strong')).not.toBeInTheDocument();
    expect(screen.getByText('quickChat.explain').closest('[data-quick-chat-turn-box]')).not.toHaveClass('font-bold');
    expect(screen.getByText('followup').closest('strong')).not.toBeInTheDocument();
    expect(followupBox).not.toHaveClass('font-bold');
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
  it('renders plain user markdown without wrapper styling', () => {
    const seeded = {
      ...chat,
      turns: [
        { id: 'u2', role: 'user' as const, content: 'A **bold** question\n\n- first item\n- second item\n\nUse `inline code`.', createdAt: '' },
        { id: 'a2', role: 'assistant' as const, content: 'answer', createdAt: '' },
      ],
    };
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [seeded] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, seeded);
    renderModal();
    const box = screen.getByText('bold').closest<HTMLElement>('[data-quick-chat-turn-box]')!;
    const user = within(box);
    expect(user.getByText('bold').tagName).toBe('STRONG');
    expect(user.getByRole('list')).toBeInTheDocument();
    expect(user.getAllByRole('listitem')).toHaveLength(2);
    expect(user.getByText('inline code').tagName).toBe('SPAN');
    expect(user.getByText('inline code')).toHaveClass('bg-bg-primary-light', 'border', 'font-semibold');
    expect(user.getByText('bold').closest('p')).not.toHaveClass('font-bold');
    expect(box).not.toHaveClass('font-bold');
  });

  it('lays out user and assistant turns with gutters and bordered boxes', () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    for (const [role, size, color, margin] of [
      ['user', 'h-3.5 w-3.5', 'text-text-tertiary', 'mt-[3px]'],
      ['assistant', 'h-4 w-4', 'text-text-muted', 'mt-[1px]'],
    ] as const) {
      const row = document.querySelector(`[data-quick-chat-turn="${role}"]`)!;
      expect(row).toHaveClass('flex', 'items-start', 'gap-2');
      expect(row.firstElementChild).toHaveClass('shrink-0', margin);
      expect(row.firstElementChild?.querySelector('svg')).toHaveClass(size, color);
      expect(row.lastElementChild).toHaveClass('rounded-md', 'border', 'border-border-dark-light', 'bg-bg-secondary', 'p-2');
    }
  });

  it('lays out the thinking status as an assistant turn', () => {
    api.sendQuickChatMessage = vi.fn().mockReturnValue(new Promise<QuickChat>(() => {}));
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    fireEvent.change(screen.getByLabelText('quickChat.input'), { target: { value: 'question' } });
    fireEvent.keyDown(screen.getByLabelText('quickChat.input'), { key: 'Enter', ctrlKey: true });
    const status = screen.getByRole('status');
    expect(status).toHaveClass('flex', 'items-start');
    expect(status.firstElementChild?.querySelector('svg')).toHaveClass('h-4', 'w-4', 'text-text-muted');
    expect(status.lastElementChild).toHaveClass('border-border-dark-light', 'bg-bg-secondary');
    expect(status).toHaveTextContent('quickChat.thinking');
  });

  it('disables fork while sending, without an answer, and for a new session', () => {
    api.sendQuickChatMessage = vi.fn().mockReturnValue(new Promise<QuickChat>(() => {}));
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    const view = renderModal();
    fireEvent.change(screen.getByLabelText('quickChat.input'), { target: { value: 'next' } });
    fireEvent.keyDown(screen.getByLabelText('quickChat.input'), { key: 'Enter', ctrlKey: true });
    expect(screen.getByLabelText('quickChat.fork')).toBeDisabled();
    view.unmount();
    reset();
    const unanswered = { ...chat, turns: [chat.turns[0]] };
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [unanswered] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, unanswered);
    const second = renderModal();
    expect(screen.getByLabelText('quickChat.fork')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('quickChat.fork'));
    expect(api.forkQuickChat).not.toHaveBeenCalled();
    second.unmount();
    reset();
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    expect(screen.getByLabelText('quickChat.fork')).toBeDisabled();
  });

  it('forks a confirmed chat and closes the modal', async () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    fireEvent.click(screen.getByLabelText('quickChat.fork'));
    expect(api.forkQuickChat).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('quickChat.forkConfirm');
    fireEvent.click(screen.getByText('common.confirm'));
    await waitFor(() => expect(api.forkQuickChat).toHaveBeenCalledWith(context.baseDir, context.taskId, 'c1'));
    expect(useQuickChatStore.getState().chatsByTask[getQuickChatTaskKey(context.baseDir, context.taskId)]).toEqual([]);
    expect(useQuickChatStore.getState().openSession).toBeNull();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.foldQuickChat).not.toHaveBeenCalled();
    expect(api.deleteQuickChat).not.toHaveBeenCalled();
  });

  it('shows sanitized fork errors and retains the chat', async () => {
    api.forkQuickChat = vi.fn().mockRejectedValue(new Error("Error invoking remote method 'forkQuickChat': Error: fork failed"));
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    fireEvent.click(screen.getByLabelText('quickChat.fork'));
    fireEvent.click(screen.getByText('common.confirm'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('fork failed'));
    expect(screen.getByRole('alert')).not.toHaveTextContent('Error invoking');
    expect(useQuickChatStore.getState().chatsByTask[getQuickChatTaskKey(context.baseDir, context.taskId)]).toEqual([chat]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('allows fork while the task is running', () => {
    const task: TaskData = {
      id: context.taskId,
      baseDir: context.baseDir,
      name: 'Task',
      state: DefaultTaskState.InProgress,
      aiderTotalCost: 0,
      agentTotalCost: 0,
      mainModel: 'test/model',
    };
    useProjectStore.setState({ projectTasksMap: new Map([[context.baseDir, [task]]]) });
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    expect(screen.getByLabelText('quickChat.fork')).toBeEnabled();
    fireEvent.click(screen.getByLabelText('quickChat.fork'));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('uses the wide modal width', () => {
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    expect(screen.getByRole('dialog')).toHaveClass('w-[calc(1109px_+_2.42rem)]', 'max-w-[94vw]');
  });

  it('disables fold during sending and when there is no answer', () => {
    api.sendQuickChatMessage = vi.fn().mockReturnValue(new Promise<QuickChat>(() => {}));
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    const view = renderModal();
    fireEvent.change(screen.getByLabelText('quickChat.input'), { target: { value: 'next' } });
    fireEvent.keyDown(screen.getByLabelText('quickChat.input'), { key: 'Enter', ctrlKey: true });
    expect(screen.getByLabelText('quickChat.fold')).toBeDisabled();
    view.unmount();
    reset();
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, { ...chat, turns: [] });
    renderModal();
    expect(screen.getByLabelText('quickChat.fold')).toBeDisabled();
  });

  it("shows tabs only for the open reply's chats", () => {
    const other = { ...chat, id: 'other', messageId: 'm2', createdAt: '2025-01-01' };
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat, other] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, chat);
    renderModal();
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(screen.getByRole('tab')).toHaveTextContent('1');
  });

  it('keeps an unsent passage tab after switching tabs and reopens it', () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', chat.anchor!);
    const key = useQuickChatStore.getState().openSession!.key;
    renderModal();
    act(() => {
      fireEvent.click(screen.getByRole('tab', { name: '1' }));
    });
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['1', '2']);
    expect(screen.getByRole('tab', { name: '2' })).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByRole('tab', { name: '2' }));
    expect(useQuickChatStore.getState().openSession?.key).toBe(key);
    expect(screen.getByRole('tab', { name: '2' })).toHaveAttribute('aria-selected', 'true');
  });

  it('closing discards every unsent passage, typed or not', () => {
    const firstAnchor = { ...chat.anchor!, text: 'first passage' };
    const secondAnchor = { ...chat.anchor!, text: 'second passage' };
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', firstAnchor);
    const firstKey = useQuickChatStore.getState().openSession!.key;
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', secondAnchor);
    const secondKey = useQuickChatStore.getState().openSession!.key;
    useQuickChatStore.getState().actions.setDraft(secondKey, 'typed');
    act(() => useQuickChatStore.getState().actions.close());
    expect(useQuickChatStore.getState().sessions[firstKey]).toBeUndefined();
    expect(useQuickChatStore.getState().sessions[secondKey]).toBeUndefined();
  });

  it('renders saved chat tabs in created order and switches chats', () => {
    const older = { ...chat, id: 'c1', createdAt: '2026-01-01' };
    const newer = { ...chat, id: 'c2', createdAt: '2026-02-01' };
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [newer, older] } });
    useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, older);
    renderModal();
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs.map((tab) => tab.textContent)).toEqual(['1', '2']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(tabs[1]);
    expect(useQuickChatStore.getState().openSession?.chatId).toBe(newer.id);
  });

  it('adds a selected tab for an unsaved anchored session', () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(context.baseDir, context.taskId)]: [chat] } });
    useQuickChatStore.getState().actions.startExplanation(api, context.baseDir, context.taskId, 'm1', chat.anchor!);
    renderModal();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['1', '2']);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
  });

  it('closes only when the backdrop receives both mouse events', () => {
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    const view = renderModal();
    const dialog = screen.getByRole('dialog');
    const backdrop = dialog.parentElement!;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(useQuickChatStore.getState().openSession).toBeNull();

    view.unmount();
    reset();
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    const secondDialog = screen.getByRole('dialog');
    const secondBackdrop = secondDialog.parentElement!;
    fireEvent.mouseDown(secondDialog);
    fireEvent.click(secondBackdrop);
    expect(useQuickChatStore.getState().openSession).not.toBeNull();
  });

  it('closes and opens quick-chat settings from the settings button', () => {
    useQuickChatStore.getState().actions.startGeneral(context.baseDir, context.taskId, 'm1');
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'quickChat.settings' }));
    expect(useQuickChatStore.getState().openSession).toBeNull();
    expect(useSettingsNavigationStore.getState().settingsPage).toEqual({
      pageId: 'tasks',
      options: { sectionId: 'quick-chat' },
    });
  });
});
