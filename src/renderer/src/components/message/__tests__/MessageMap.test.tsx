import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AssistantGroupMessage, GroupMessage, LogMessage, Message } from '@common/types';

import { MessageMap } from '../MessageMap';
import { createMessageMapMarkers, createMessageMapTurns, MessageMapRole } from '../messageMapUtils';

import { render } from '@/__tests__/render';
import { useBookmarkStore } from '@/stores/bookmarkStore';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { label?: string; number?: number }) => {
      if (key === 'errors.test') {
        return 'Translated error message';
      }
      if (key === 'messages.map.goToLog') {
        return `${key} ${values?.label}`;
      }
      if (values?.label !== undefined) {
        return `${key} ${values.label} ${values.number}`;
      }
      if (values?.number !== undefined) {
        return `${key} ${values.number}`;
      }
      return key;
    },
  }),
}));

const messages: Message[] = [
  { id: 'user-1', type: 'user', content: 'First question' },
  { id: 'tool-1', type: 'tool', content: 'Tool output' },
  { id: 'assistant-1', type: 'response', content: 'First answer' },
  { id: 'user-2', type: 'user', content: 'Second question' },
  { id: 'assistant-2', type: 'response', content: 'Latest answer' },
];

const logs: LogMessage[] = [
  { id: 'info', type: 'log', level: 'info', content: 'Information message' },
  { id: 'warning', type: 'log', level: 'warning', content: 'Warning message' },
  { id: 'error', type: 'log', level: 'error', content: 'errors.test' },
];

const markerName = (role: MessageMapRole, number: number) =>
  `messages.map.goToMessage messages.map.${role === MessageMapRole.User ? 'userPrompt' : 'assistantReply'} ${number}`;

const renderMap = (overrides: Partial<Parameters<typeof MessageMap>[0]> = {}) =>
  render(<MessageMap taskId="task-1" messages={messages} visibleIndex={0} onNavigate={vi.fn()} onScrollToBottom={vi.fn()} {...overrides} />);

describe('MessageMap', () => {
  beforeEach(() => {
    useBookmarkStore.setState({
      bookmarksByTask: {
        'task-1': Object.fromEntries(
          messages
            .filter((message) => message.type === 'user' || message.type === 'response')
            .map((message) => [message.id, { id: message.id, label: '', createdAt: 0 }]),
        ),
      },
    });
  });

  it.each([
    { log: logs[0], color: 'bg-text-muted', preview: 'Information message' },
    { log: logs[1], color: 'bg-warning', preview: 'Warning message' },
    { log: logs[2], color: 'bg-error-light', preview: 'Translated error message' },
  ])('shows a navigable $log.level log marker with a translated preview', async ({ log, color, preview }) => {
    const onNavigate = vi.fn();
    renderMap({ messages: [messages[0], log, messages[2]], visibleIndex: 1, onNavigate });
    const marker = screen.getByRole('button', { name: `messages.map.goToLog messages.map.${log.level}` });

    expect(marker.firstChild).toHaveClass('h-1', 'w-4', 'rounded-full', 'hover:w-5', color);
    expect(marker.querySelector('svg')).not.toBeInTheDocument();
    expect(marker).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('button', { name: markerName(MessageMapRole.User, 1) })).toHaveAttribute('aria-current', 'true');
    fireEvent.focus(marker);
    await waitFor(() => expect(screen.getByText(preview)).toBeInTheDocument());
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.click(marker);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(1, false);
    fireEvent.blur(marker);
  });

  it('shows the map for log-only conversations without selecting a user marker', () => {
    renderMap({ messages: logs });
    expect(screen.getByRole('navigation')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /messages.map.goToLog/ })).toHaveLength(3);
    expect(screen.queryByRole('button', { current: true })).not.toBeInTheDocument();
  });

  it('previews the assistant reply on hover without navigating and navigates to it on click', async () => {
    const onNavigate = vi.fn();
    renderMap({ onNavigate });
    const marker = screen.getByRole('button', {
      name: markerName(MessageMapRole.Assistant, 2),
    });

    fireEvent.pointerEnter(marker);
    await waitFor(() => expect(screen.getByText('Latest answer')).toBeInTheDocument());
    expect(onNavigate).not.toHaveBeenCalled();

    fireEvent.click(marker);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(4, false);
    fireEvent.pointerLeave(marker);
  });

  it('shows the updated streaming preview when the marker is hovered after an update', async () => {
    const onNavigate = vi.fn();
    const { rerender } = renderMap({ onNavigate });
    const updatedMessages = messages.map((message) => (message.id === 'assistant-2' ? { ...message, content: 'Latest answer continued' } : message));
    rerender(<MessageMap taskId="task-1" messages={updatedMessages} visibleIndex={0} onNavigate={onNavigate} onScrollToBottom={vi.fn()} />);
    const marker = screen.getByRole('button', {
      name: markerName(MessageMapRole.Assistant, 2),
    });

    fireEvent.pointerEnter(marker);
    await waitFor(() => expect(screen.getByText('Latest answer continued')).toBeInTheDocument());
    fireEvent.click(marker);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(4, false);
    fireEvent.pointerLeave(marker);
  });

  it('navigates to a bookmarked user prompt on click', () => {
    const onNavigate = vi.fn();
    renderMap({ onNavigate });

    fireEvent.click(screen.getByRole('button', { name: markerName(MessageMapRole.User, 2) }));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(3, false);
  });

  it('previews on keyboard focus without navigating', async () => {
    const onNavigate = vi.fn();
    renderMap({ onNavigate });
    const marker = screen.getByRole('button', {
      name: markerName(MessageMapRole.User, 1),
    });

    fireEvent.focus(marker);
    await waitFor(() => expect(screen.getByText('First question')).toBeInTheDocument());
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.blur(marker);
  });

  it('colors user markers green and assistant markers blue', () => {
    useBookmarkStore.setState({ bookmarksByTask: {} });
    renderMap();
    expect(screen.getByRole('button', { name: markerName(MessageMapRole.User, 1) }).firstChild).toHaveClass('bg-success-light');
    expect(
      screen.getByRole('button', {
        name: markerName(MessageMapRole.Assistant, 2),
      }).firstChild,
    ).toHaveClass('bg-info-light');
  });

  it('marks the nearest bookmarked message at or before the visible index', () => {
    const { rerender } = renderMap({ visibleIndex: 0 });
    const firstMarker = screen.getByRole('button', {
      name: markerName(MessageMapRole.User, 1),
    });
    expect(firstMarker).toHaveAttribute('aria-current', 'true');
    expect(firstMarker.firstChild).toHaveClass('ring-1');

    const renderAt = (visibleIndex: number) =>
      rerender(<MessageMap taskId="task-1" messages={messages} visibleIndex={visibleIndex} onNavigate={vi.fn()} onScrollToBottom={vi.fn()} />);

    renderAt(2);
    expect(screen.getByRole('button', { name: markerName(MessageMapRole.User, 1) })).toHaveAttribute('aria-current', 'true');
    expect(
      screen.getByRole('button', {
        name: markerName(MessageMapRole.Assistant, 1),
      }),
    ).not.toHaveAttribute('aria-current');

    renderAt(4);
    expect(screen.getByRole('button', { name: markerName(MessageMapRole.User, 2) })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: markerName(MessageMapRole.User, 1) })).not.toHaveAttribute('aria-current');
    expect(
      screen.getByRole('button', {
        name: markerName(MessageMapRole.Assistant, 2),
      }),
    ).not.toHaveAttribute('aria-current');
  });

  it('becomes opaque only on hover, has a solid background and no left border', () => {
    renderMap();
    const nav = screen.getByRole('navigation');
    expect(nav).toHaveClass('opacity-10', 'hover:opacity-100', 'border-y', 'border-r', 'hover:bg-bg-primary-light');
    expect(nav.className).not.toContain('focus-within:opacity-100');
    expect(nav.className).not.toMatch(/(^|\s)border-l(\s|$)/);
    expect(nav.className).not.toContain('hover:scale-[3]');
    expect(nav.className).not.toContain('origin-left');
    expect(nav.className).not.toContain('hover:max-h');
  });

  it('uses yellow for bookmarked user and assistant pills instead of role colours', () => {
    renderMap();
    expect(screen.getByRole('button', { name: markerName(MessageMapRole.User, 1) }).firstChild).toHaveClass('bg-yellow-400');
    expect(screen.getByRole('button', { name: markerName(MessageMapRole.User, 1) }).firstChild).not.toHaveClass('bg-success-light');
    expect(
      screen.getByRole('button', {
        name: markerName(MessageMapRole.Assistant, 1),
      }).firstChild,
    ).toHaveClass('bg-yellow-400');
    expect(
      screen.getByRole('button', {
        name: markerName(MessageMapRole.Assistant, 1),
      }).firstChild,
    ).not.toHaveClass('bg-info-light');
  });

  it('navigates between bookmarks and scrolls to bottom', () => {
    const onNavigate = vi.fn();
    const onScrollToBottom = vi.fn();
    renderMap({ visibleIndex: 3, onNavigate, onScrollToBottom });

    fireEvent.click(screen.getByRole('button', { name: 'messages.map.previousBookmark' }));
    fireEvent.click(screen.getByRole('button', { name: 'messages.map.nextBookmark' }));
    fireEvent.click(screen.getByRole('button', { name: 'messages.scrollToBottom' }));
    expect(onNavigate).toHaveBeenNthCalledWith(1, 2, true);
    expect(onNavigate).toHaveBeenNthCalledWith(2, 4, true);
    expect(onNavigate).toHaveBeenCalledTimes(2);
    expect(onScrollToBottom).toHaveBeenCalledOnce();
  });

  it('disables bookmark navigation at the boundaries', () => {
    const { rerender } = renderMap({ visibleIndex: 0 });
    expect(screen.getByRole('button', { name: 'messages.map.previousBookmark' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'messages.map.nextBookmark' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'messages.scrollToBottom' })).toBeEnabled();

    rerender(<MessageMap taskId="task-1" messages={messages} visibleIndex={4} onNavigate={vi.fn()} onScrollToBottom={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'messages.map.previousBookmark' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'messages.map.nextBookmark' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'messages.scrollToBottom' })).toBeEnabled();
  });

  it('hides the map without conversational messages', () => {
    renderMap({ messages: [] });
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('shows the map without bookmarks', () => {
    useBookmarkStore.setState({ bookmarksByTask: {} });
    renderMap();
    expect(screen.getByRole('navigation')).toBeInTheDocument();
  });
});

describe('createMessageMapTurns', () => {
  it('groups assistant replies under the preceding user prompt and tracks the last reply', () => {
    expect(createMessageMapTurns(messages)).toEqual([
      {
        id: '0-user-1',
        number: 1,
        startIndex: 0,
        userIndex: 0,
        userMessageId: 'user-1',
        userPreview: 'First question',
        lastAssistantIndex: 2,
        lastAssistantMessageId: 'assistant-1',
        lastAssistantPreview: 'First answer',
      },
      {
        id: '3-user-2',
        number: 2,
        startIndex: 3,
        userIndex: 3,
        userMessageId: 'user-2',
        userPreview: 'Second question',
        lastAssistantIndex: 4,
        lastAssistantMessageId: 'assistant-2',
        lastAssistantPreview: 'Latest answer',
      },
    ]);
  });

  it('creates a leading turn without a user prompt for replies before the first user message', () => {
    const turns = createMessageMapTurns([{ id: 'assistant-0', type: 'response', content: 'Intro' }, messages[0], messages[2]]);
    expect(turns).toEqual([
      {
        id: '0-assistant-0',
        number: 1,
        startIndex: 0,
        userIndex: null,
        userMessageId: null,
        userPreview: '',
        lastAssistantIndex: 0,
        lastAssistantMessageId: 'assistant-0',
        lastAssistantPreview: 'Intro',
      },
      {
        id: '1-user-1',
        number: 2,
        startIndex: 1,
        userIndex: 1,
        userMessageId: 'user-1',
        userPreview: 'First question',
        lastAssistantIndex: 2,
        lastAssistantMessageId: 'assistant-1',
        lastAssistantPreview: 'First answer',
      },
    ]);
  });

  it('maps compact and nested grouped messages to their containing rendered item', () => {
    const compact: AssistantGroupMessage = {
      id: 'compact',
      type: 'assistant-group',
      content: '',
      responseMessage: {
        id: 'response',
        type: 'response',
        content: 'Compact answer',
      },
      toolMessages: [],
    };
    const group: GroupMessage = {
      id: 'group',
      type: 'group',
      content: '',
      group: { id: 'group', name: 'Thread' },
      children: [messages[0], compact],
    };
    const turns = createMessageMapTurns([messages[3], group]);
    expect(turns.map((turn) => [turn.startIndex, turn.userIndex, turn.lastAssistantIndex])).toEqual([
      [0, 0, null],
      [1, 1, 1],
    ]);
    expect(turns[1].userPreview).toBe('First question');
    expect(turns[1].lastAssistantPreview).toBe('Compact answer');
  });

  it('ignores tool-only groups when building conversational navigation', () => {
    const toolGroup: AssistantGroupMessage = {
      id: 'tools',
      type: 'assistant-group',
      content: '',
      toolMessages: [],
    };
    expect(createMessageMapTurns([messages[0], toolGroup])).toEqual(createMessageMapTurns([messages[0]]));
  });

  it('bounds preview length', () => {
    const turns = createMessageMapTurns([{ id: 'long', type: 'user', content: 'x'.repeat(10000) }]);
    expect(turns[0].userPreview).toHaveLength(280);
  });
});

describe('createMessageMapMarkers', () => {
  it('interleaves logs with conversation markers without changing turn numbering or the last reply', () => {
    const withLogs = [logs[0], messages[0], logs[1], messages[2], logs[2], messages[3], messages[4]];
    const turns = createMessageMapTurns(withLogs);
    expect(turns.map((turn) => turn.number)).toEqual([1, 2]);
    const markers = createMessageMapMarkers(turns, withLogs);
    expect(markers.map((marker) => [marker.index, marker.role, marker.turnNumber])).toEqual([
      [0, MessageMapRole.Log, null],
      [1, MessageMapRole.User, 1],
      [2, MessageMapRole.Log, null],
      [3, MessageMapRole.Assistant, 1],
      [4, MessageMapRole.Log, null],
      [5, MessageMapRole.User, 2],
      [6, MessageMapRole.Assistant, 2],
    ]);
    expect(markers.filter((marker) => marker.role === MessageMapRole.Log).map((marker) => marker.logLevel)).toEqual(['info', 'warning', 'error']);
  });

  it('maps nested logs to the containing rendered item with unique marker IDs', () => {
    const group: GroupMessage = {
      id: 'group',
      type: 'group',
      content: '',
      group: { id: 'group', name: 'Thread' },
      children: [logs[0], { id: 'nested', type: 'group', content: '', group: { id: 'nested', name: 'Nested' }, children: [logs[1], logs[0]] } as GroupMessage],
    };
    const markers = createMessageMapMarkers(createMessageMapTurns([group]), [group]);
    expect(markers).toHaveLength(3);
    expect(markers.every((marker) => marker.index === 0 && marker.role === MessageMapRole.Log)).toBe(true);
    expect(new Set(markers.map((marker) => marker.id)).size).toBe(3);
  });

  it('creates a green user marker and a blue last-assistant marker per turn in scroll order', () => {
    expect(createMessageMapMarkers(createMessageMapTurns(messages))).toEqual([
      {
        id: '0-user-1-user',
        turnNumber: 1,
        role: MessageMapRole.User,
        index: 0,
        messageId: 'user-1',
        preview: 'First question',
      },
      {
        id: '0-user-1-assistant',
        turnNumber: 1,
        role: MessageMapRole.Assistant,
        index: 2,
        messageId: 'assistant-1',
        preview: 'First answer',
      },
      {
        id: '3-user-2-user',
        turnNumber: 2,
        role: MessageMapRole.User,
        index: 3,
        messageId: 'user-2',
        preview: 'Second question',
      },
      {
        id: '3-user-2-assistant',
        turnNumber: 2,
        role: MessageMapRole.Assistant,
        index: 4,
        messageId: 'assistant-2',
        preview: 'Latest answer',
      },
    ]);
  });

  it('omits the missing side when a turn only has one role', () => {
    expect(createMessageMapMarkers(createMessageMapTurns([{ id: 'u', type: 'user', content: 'Question' }]))).toEqual([
      {
        id: '0-u-user',
        turnNumber: 1,
        role: MessageMapRole.User,
        index: 0,
        messageId: 'u',
        preview: 'Question',
      },
    ]);
  });
});
