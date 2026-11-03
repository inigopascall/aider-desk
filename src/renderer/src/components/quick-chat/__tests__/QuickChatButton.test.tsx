import { act, render, screen } from '@testing-library/react';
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

  it('returns null without a provider', () => {
    const { container } = render(<QuickChatButton messageId={messageId} />);

    expect(container).toBeEmptyDOMElement();
  });
});
