import { readFileSync } from 'node:fs';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { QuickChatContext } from '../../quick-chat/context';
import { ResponseMessageBlock } from '../ResponseMessageBlock';

import type { ResponseMessage } from '@common/types';
import type { QuickChat } from '@common/types/quick-chat';

import { createMockApi } from '@/__tests__/mocks/api';
import { useQuickChatStore } from '@/stores/quickChatStore';

vi.mock('../MessageBar', () => ({ MessageBar: () => null }));
vi.mock('../CopyMessageButton', () => ({ CopyMessageButton: () => null }));
vi.mock('@/contexts/ApiContext', () => ({ useApi: () => ({}), useOptionalApi: () => ({}), useIsReadonlyView: () => false }));
vi.mock('@/components/common/MermaidDiagram', () => ({ MermaidDiagram: () => null }));
vi.mock('@/components/common/DiffViewer', () => ({ DiffViewer: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const baseMessage = (content: string, finished = true): ResponseMessage => ({
  id: 'm1',
  type: 'response',
  content,
  reasoning: '',
  finished,
});

const anchor = (text: string) => ({ text, prefix: '', suffix: '', offset: 0 });
const answeredChat = (text: string): QuickChat => ({
  id: 'c1',
  createdAt: '',
  updatedAt: '',
  messageId: 'm1',
  anchor: anchor(text),
  turns: [{ id: 'a', createdAt: '', role: 'assistant', content: 'answer' }],
});

const renderMessage = (message: ResponseMessage, withProvider = true, markdown = true, showThinking = true) => {
  const block = (
    <ResponseMessageBlock baseDir="/project" message={message} allFiles={[]} renderMarkdown={markdown} hideMessageBar showThinking={showThinking} />
  );
  return withProvider
    ? render(<QuickChatContext.Provider value={{ baseDir: '/project', taskId: 't1', api: createMockApi() }}>{block}</QuickChatContext.Provider>)
    : render(block);
};

const setChats = (chats: QuickChat[]) => {
  useQuickChatStore.setState({ chatsByTask: { [JSON.stringify(['/project', 't1'])]: chats } });
};

describe('render-time quick-chat marks', () => {
  beforeEach(() => {
    useQuickChatStore.setState({ chatsByTask: {}, sessions: {}, openSession: null, operations: {} });
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => window.setTimeout(callback, 0));
    vi.stubGlobal('cancelIdleCallback', (handle: number) => window.clearTimeout(handle));
  });

  afterEach(() => {
    cleanup();
    window.getSelection()?.removeAllRanges();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('marks an answered anchor across markdown nodes without whitespace', () => {
    setChats([answeredChat('plain bold inline link')]);
    renderMessage(baseMessage('plain **bold** `inline` [link](https://example.com) end'));
    expect(
      Array.from(document.querySelectorAll('[data-chat-id="c1"]'))
        .map((node) => node.textContent)
        .join('')
        .replace(/\s/g, ''),
    ).toBe('plainboldinlinelink');
    expect(document.querySelector('strong [data-chat-id="c1"]')).toBeTruthy();
    expect(document.querySelector('a [data-chat-id="c1"]')).toBeTruthy();
    expect(document.querySelector('span [data-chat-id="c1"]')).toBeTruthy();
  });

  it('marks a passage across two cells of a GFM table row', () => {
    setChats([answeredChat('chosen value')]);
    renderMessage(baseMessage('| Name | Value |\n| --- | --- |\n| chosen | value |'));
    const marks = Array.from(document.querySelectorAll('td [data-chat-id="c1"]'));
    expect(marks).toHaveLength(2);
    expect(
      marks
        .map((node) => node.textContent)
        .join('')
        .replace(/\s/g, ''),
    ).toBe('chosenvalue');
  });

  it('marks a paragraph after a GFM table', () => {
    setChats([answeredChat('selected paragraph')]);
    renderMessage(baseMessage('| Name | Value |\n| --- | --- |\n| chosen | value |\n\nThe selected paragraph follows.'));
    expect(document.querySelector('table')).not.toBeNull();
    expect(
      Array.from(document.querySelectorAll('p [data-chat-id="c1"]'))
        .map((node) => node.textContent)
        .join('')
        .replace(/\s/g, ''),
    ).toBe('selectedparagraph');
  });

  it('marks a passage following GFM strikethrough', () => {
    setChats([answeredChat('selected passage')]);
    renderMessage(baseMessage('~~struck~~ text followed by a selected passage.'));
    expect(document.querySelector('del')?.textContent).toBe('struck');
    expect(
      Array.from(document.querySelectorAll('[data-chat-id="c1"]'))
        .map((node) => node.textContent)
        .join('')
        .replace(/\s/g, ''),
    ).toBe('selectedpassage');
  });

  it('marks passage text in fenced code', async () => {
    setChats([answeredChat('selected const answer')]);
    renderMessage(baseMessage('before selected\n```js\nconst answer = 1;\n```'));
    await waitFor(() => expect(document.querySelector('.token')).not.toBeNull());
    expect(
      Array.from(document.querySelectorAll('.quick-chat-code-mark'))
        .map((node) => node.textContent)
        .join('')
        .replace(/\s/g, ''),
    ).toBe('constanswer');
  });

  it('marks plain unlabelled fenced code', async () => {
    setChats([answeredChat('const answer')]);
    renderMessage(baseMessage('```\nconst answer = 1;\n```'));
    await waitFor(() => expect(document.querySelectorAll('.quick-chat-code-mark')).not.toHaveLength(0));
    expect(
      Array.from(document.querySelectorAll('.quick-chat-code-mark'))
        .map((node) => node.textContent)
        .join('')
        .replace(/\s/g, ''),
    ).toBe('constanswer');
  });

  it.each([
    ['diff', '```diff\n+selected\n```'],
    ['mermaid', '```mermaid\nselected\n```'],
  ])('does not mark %s fenced blocks', (_name, content) => {
    setChats([answeredChat('selected')]);
    renderMessage(baseMessage(content));
    expect(document.querySelectorAll('.quick-chat-mark, .quick-chat-code-mark')).toHaveLength(0);
  });

  it('marks the answer in the legacy thinking format when thinking is hidden', () => {
    setChats([answeredChat('answer')]);
    renderMessage(baseMessage('---\n► **THINKING**\nreasoning\n---\n► **ANSWER**\nanswer'), true, true, false);
    expect(
      Array.from(document.querySelectorAll('[data-chat-id="c1"]'))
        .map((node) => node.textContent)
        .join(''),
    ).toContain('answer');
    expect(document.querySelector('.grid mark')).toBeNull();
  });

  it.each([
    ['unanswered', baseMessage('plain', true), [{ ...answeredChat('plain'), turns: [] }]],
    ['unfinished', baseMessage('plain', false), [answeredChat('plain')]],
    ['no anchor', baseMessage('plain', true), [{ ...answeredChat('plain'), anchor: undefined }]],
    ['nonmarkdown', { ...baseMessage('plain', true), content: 'plain' }, [answeredChat('plain')]],
  ])('%s renders no marks', (name, message, chats) => {
    setChats(chats);
    renderMessage(message, true, name !== 'nonmarkdown');
    expect(document.querySelectorAll('.quick-chat-mark, .quick-chat-code-mark')).toHaveLength(0);
  });

  it('marks only the answer when thinking and answer share the target', () => {
    setChats([answeredChat('target')]);
    renderMessage({ ...baseMessage('target answer'), reasoning: 'target reasoning' });
    expect(
      Array.from(document.querySelectorAll('mark'))
        .map((node) => node.textContent)
        .join(''),
    ).toContain('target');
    expect(document.querySelector('.grid mark')).toBeNull();
  });

  it('renders no marks without a provider', () => {
    setChats([answeredChat('plain')]);
    renderMessage(baseMessage('plain'), false);
    expect(document.querySelectorAll('.quick-chat-mark, .quick-chat-code-mark')).toHaveLength(0);
  });

  it('updates marks when an answered chat is added and removes them with the chat', () => {
    const view = renderMessage(baseMessage('plain'));
    expect(document.querySelectorAll('.quick-chat-mark')).toHaveLength(0);
    act(() => setChats([answeredChat('plain')]));
    expect(document.querySelectorAll('.quick-chat-mark')).toHaveLength(1);
    act(() => setChats([]));
    expect(document.querySelectorAll('.quick-chat-mark')).toHaveLength(0);
    view.unmount();
  });

  it('shares hover state across marks for one chat', () => {
    setChats([answeredChat('plain bold')]);
    renderMessage(baseMessage('plain **bold**'));
    const marks = screen.getAllByRole('mark');
    fireEvent.pointerEnter(marks[0]);
    marks.forEach((mark) => expect(mark).toHaveAttribute('data-hovered', 'true'));
    fireEvent.pointerLeave(marks[0]);
    marks.forEach((mark) => expect(mark).not.toHaveAttribute('data-hovered'));
  });

  it('opens a chat only on a plain click', () => {
    setChats([answeredChat('plain')]);
    renderMessage(baseMessage('plain'));
    const mark = screen.getByRole('mark');
    const openChat = vi.spyOn(useQuickChatStore.getState().actions, 'openChat');
    fireEvent.click(mark);
    fireEvent.click(mark, { altKey: true });
    fireEvent.click(mark, { ctrlKey: true });
    fireEvent.click(mark, { shiftKey: true });
    fireEvent.click(mark, { metaKey: true });
    expect(openChat).toHaveBeenCalledTimes(1);
  });

  it('renders superscript numbers for answered passages and opens the numbered chat', () => {
    const message = baseMessage('first passage and second passage');
    const baselineView = renderMessage(message);
    const baselineContent = baselineView.container.querySelector('[data-response-content]')?.textContent;
    baselineView.unmount();

    const firstChat = { ...answeredChat('first passage'), id: 'c1', createdAt: '2024-01-01T00:00:00.000Z' };
    const secondChat = { ...answeredChat('second passage'), id: 'c2', createdAt: '2024-01-02T00:00:00.000Z' };
    setChats([firstChat, secondChat]);
    const { container } = renderMessage(message);

    const firstNumber = container.querySelector('.quick-chat-number[data-number="1"]');
    const secondNumber = container.querySelector('.quick-chat-number[data-number="2"]');
    expect(firstNumber).not.toBeNull();
    expect(secondNumber).not.toBeNull();
    expect(firstNumber?.textContent).toBe('');
    expect(secondNumber?.textContent).toBe('');
    expect(container.querySelector('[data-response-content]')?.textContent).toBe(baselineContent);

    fireEvent.click(secondNumber!);
    expect(useQuickChatStore.getState().openSession?.chatId).toBe('c2');
  });

  it('numbers answered passages only among chats for the rendered message', () => {
    const message = baseMessage('first passage and second passage');
    const firstChat = { ...answeredChat('first passage'), id: 'c1', createdAt: '2024-01-01T00:00:00.000Z' };
    const secondChat = { ...answeredChat('second passage'), id: 'c2', createdAt: '2024-01-02T00:00:00.000Z' };
    const otherMessageChat = {
      ...answeredChat('other passage'),
      id: 'c3',
      messageId: 'different-message',
      createdAt: '2023-01-01T00:00:00.000Z',
    };
    setChats([firstChat, secondChat, otherMessageChat]);
    const { container } = renderMessage(message);

    expect(container.querySelector('.quick-chat-number[data-number="1"]')).not.toBeNull();
    expect(container.querySelector('.quick-chat-number[data-number="2"]')).not.toBeNull();
    expect(container.querySelector('.quick-chat-number[data-number="3"]')).toBeNull();

    fireEvent.click(container.querySelector('.quick-chat-number[data-number="1"]')!);
    expect(useQuickChatStore.getState().openSession?.chatId).toBe('c1');
  });

  it.each([
    ['altKey', { altKey: true }],
    ['ctrlKey', { ctrlKey: true }],
    ['shiftKey', { shiftKey: true }],
    ['metaKey', { metaKey: true }],
  ])('does not open a chat with %s', (_modifier, modifier) => {
    setChats([answeredChat('plain')]);
    renderMessage(baseMessage('plain'));
    const mark = screen.getByRole('mark');
    const openChat = vi.spyOn(useQuickChatStore.getState().actions, 'openChat');
    fireEvent.click(mark, modifier);
    expect(openChat).not.toHaveBeenCalled();
  });

  it('does not open a chat for a nonempty selection', () => {
    setChats([answeredChat('plain')]);
    renderMessage(baseMessage('plain'));
    const mark = screen.getByRole('mark');
    const openChat = vi.spyOn(useQuickChatStore.getState().actions, 'openChat');
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(mark);
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.click(mark);
    expect(openChat).not.toHaveBeenCalled();
  });

  it('renders a pending mark and underline for an open explanation', async () => {
    const message = baseMessage('plain');
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => window.clearTimeout(handle));
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
      return (this.classList.contains('quick-chat-mark') ? [new DOMRect(20, 20, 50, 10)] : []) as unknown as DOMRectList;
    });
    renderMessage(message);

    act(() => {
      useQuickChatStore.getState().actions.startExplanation(createMockApi(), '/project', 't1', message.id, anchor('plain'));
    });
    const key = useQuickChatStore.getState().openSession!.key;
    expect(document.querySelector(`.quick-chat-mark[data-chat-id="${key}"]`)).toHaveAttribute('data-pending', 'true');
    expect(document.querySelector(`.quick-chat-mark[data-chat-id="${key}"] .quick-chat-number`)).toBeNull();
    await waitFor(() => expect(document.querySelector(`.quick-chat-underline[data-chat-id="${key}"]`)).toHaveAttribute('data-pending', 'true'));
  });

  it('replaces a pending mark and underline with an answered chat', async () => {
    const message = baseMessage('plain');
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => window.clearTimeout(handle));
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
      return (this.classList.contains('quick-chat-mark') ? [new DOMRect(20, 20, 50, 10)] : []) as unknown as DOMRectList;
    });
    renderMessage(message);
    act(() => {
      useQuickChatStore.getState().actions.startExplanation(createMockApi(), '/project', 't1', message.id, anchor('plain'));
    });
    const session = useQuickChatStore.getState().openSession!;
    const chat = answeredChat('plain');
    act(() => {
      setChats([chat]);
      useQuickChatStore.setState({
        sessions: { [session.key]: { ...session, chatId: chat.id } },
        openSession: { ...session, chatId: chat.id },
      });
    });

    expect(document.querySelector(`.quick-chat-mark[data-chat-id="${session.key}"]`)).toBeNull();
    await waitFor(() => expect(document.querySelector('.quick-chat-underline[data-chat-id="c1"]')).not.toHaveAttribute('data-pending'));
    expect(document.querySelector('.quick-chat-mark[data-chat-id="c1"]')).not.toHaveAttribute('data-pending');
  });

  it('removes a pending mark when the explanation is discarded', () => {
    const message = baseMessage('plain');
    renderMessage(message);
    act(() => {
      useQuickChatStore.getState().actions.startExplanation(createMockApi(), '/project', 't1', message.id, anchor('plain'));
    });
    expect(document.querySelector('.quick-chat-mark[data-pending="true"]')).not.toBeNull();
    act(() => useQuickChatStore.getState().actions.close());
    expect(document.querySelector('.quick-chat-mark[data-pending="true"]')).toBeNull();
  });

  it('resumes a pending explanation when its mark is clicked', () => {
    const message = baseMessage('plain');
    renderMessage(message);
    act(() => {
      useQuickChatStore.getState().actions.startExplanation(createMockApi(), '/project', 't1', message.id, anchor('plain'));
    });
    const key = useQuickChatStore.getState().openSession!.key;
    act(() => useQuickChatStore.setState({ openSession: null }));
    fireEvent.click(document.querySelector(`.quick-chat-mark[data-chat-id="${key}"]`)!);
    expect(useQuickChatStore.getState().openSession?.key).toBe(key);
  });

  it('keeps the markers transparent without band decoration', () => {
    const css = readFileSync('src/renderer/src/main.css', 'utf8');
    const rule = css.match(/\.quick-chat-mark\s*\{([^}]+)\}/)?.[1] ?? '';
    expect(rule).toContain('background: transparent');
    expect(rule).toContain('color: inherit');
    expect(rule).not.toMatch(/padding|radius|box-decoration|transition/);
    expect(css).not.toContain(".quick-chat-mark[data-hovered='true']");
  });

  it('draws a sibling layer without mutating content and shares the hovered stroke colour', async () => {
    setChats([answeredChat('plain bold')]);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => window.clearTimeout(handle));
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
      return (this.classList.contains('quick-chat-mark') ? [new DOMRect(20, 20, 50, 10)] : []) as unknown as DOMRectList;
    });
    const { container } = renderMessage(baseMessage('plain **bold**'));
    const content = container.querySelector('[data-response-content]')!;
    const layer = container.querySelector('[data-quick-chat-underlines]')!;
    expect(layer.parentElement).toBe(content.parentElement);
    expect(content.contains(layer)).toBe(false);
    expect(layer).toHaveAttribute('aria-hidden', 'true');
    const changed = vi.fn();
    const observer = new MutationObserver(changed);
    observer.observe(content, { childList: true, subtree: true, characterData: true });
    try {
      await waitFor(() => expect(layer.querySelectorAll('.quick-chat-underline').length).toBeGreaterThan(0));
      expect(changed).not.toHaveBeenCalled();
      const mark = container.querySelector('mark')!;
      fireEvent.pointerEnter(mark);
      layer.querySelectorAll('.quick-chat-underline').forEach((stroke) => expect(stroke).toHaveAttribute('data-hovered', 'true'));
      fireEvent.pointerLeave(mark);
      layer.querySelectorAll('.quick-chat-underline').forEach((stroke) => expect(stroke).not.toHaveAttribute('data-hovered'));
      expect(changed).not.toHaveBeenCalled();
    } finally {
      observer.disconnect();
    }
  });
});
