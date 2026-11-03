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
  it.each([false, true])('quotes a ctrl%s-drag inside the response without sending', (shiftKey) => {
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
    fireEvent.mouseDown(node.parentElement!, { button: 0, ctrlKey: true, shiftKey });
    fireEvent.mouseUp(window, { ctrlKey: true, shiftKey });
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

  it('Alt-drag opens a pending anchored session without sending or quoting', async () => {
    const quote = vi.fn();
    render(
      <>
        <ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} />
        <QuickChatModal active />
      </>,
      { wrapper: provider },
    );
    const text = screen.getByText('selected answer text');
    const range = document.createRange();
    range.selectNodeContents(text.firstChild!);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(text, { button: 0, altKey: true });
    fireEvent.mouseUp(window, { altKey: true });
    await waitFor(() => expect(useQuickChatStore.getState().openSession?.anchor).toEqual(expect.objectContaining({ text: 'selected answer text' })));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
    expect(quote).not.toHaveBeenCalled();
  });

  it('does neither for an unfinished response', () => {
    const quote = vi.fn();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(false)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} />, {
      wrapper: provider,
    });
    fireEvent.mouseDown(screen.getByText('selected answer text'), { button: 0, altKey: true });
    fireEvent.mouseUp(window, { altKey: true });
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

  it('draws stretched bands outside observed content and opens on click with no tooltip', async () => {
    const css = setupHighlights();
    const original = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
    try {
      Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [new DOMRect(10, 10, 100, 20)] });
      useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [answeredChat()] } });
      const view = render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, {
        wrapper: provider,
      });
      const content = screen.getByText('selected answer text');
      content.style.lineHeight = '40px';
      content.style.fontSize = '16px';
      fireEvent(window, new Event('resize'));
      await waitFor(() => expect(document.querySelector('.quick-chat-highlight-rect')).toHaveStyle({ height: '40px', top: '0px' }));
      const band = document.querySelector('.quick-chat-highlight-rect') as HTMLElement;
      expect(band.closest('[data-response-content]')).toBeNull();
      fireEvent.mouseMove(content, { clientX: 20, clientY: 2 });
      expect(content.closest('[data-response-content]')).toHaveStyle({ cursor: 'pointer' });
      expect(screen.queryByText('first answer', { selector: 'strong' })).not.toBeInTheDocument();
      fireEvent.click(content, { clientX: 20, clientY: 2 });
      expect(useQuickChatStore.getState().openSession?.chatId).toBe('c1');
      view.unmount();
      expect(css.highlights.get('quick-chat')?.size ?? 0).toBe(0);
    } finally {
      if (original) {
        Object.defineProperty(Range.prototype, 'getClientRects', original);
      } else {
        delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects;
      }
    }
  });

  it('does neither for Alt without a quick-chat provider', () => {
    const quote = vi.fn();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar onQuoteSelection={quote} />);
    const text = screen.getByText('selected answer text');
    const range = document.createRange();
    range.selectNodeContents(text.firstChild!);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.mouseDown(text, { button: 0, altKey: true });
    fireEvent.mouseUp(window, { altKey: true });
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
    await useQuickChatStore.getState().actions.send(api, session, '');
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

  it('drawing bands does not reanchor observed content', async () => {
    const css = setupHighlights();
    const set = vi.spyOn(css.highlights, 'set');
    const original = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
    let view: { unmount: () => void } | undefined;
    try {
      Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value: () => [new DOMRect(10, 10, 100, 20)] });
      useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [answeredChat()] } });
      view = render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, {
        wrapper: provider,
      });
      const layer = document.querySelector('.quick-chat-highlight-layer')!;
      expect(layer.querySelector('.quick-chat-highlight-rect')).toBeInTheDocument();
      const calls = set.mock.calls.length;
      layer.append(document.createElement('div'));
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 40));
      });
      expect(set).toHaveBeenCalledTimes(calls);
      fireEvent.mouseMove(screen.getByText('selected answer text'), { clientX: 20, clientY: 20 });
      expect(screen.queryByRole('tooltip')).toBeNull();
    } finally {
      view?.unmount();
      if (original) {
        Object.defineProperty(Range.prototype, 'getClientRects', original);
      } else {
        delete (Range.prototype as unknown as { getClientRects?: unknown }).getClientRects;
      }
    }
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

  it('prevents only the next Alt release after an explain drag', () => {
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, { wrapper: provider });
    const idle = new KeyboardEvent('keyup', { key: 'Alt', bubbles: true, cancelable: true });
    window.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);
    const text = screen.getByText('selected answer text');
    const range = document.createRange();
    range.selectNodeContents(text.firstChild!);
    window.getSelection()!.addRange(range);
    fireEvent.mouseDown(text, { button: 0, altKey: true });
    fireEvent.mouseUp(window, { altKey: true });
    const release = new KeyboardEvent('keyup', { key: 'Alt', bubbles: true, cancelable: true });
    window.dispatchEvent(release);
    expect(release.defaultPrevented).toBe(true);
    const next = new KeyboardEvent('keyup', { key: 'Alt', cancelable: true });
    window.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(false);
  });
  it.each(['release', 'Escape', 'blur'])('cancels an explain drag on %s', (reason) => {
    const quote = vi.fn();
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} onQuoteSelection={quote} hideMessageBar />, {
      wrapper: provider,
    });
    const text = screen.getByText('selected answer text');
    const range = document.createRange();
    range.selectNodeContents(text.firstChild!);
    window.getSelection()!.addRange(range);
    fireEvent.mouseDown(text, { button: 0, altKey: true });
    if (reason === 'release') {
      fireEvent.keyUp(window, { key: 'Alt' });
    } else if (reason === 'Escape') {
      fireEvent.keyDown(window, { key: 'Escape' });
    } else {
      fireEvent.blur(window);
    }
    fireEvent.mouseUp(window, { altKey: true });
    expect(useQuickChatStore.getState().openSession).toBeNull();
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
    expect(quote).not.toHaveBeenCalled();
  });
  it('prevents Alt clicks on links only when quick chat is available', () => {
    const view = render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} hideMessageBar />, {
      wrapper: provider,
    });
    const content = view.container.querySelector('[data-response-content]')!;
    const link = document.createElement('a');
    link.href = '#';
    link.textContent = 'link';
    content.appendChild(link);
    const click = new MouseEvent('click', { altKey: true, bubbles: true, cancelable: true });
    fireEvent(link, click);
    expect(click.defaultPrevented).toBe(true);
    const ordinary = new MouseEvent('click', { bubbles: true, cancelable: true });
    fireEvent(link, ordinary);
    expect(ordinary.defaultPrevented).toBe(false);
  });
  it('uses a small chat icon and count instead of emoji', () => {
    useQuickChatStore.setState({ chatsByTask: { [getQuickChatTaskKey(baseDir, taskId)]: [answeredChat()] } });
    render(<ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} />, { wrapper: provider });
    const button = screen.getByLabelText('quickChat.open');
    expect(button.querySelector('svg')).toHaveClass('h-4', 'w-4');
    expect(button).not.toHaveTextContent('💬');
    expect(screen.getByText('1')).toHaveClass('text-2xs');
    fireEvent.click(button);
    expect(screen.getByRole('menu')).toHaveClass('text-xs');
  });
  it('discards pending passages without adding a chat menu entry', () => {
    render(
      <>
        <ResponseMessageBlock baseDir={baseDir} message={response(true)} allFiles={[]} renderMarkdown={false} />
        <QuickChatModal active />
      </>,
      { wrapper: provider },
    );
    act(() => useQuickChatStore.getState().actions.startExplanation(context.api, baseDir, taskId, 'm1', answeredChat().anchor!));
    fireEvent.change(screen.getByLabelText('quickChat.input'), { target: { value: 'discard me' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(context.api.sendQuickChatMessage).not.toHaveBeenCalled();
    expect(useQuickChatStore.getState().sessions).toEqual({});
    fireEvent.click(screen.getByLabelText('quickChat.open'));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(useQuickChatStore.getState().openSession?.anchor).toBeUndefined();
  });
});
