import { act, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { QuickChatButton } from '../QuickChatButton';
import { QuickChatContext } from '../context';

import { createMockApi } from '@/__tests__/mocks/api';
import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const baseDir = '/project';
const taskId = 'task-1';
const messageId = 'm1';
const taskKey = getQuickChatTaskKey(baseDir, taskId);
const api = createMockApi();
const chat = { id: 'c1', messageId: 'm1', createdAt: '', updatedAt: '', turns: [] };

const Wrapper = ({ children }: { children: React.ReactNode }) => (
  <QuickChatContext.Provider value={{ baseDir, taskId, api }}>{children}</QuickChatContext.Provider>
);

const button = () => screen.getByRole('button', { name: 'quickChat.open' });

beforeEach(() => {
  useQuickChatStore.setState({
    chatsByTask: {},
    loadState: {},
    loadErrors: {},
    sessions: {},
    openSession: null,
    operations: {},
  });
});

describe('QuickChatButton', () => {
  it('shows the saved chat count only for the current message', () => {
    render(
      <Wrapper>
        <QuickChatButton messageId={messageId} />
      </Wrapper>,
    );

    expect(button()).toHaveClass('text-text-dark', 'hover:text-text-primary');
    expect(button()).not.toHaveClass('text-warning-light');
    expect(button()).not.toHaveTextContent('1');

    act(() => {
      useQuickChatStore.setState({ chatsByTask: { [taskKey]: [{ ...chat, messageId: 'm2' }] } });
    });
    expect(button()).toHaveClass('text-text-dark', 'hover:text-text-primary');
    expect(button()).not.toHaveClass('text-warning-light');
    expect(button()).not.toHaveTextContent('1');

    act(() => {
      useQuickChatStore.setState({ chatsByTask: { [taskKey]: [chat] } });
    });
    expect(button()).toHaveClass('text-warning-light', 'hover:text-warning-light');
    expect(button().querySelector('svg')).not.toHaveClass('text-warning-light');
    expect(screen.getByText('1')).toHaveClass('text-2xs');
    expect(screen.getByText('1')).not.toHaveClass('text-warning-light');

    act(() => {
      useQuickChatStore.setState({ chatsByTask: { [taskKey]: [] } });
    });
    expect(button()).toHaveClass('text-text-dark', 'hover:text-text-primary');
    expect(button()).not.toHaveClass('text-warning-light');
    expect(button()).not.toHaveTextContent('1');
  });

  it('does not count a recoverable unsaved anchored session as a saved chat', () => {
    render(
      <Wrapper>
        <QuickChatButton messageId={messageId} />
      </Wrapper>,
    );

    act(() => {
      useQuickChatStore.getState().actions.startExplanation(api, baseDir, taskId, messageId, {
        text: 'selected text',
        prefix: '',
        suffix: '',
        offset: 0,
      });
    });

    expect(button()).toHaveClass('text-text-dark', 'hover:text-text-primary');
    expect(button()).not.toHaveClass('text-warning-light');
    expect(button()).not.toHaveTextContent('1');
  });

  it('opens saved chats with their titles, types, and turn counts', () => {
    const anchoredChat = {
      ...chat,
      id: 'anchored-chat',
      createdAt: '2026-01-02T03:04:05.000Z',
      anchor: { text: 'the passage', prefix: '', suffix: '', offset: 0 },
      turns: [
        { id: 'turn-1', role: 'user' as const, content: 'Explain this passage.', createdAt: '2026-01-02T03:04:05.000Z' },
        { id: 'turn-2', role: 'assistant' as const, content: 'Here is an explanation.', createdAt: '2026-01-02T03:04:05.000Z' },
      ],
    };
    const generalChat = {
      ...chat,
      id: 'general-chat',
      createdAt: '2026-02-03T04:05:06.000Z',
      turns: [
        { id: 'turn-3', role: 'user' as const, content: 'How does\n  this work?', createdAt: '2026-02-03T04:05:06.000Z' },
        { id: 'turn-4', role: 'assistant' as const, content: 'It works this way.', createdAt: '2026-02-03T04:05:06.000Z' },
        { id: 'turn-5', role: 'user' as const, content: 'Why?', createdAt: '2026-02-03T04:05:06.000Z' },
        { id: 'turn-6', role: 'assistant' as const, content: 'Because.', createdAt: '2026-02-03T04:05:06.000Z' },
      ],
    };

    useQuickChatStore.setState({ chatsByTask: { [taskKey]: [anchoredChat, generalChat] } });
    render(
      <Wrapper>
        <QuickChatButton messageId={messageId} />
      </Wrapper>,
    );

    act(() => button().click());

    expect(screen.getByRole('menu')).toHaveStyle({ width: 'min(640px, calc(100vw - 16px))' });
    const rows = screen.getAllByRole('menuitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('the passage');
    expect(rows[0]).toHaveAccessibleName('the passage');
    expect(within(rows[0]).getByTitle('quickChat.passageChat')).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('2');
    expect(rows[0]).not.toHaveTextContent('2026');
    expect(rows[0]).not.toHaveTextContent('quickChat.general');
    expect(rows[1]).toHaveTextContent('How does this work?');
    expect(rows[1]).toHaveAccessibleName('How does this work?');
    expect(within(rows[1]).getByTitle('quickChat.questionChat')).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('4');
    expect(rows[1]).not.toHaveTextContent('2026');
    expect(rows[1]).not.toHaveTextContent('quickChat.general');
    expect(rows[2]).toHaveTextContent('quickChat.newChat');
  });

  it('returns null without a provider', () => {
    const { container } = render(<QuickChatButton messageId={messageId} />);

    expect(container).toBeEmptyDOMElement();
  });
});
