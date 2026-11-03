import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResponseMessageBlock } from '../ResponseMessageBlock';
import { MessageBar } from '../MessageBar';

import type { ResponseMessage, QuickChat } from '@common/types';

import { QuickChatContext } from '@/components/quick-chat/context';
import { QuickChatModal } from '@/components/quick-chat/QuickChatModal';
import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';
import { createMockApi } from '@/__tests__/mocks/api';
import { useApi } from '@/contexts/ApiContext';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/contexts/ApiContext', () => ({ useApi: vi.fn() }));
vi.mock('@/components/extensions/ExtensionComponentWrapper', () => ({ ExtensionComponentWrapper: () => null }));
vi.mock('@/components/extensions/useExtensionComponentsWrapper', () => ({
  useExtensionComponentsWrapper: () => ({ isEmpty: true, isExtensionMenuEmpty: true, renderComponents: () => null }),
}));
vi.mock('../CopyMessageButton', () => ({ CopyMessageButton: () => null }));
vi.mock('../UsageInfo', () => ({ UsageInfo: () => null }));
vi.mock('@/hooks/useClickOutside', () => ({ useClickOutside: () => undefined }));
vi.mock('@/hooks/useParsedContent', () => ({ useParsedContent: (_baseDir: string, content: string) => <span>{content}</span> }));
vi.mock('focus-trap-react', () => ({ FocusTrap: ({ children }: { children: React.ReactNode }) => children }));

const baseDir = '/project';
const taskId = 'task-1';
const context = { baseDir, taskId, api: createMockApi() };
const response = (finished: boolean): ResponseMessage => ({ id: 'm1', type: 'response', content: 'selected answer text', finished });
const reset = () => useQuickChatStore.setState({ chatsByTask: {}, loadState: {}, loadErrors: {}, sessions: {}, openSession: null, operations: {} });
const provider = ({ children }: { children: React.ReactNode }) => <QuickChatContext.Provider value={context}>{children}</QuickChatContext.Provider>;
const answeredChat = (): QuickChat => ({
  id: 'c1',
  messageId: 'm1',
  createdAt: '',
  updatedAt: '',
  anchor: { text: 'selected answer text', offset: 0, prefix: '', suffix: '' },
  turns: [{ id: 'a', role: 'assistant', content: '**first answer**', createdAt: '' }],
});
const setupHighlights = () => {
  class TestHighlight extends Set<Range> {
    constructor(...ranges: Range[]) {
      super(ranges);
    }
  }
  vi.stubGlobal('Highlight', TestHighlight);
  const highlights = { highlights: new Map<string, Set<Range>>() };
  vi.stubGlobal('CSS', highlights);
  return highlights;
};

beforeEach(() => {
  reset();
  vi.clearAllMocks();
  context.api = createMockApi();
  vi.mocked(useApi).mockReturnValue(context.api);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.getSelection()?.removeAllRanges();
});

describe('quick chat renderer integration', () => {
  it('quotes a ctrl-drag inside the response without sending', () => {
    const quote = vi.fn();
    const { getByText } = render(
      <ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} />,
      { wrapper: provider },
    );
    const node = getByText('selected answer text').firstChild as Text;
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(node.parentElement!, { button: 0, ctrlKey: true });
    fireEvent.mouseUp(window, { ctrlKey: true });
    expect(quote).toHaveBeenCalledWith('selected answer text');
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('does not quote a ctrl-drag outside the response', () => {
    const quote = vi.fn();
    render(
      <>
        <ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} />
        <span>outside</span>
      </>,
      { wrapper: provider },
    );
    const outside = screen.getByText('outside');
    const range = document.createRange();
    range.selectNodeContents(outside);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(screen.getByText('selected answer text'), { button: 0, ctrlKey: true });
    fireEvent.mouseUp(window, { ctrlKey: true });
    expect(quote).not.toHaveBeenCalled();
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('ctrl-shift-drag on a finished response sends its anchor and not a quote', async () => {
    const quote = vi.fn();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} />, {
      wrapper: provider,
    });
    const text = screen.getByText('selected answer text');
    const range = document.createRange();
    range.selectNodeContents(text.firstChild!);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(text, { button: 0, ctrlKey: true, shiftKey: true });
    fireEvent.mouseUp(window, { ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(context.api.sendQuickChatMessage).toHaveBeenCalledWith(
        baseDir,
        taskId,
        expect.objectContaining({ messageId: 'm1', anchor: expect.objectContaining({ text: 'selected answer text' }) }),
      ),
    );
    expect(quote).not.toHaveBeenCalled();
  });

  it('does neither for an unfinished response', () => {
    const quote = vi.fn();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(false)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} />, {
      wrapper: provider,
    });
    fireEvent.mouseDown(screen.getByText('selected answer text'), { button: 0, ctrlKey: true, shiftKey: true });
    fireEvent.mouseUp(window, { ctrlKey: true, shiftKey: true });
    expect(quote).not.toHaveBeenCalled();
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('cancels selection when control is released', () => {
    const quote = vi.fn();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} />, {
      wrapper: provider,
    });
    fireEvent.mouseDown(screen.getByText('selected answer text'), { button: 0, ctrlKey: true });
    fireEvent.keyUp(window, { key: 'Control' });
    fireEvent.mouseUp(window, { ctrlKey: true });
    expect(quote).not.toHaveBeenCalled();
  });

  it.each([
    ['no provider', null, true, false],
    ['unfinished', context, false, false],
    ['finished provider', context, true, true],
  ])('shows quick-chat availability for %s', (_name, value, finished, available) => {
    render(<ResponseMessageBlock baseDir={baseDir} message={response(finished)} allFiles={[]} renderMarkdown={false} />, {
      wrapper: value ? provider : ({ children }) => <>{children}</>,
    });
    expect(screen.queryByLabelText('quickChat.open') !== null).toBe(available);
  });

  it('starts a general chat without sending when no chats exist', () => {
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} />, { wrapper: provider });
    fireEvent.click(screen.getByLabelText('quickChat.open'));
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
    expect(useQuickChatStore.getState().openSession?.messageId).toBe('m1');
  });

  it('lists existing passage and general chats and opens the selected chat', () => {
    const chat = {
      id: 'c1',
      messageId: 'm1',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
      anchor: { text: 'passage', offset: 0, prefix: '', suffix: '' },
      turns: [],
    } as QuickChat;
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [chat, { ...chat, id: 'c2', anchor: undefined }] } });
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} />, { wrapper: provider });
    fireEvent.click(screen.getByLabelText('quickChat.open'));
    expect(screen.getByLabelText('quickChat.open')).toHaveTextContent('2');
    expect(screen.getByRole('menuitem', { name: /passage/ })).toBeInTheDocument();
    expect(screen.getByText('quickChat.general')).toBeInTheDocument();
    expect(screen.getByText('quickChat.newChat')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: /passage/ }));
    expect(useQuickChatStore.getState().openSession?.chatId).toBe('c1');
  });

  it('renders an answered anchored chat highlight and removes it on unmount', () => {
    const css = setupHighlights();
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [answeredChat()] } });
    const view = render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, {
      wrapper: provider,
    });
    const highlights = css.highlights.get('quick-chat');
    expect(highlights?.size).toBe(1);
    expect([...highlights!][0].toString()).toBe('selected answer text');
    view.unmount();
    expect(css.highlights.get('quick-chat')?.size ?? 0).toBe(0);
  });

  it('does not highlight an unanswered anchored chat', () => {
    const css = setupHighlights();
    const chat = { ...answeredChat(), turns: [] };
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [chat] } });
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, { wrapper: provider });
    expect(css.highlights.get('quick-chat')?.size ?? 0).toBe(0);
  });

  it('restores the highlight when an answered chat is remounted', () => {
    const css = setupHighlights();
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [answeredChat()] } });
    const view = render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, {
      wrapper: provider,
    });
    view.unmount();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, { wrapper: provider });
    expect(css.highlights.get('quick-chat')?.size).toBe(1);
  });

  it('opens the answered chat tooltip from a highlighted range and preserves it while hovered', () => {
    const css = setupHighlights();
    const original = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [new DOMRect(10, 10, 100, 20)] });
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [answeredChat()] } });
    vi.useFakeTimers();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, { wrapper: provider });
    const content = screen.getByText('selected answer text');
    fireEvent.mouseMove(content, { clientX: 20, clientY: 20 });
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(screen.getByText('first answer', { selector: 'strong' })).toBeInTheDocument();
    const tooltip = screen.getByText('first answer', { selector: 'strong' });
    fireEvent.mouseLeave(content);
    fireEvent.mouseEnter(tooltip);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(tooltip).toBeInTheDocument();
    window.getSelection()?.removeAllRanges();
    fireEvent.click(content, { clientX: 20, clientY: 20 });
    expect(useQuickChatStore.getState().openSession?.chatId).toBe('c1');
    if (original) {
      Object.defineProperty(Range.prototype, 'getClientRects', original);
    } else {
      delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects;
    }
    expect(css.highlights.get('quick-chat')?.size).toBe(1);
  });

  it('does neither for Ctrl+Shift without a quick-chat provider', () => {
    const quote = vi.fn();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar onQuoteSelection={quote} />);
    const text = screen.getByText('selected answer text');
    const range = document.createRange();
    range.selectNodeContents(text.firstChild!);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(text, { button: 0, ctrlKey: true, shiftKey: true });
    fireEvent.mouseUp(window, { ctrlKey: true, shiftKey: true });
    expect(quote).not.toHaveBeenCalled();
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('does not send or quote a ctrl-shift selection outside the response', async () => {
    const quote = vi.fn();
    render(
      <>
        <ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} />
        <span>outside</span>
      </>,
      { wrapper: provider },
    );
    const range = document.createRange();
    range.selectNodeContents(screen.getByText('outside'));
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(screen.getByText('selected answer text'), { button: 0, ctrlKey: true, shiftKey: true });
    fireEvent.mouseUp(window, { ctrlKey: true, shiftKey: true });
    await act(async () => undefined);
    expect(quote).not.toHaveBeenCalled();
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
  });

  it('does not show quick chat for a user message in the message bar', () => {
    render(<MessageBar message={{ type: 'user', id: 'u', content: 'x' }} content="x" />, { wrapper: provider });
    expect(screen.queryByLabelText('quickChat.open')).not.toBeInTheDocument();
  });

  it('does not open a chat from the message bar for an unanswered response', () => {
    render(<MessageBar message={response(true)} content="selected answer text" />, { wrapper: provider });
    expect(screen.queryByLabelText('quickChat.open')).not.toBeNull();
    render(<MessageBar message={response(false)} content="selected answer text" />, { wrapper: provider });
    expect(screen.getAllByLabelText('quickChat.open')).toHaveLength(1);
  });

  it('opens the message bar quick-chat button for the response message rather than an assistant group', () => {
    const group = { id: 'group', type: 'assistant-group', content: '', responseMessage: response(true), toolMessages: [] } as never;
    render(<MessageBar message={group} content="" />, { wrapper: provider });
    fireEvent.click(screen.getByLabelText('quickChat.open'));
    expect(useQuickChatStore.getState().openSession?.messageId).toBe('m1');
    expect(useQuickChatStore.getState().openSession?.messageId).not.toBe('group');
  });

  it('resumes a failed anchored session from the message bar without sending again', async () => {
    const api = createMockApi({ sendQuickChatMessage: vi.fn().mockRejectedValue(new Error('failed')) });
    context.api = api;
    vi.mocked(useApi).mockReturnValue(api);
    const anchor = { text: 'selected answer text', prefix: '', suffix: '', offset: 0 };
    useQuickChatStore.getState().actions.startExplanation(api, baseDir, taskId, 'm1', anchor);
    const session = useQuickChatStore.getState().openSession!;
    await waitFor(() => expect(api.sendQuickChatMessage).toHaveBeenCalledTimes(1));
    useQuickChatStore.getState().actions.setDraft(session.key, 'draft');
    useQuickChatStore.getState().actions.close();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} />, { wrapper: provider });
    fireEvent.click(screen.getByLabelText('quickChat.open'));
    expect(screen.getByRole('menuitem', { name: 'selected answer text' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: /selected answer text/ }));
    expect(useQuickChatStore.getState().openSession?.key).toBe(session.key);
    expect(useQuickChatStore.getState().operations[session.key]?.draft).toBe('draft');
    expect(api.sendQuickChatMessage).toHaveBeenCalledTimes(1);
  });

  it('reenters a highlighted tooltip after a rapid hover leaves and returns', () => {
    const css = setupHighlights();
    const original = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
    Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [new DOMRect(10, 10, 100, 20)] });
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [answeredChat()] } });
    vi.useFakeTimers();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, { wrapper: provider });
    const content = screen.getByText('selected answer text');
    fireEvent.mouseMove(content, { clientX: 20, clientY: 20 });
    act(() => vi.advanceTimersByTime(100));
    fireEvent.mouseLeave(content);
    act(() => vi.advanceTimersByTime(50));
    fireEvent.mouseMove(content, { clientX: 20, clientY: 20 });
    act(() => vi.advanceTimersByTime(350));
    expect(screen.getByText('first answer', { selector: 'strong' })).toBeInTheDocument();
    if (original) {
      Object.defineProperty(Range.prototype, 'getClientRects', original);
    } else {
      delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects;
    }
    expect(css.highlights.get('quick-chat')?.size).toBe(1);
  });

  it('updates an anchored highlight when response content mutates', async () => {
    const css = setupHighlights();
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [answeredChat()] } });
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, { wrapper: provider });
    const content = screen.getByText('selected answer text').firstChild as Text;
    content.textContent = 'selected   answer text';
    await waitFor(() => expect([...css.highlights.get('quick-chat')!][0].toString()).toBe('selected   answer text'));
  });

  it('renders the modal for the seeded session', () => {
    useQuickChatStore.getState().actions.startGeneral(baseDir, taskId, 'm1');
    render(<QuickChatModal active />, { wrapper: provider });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
