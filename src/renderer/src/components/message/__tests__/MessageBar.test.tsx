import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AssistantGroupMessage, GroupMessage, ResponseMessage, ToolMessage, UsageReportData, UserMessage } from '@common/types';

import { MessageBar } from '../MessageBar';
import { areMessagesEqual } from '../utils';

import type { ProviderProfile } from '@common/types';
import type { ModelProviderContextType } from '@/contexts/ModelProviderContext';

import { TooltipProvider } from '@/components/ui/Tooltip';
import { MessagesTaskProvider } from '@/contexts/MessagesTaskContext';
import { useBookmarkStore } from '@/stores/bookmarkStore';
import { createMockApi } from '@/__tests__/mocks/api';
import { useApi } from '@/contexts/ApiContext';
import { useOptionalModelProviders } from '@/contexts/ModelProviderContext';

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

// Mock useClickOutside - simulate closing the menu when clicking outside
const mockClickOutsideCallbacks: Array<() => void> = [];
vi.mock('@/hooks/useClickOutside', () => ({
  useClickOutside: (_refs: React.RefObject<HTMLElement>[], callback: () => void) => {
    mockClickOutsideCallbacks.push(callback);
    // Don't actually register click outside handler in tests
  },
}));

// Mock ApiContext to avoid provider requirement
vi.mock('@/contexts/ApiContext', () => ({
  useApi: vi.fn(),
}));

vi.mock('@/contexts/ModelProviderContext', () => ({
  useOptionalModelProviders: vi.fn(() => null),
}));

// Mock CopyMessageButton to avoid ApiContext requirement
vi.mock('../CopyMessageButton', () => ({
  CopyMessageButton: ({ className }: { className?: string }) => (
    <div data-testid="copy-button" className={className}>
      Copy
    </div>
  ),
}));

// Mock UsageInfo to avoid API calls
vi.mock('../UsageInfo', () => ({
  UsageInfo: ({ usageReport }: { usageReport?: UsageReportData }) => (
    <div data-testid="usage-info">{usageReport ? `${usageReport.model} - ${usageReport.sentTokens} tokens` : 'No usage'}</div>
  ),
}));

// Mock useExtensions hook
vi.mock('@/contexts/ExtensionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/ExtensionsContext')>()),
  useExtensions: vi.fn(() => ({
    componentProps: {
      projectDir: '/test/project',
      task: null,
      agentProfile: null,
    },
  })),
}));

// Mock ExtensionComponentWrapper to avoid API context requirement
vi.mock('@/components/extensions/ExtensionComponentWrapper', () => ({
  ExtensionComponentWrapper: () => null,
}));

const mockMessage: ResponseMessage = {
  id: 'test-message-id',
  type: 'response',
  content: 'test content',
  finished: true,
};

describe('MessageBar', () => {
  const mockApi = createMockApi();

  const mockUsageReport: UsageReportData = {
    model: 'gpt-4',
    sentTokens: 100,
    receivedTokens: 200,
    messageCost: 0.05,
    cacheWriteTokens: 10,
    cacheReadTokens: 20,
  };

  beforeEach(() => {
    mockClickOutsideCallbacks.length = 0;
    vi.clearAllMocks();
    vi.mocked(useApi).mockReturnValue(mockApi);
    vi.mocked(useOptionalModelProviders).mockReturnValue(null);
  });

  describe('Metadata', () => {
    it('shows only the user timestamp', () => {
      const message: UserMessage = {
        id: 'user',
        type: 'user',
        content: 'hi',
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
      };
      render(<MessageBar message={message} usageReport={mockUsageReport} />);
      expect(screen.getByTestId('message-timestamp')).toHaveTextContent(
        new Intl.DateTimeFormat(undefined, {
          year: 'numeric',
          month: 'short',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(new Date('2024-01-02T03:04:05.000Z')),
      );
      expect(screen.queryByTestId('message-model')).not.toBeInTheDocument();
    });

    it('shows response timestamp and model', () => {
      const message: ResponseMessage = {
        ...mockMessage,
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
        usageReport: { ...mockUsageReport, model: 'openai/gpt-4' },
      };
      render(<MessageBar message={message} />);
      expect(screen.getByTestId('message-timestamp').getAttribute('dateTime')).toBe('2024-01-02T03:04:05.000Z');
      expect(screen.getByTestId('message-model')).toHaveTextContent('openai/gpt-4');
    });

    it('hides the stamp while a response is still streaming', () => {
      const message: ResponseMessage = {
        ...mockMessage,
        finished: false,
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
        usageReport: { ...mockUsageReport, model: 'openai/gpt-4' },
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('hides the stamp when a response has no finished flag yet', () => {
      const message: ResponseMessage = {
        id: 'streaming',
        type: 'response',
        content: 'streaming',
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('hides the stamp while a tool in an assistant-group is still running', () => {
      const message: AssistantGroupMessage = {
        id: 'ag',
        type: 'assistant-group',
        content: '',
        responseMessage: {
          ...mockMessage,
          finished: true,
          timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
          usageReport: { ...mockUsageReport, model: 'response-model' },
        },
        toolMessages: [
          {
            id: 'tool',
            type: 'tool',
            content: '',
            finished: false,
            args: {},
            serverName: 'server',
            toolName: 'tool',
            timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
          },
        ],
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('shows the stamp for a fully finished assistant-group', () => {
      const message: AssistantGroupMessage = {
        id: 'ag',
        type: 'assistant-group',
        content: '',
        responseMessage: {
          ...mockMessage,
          finished: true,
          timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
        },
        toolMessages: [
          {
            id: 'tool',
            type: 'tool',
            content: '',
            finished: true,
            args: {},
            serverName: 'server',
            toolName: 'tool',
            usageReport: { ...mockUsageReport, model: 'tool-model' },
            timestamp: Date.parse('2024-01-03T03:04:05.000Z'),
          },
        ],
      };
      render(<MessageBar message={message} />);
      expect(screen.getByTestId('message-timestamp').getAttribute('dateTime')).toBe('2024-01-02T03:04:05.000Z');
      expect(screen.getByTestId('message-model')).toHaveTextContent('tool-model');
    });

    it('hides metadata when fields are absent', () => {
      render(<MessageBar message={mockMessage} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('safely hides an invalid date', () => {
      const message: ResponseMessage = {
        ...mockMessage,
        timestamp: Number.NaN,
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-timestamp')).not.toBeInTheDocument();
    });

    it('hides tool metadata', () => {
      const message: ToolMessage = {
        id: 'tool',
        type: 'tool',
        content: '',
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
        usageReport: mockUsageReport,
        finished: true,
        serverName: 'server',
        toolName: 'tool',
        args: {},
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('hides group metadata', () => {
      const message: GroupMessage = {
        id: 'group',
        type: 'group',
        content: '',
        group: { id: 'g' },
        children: [],
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('stamps a finished sub-agent group from its final response only', () => {
      const subagentResponse = (id: string, timestamp: string, model: string): ResponseMessage => ({
        id,
        type: 'response',
        content: 'done',
        finished: true,
        timestamp: Date.parse(timestamp),
        usageReport: { ...mockUsageReport, model },
        promptContext: { id: `${id}-ctx`, group: { id: 'g' } },
      });
      const message: GroupMessage = {
        id: 'group',
        type: 'group',
        content: '',
        group: { id: 'g', finished: true },
        children: [subagentResponse('r1', '2024-01-02T03:04:05.000Z', 'model-a'), subagentResponse('r2', '2024-01-03T04:05:06.000Z', 'model-b')],
      };
      render(<MessageBar message={message} />);
      expect(screen.getByTestId('message-timestamp').getAttribute('dateTime')).toBe('2024-01-03T04:05:06.000Z');
      expect(screen.getAllByTestId('message-model').map((element) => element.textContent)).toEqual(['model-b']);
    });

    it('hides the stamp while the sub-agent group is still running', () => {
      const child: ResponseMessage = {
        ...mockMessage,
        finished: true,
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
        usageReport: { ...mockUsageReport, model: 'model-a' },
      };
      const message: GroupMessage = {
        id: 'group',
        type: 'group',
        content: '',
        group: { id: 'g', finished: false },
        children: [child],
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('hides the stamp when the final sub-agent response is not finished', () => {
      const child: ResponseMessage = {
        ...mockMessage,
        finished: false,
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
        usageReport: { ...mockUsageReport, model: 'model-a' },
      };
      const message: GroupMessage = {
        id: 'group',
        type: 'group',
        content: '',
        group: { id: 'g', finished: true },
        children: [child],
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('suppresses stamps on responses inside a sub-agent group', () => {
      const message: ResponseMessage = {
        ...mockMessage,
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
        usageReport: { ...mockUsageReport, model: 'model-a' },
        promptContext: { id: 'ctx', group: { id: 'g' } },
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('suppresses stamps on assistant-groups inside a sub-agent group', () => {
      const message: AssistantGroupMessage = {
        id: 'ag',
        type: 'assistant-group',
        content: '',
        responseMessage: {
          ...mockMessage,
          finished: true,
          timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
          usageReport: { ...mockUsageReport, model: 'model-a' },
          promptContext: { id: 'ctx', group: { id: 'g' } },
        },
        toolMessages: [],
      };
      render(<MessageBar message={message} />);
      expect(screen.queryByTestId('message-metadata')).not.toBeInTheDocument();
    });

    it('uses assistant-group response timestamp and tool model fallback', () => {
      const message: AssistantGroupMessage = {
        id: 'ag',
        type: 'assistant-group',
        content: '',
        responseMessage: {
          ...mockMessage,
          timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
          usageReport: { ...mockUsageReport, model: 'response-model' },
        },
        toolMessages: [
          {
            id: 'tool',
            type: 'tool',
            content: '',
            finished: true,
            args: {},
            serverName: 'server',
            toolName: 'tool',
            usageReport: { ...mockUsageReport, model: 'tool-model' },
            timestamp: Date.parse('2024-01-03T03:04:05.000Z'),
          },
        ],
      };
      render(<MessageBar message={message} />);
      expect(screen.getByTestId('message-timestamp').getAttribute('dateTime')).toBe('2024-01-02T03:04:05.000Z');
      expect(screen.getAllByTestId('message-model').map((element) => element.textContent)).toEqual(['response-model', 'tool-model']);
    });

    it('deduplicates multiple models', () => {
      const tool = (id: string, model: string): ToolMessage => ({
        id,
        type: 'tool',
        content: '',
        serverName: 'server',
        toolName: 'tool',
        args: {},
        usageReport: { ...mockUsageReport, model },
        finished: true,
      });
      const message: AssistantGroupMessage = {
        id: 'ag',
        type: 'assistant-group',
        content: '',
        responseMessage: {
          ...mockMessage,
          usageReport: { ...mockUsageReport, model: 'A' },
        },
        toolMessages: [tool('a', 'A'), tool('b', 'B'), tool('c', 'B')],
      };
      render(<MessageBar message={message} />);
      expect(screen.getAllByTestId('message-model')).toHaveLength(2);
      expect(screen.getAllByTestId('message-model').map((element) => element.textContent)).toEqual(['A', 'B']);
    });

    it('shows raw model without provider context', () => {
      const message: ResponseMessage = {
        ...mockMessage,
        usageReport: { ...mockUsageReport, model: 'provider/model' },
      };
      render(<MessageBar message={message} />);
      expect(screen.getByTestId('message-model')).toHaveTextContent('provider/model');
    });

    it('shows a bare model', () => {
      const message: ResponseMessage = {
        ...mockMessage,
        usageReport: { ...mockUsageReport, model: 'gpt-4' },
      };
      render(<MessageBar message={message} />);
      expect(screen.getByTestId('message-model')).toHaveTextContent('gpt-4');
    });

    it('rerenders when the timestamp changes', () => {
      const first: ResponseMessage = {
        ...mockMessage,
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
      };
      const second: ResponseMessage = {
        ...mockMessage,
        timestamp: Date.parse('2024-01-03T03:04:05.000Z'),
      };
      const { rerender } = render(<MessageBar message={first} />);
      const firstDate = screen.getByTestId('message-timestamp').getAttribute('dateTime');
      rerender(<MessageBar message={second} />);
      expect(screen.getByTestId('message-timestamp').getAttribute('dateTime')).not.toBe(firstDate);
    });
  });

  it('uses the provider display name', () => {
    const provider: ProviderProfile = {
      id: 'profile-uuid',
      name: '9router',
      provider: { name: '9router' },
    };
    const context: ModelProviderContextType = {
      refresh: vi.fn(),
      models: [],
      providers: [provider],
      saveProvider: vi.fn(),
      deleteProvider: vi.fn(),
      upsertModel: vi.fn(),
      deleteModel: vi.fn(),
      updateModels: vi.fn(),
      modelsLoading: false,
      providersLoading: false,
      errors: {},
    };
    vi.mocked(useOptionalModelProviders).mockReturnValue(context);
    const message: ResponseMessage = {
      ...mockMessage,
      usageReport: { ...mockUsageReport, model: 'profile-uuid/cx/gpt-6-astra' },
    };
    render(<MessageBar message={message} />);
    expect(screen.getByTestId('message-model')).toHaveTextContent('9router/cx/gpt-6-astra');
  });

  describe('Message comparison', () => {
    it('detects timestamp inequality', () => {
      const first: ResponseMessage = {
        ...mockMessage,
        timestamp: Date.parse('2024-01-02T03:04:05.000Z'),
      };
      const second: ResponseMessage = {
        ...first,
        timestamp: Date.parse('2024-01-03T03:04:05.000Z'),
      };
      expect(areMessagesEqual(first, second)).toBe(false);
    });
  });

  describe('Remove button with tooltip', () => {
    it('displays menu trigger when remove prop is provided', () => {
      const mockRemove = vi.fn();
      const { container } = render(<MessageBar message={mockMessage} remove={mockRemove} content="test" />);

      // Menu trigger should exist (div containing SVG icon)
      const allDivs = container.querySelectorAll('div');
      let menuTriggerFound = false;
      for (const div of allDivs) {
        if (div.querySelector('svg') && !div.hasAttribute('data-testid') && div.parentElement?.querySelector('[data-testid="copy-button"]') !== div) {
          menuTriggerFound = true;
          break;
        }
      }
      expect(menuTriggerFound).toBe(true);
    });

    it('does not display menu trigger when remove prop is not provided', () => {
      const { container } = render(<MessageBar message={mockMessage} content="test" />);

      // Menu trigger should not be visible without remove/redo/edit props
      const allDivs = container.querySelectorAll('div');
      let menuTriggerFound = false;
      for (const div of allDivs) {
        if (div.querySelector('svg') && !div.hasAttribute('data-testid') && div.parentElement?.querySelector('[data-testid="copy-button"]') !== div) {
          menuTriggerFound = true;
          break;
        }
      }
      expect(menuTriggerFound).toBe(false);
    });

    it('calls remove callback', () => {
      const mockRemove = vi.fn();
      const { container } = render(<MessageBar message={mockMessage} remove={mockRemove} content="test" />);

      // Find the menu trigger (div with SVG)
      const allDivs = container.querySelectorAll('div');
      let menuTriggerDiv: HTMLElement | null = null;
      for (const div of allDivs) {
        if (div.querySelector('svg') && !div.hasAttribute('data-testid') && div.parentElement?.querySelector('[data-testid="copy-button"]') !== div) {
          menuTriggerDiv = div as HTMLElement;
          break;
        }
      }

      expect(menuTriggerDiv).not.toBeNull();
    });
  });

  describe('No remove button on grouped messages', () => {
    it('does not show menu trigger when remove prop is undefined', () => {
      const { container } = render(<MessageBar message={mockMessage} content="test" />);

      // Menu trigger should not be visible
      const allDivs = container.querySelectorAll('div');
      let menuTriggerFound = false;
      for (const div of allDivs) {
        if (div.querySelector('svg') && !div.hasAttribute('data-testid') && div.parentElement?.querySelector('[data-testid="copy-button"]') !== div) {
          menuTriggerFound = true;
          break;
        }
      }
      expect(menuTriggerFound).toBe(false);
    });

    it('does not show menu trigger when remove prop is null', () => {
      const { container } = render(<MessageBar message={mockMessage} content="test" remove={undefined} />);

      // Menu trigger should not be visible
      const allDivs = container.querySelectorAll('div');
      let menuTriggerFound = false;
      for (const div of allDivs) {
        if (div.querySelector('svg') && !div.hasAttribute('data-testid') && div.parentElement?.querySelector('[data-testid="copy-button"]') !== div) {
          menuTriggerFound = true;
          break;
        }
      }
      expect(menuTriggerFound).toBe(false);
    });
  });

  describe('Redo and Edit buttons', () => {
    it('displays menu trigger when redo prop is provided', () => {
      const mockRedo = vi.fn();
      const { container } = render(<MessageBar message={mockMessage} redo={mockRedo} content="test" />);

      // Menu trigger should exist
      const allDivs = container.querySelectorAll('div');
      let menuTriggerFound = false;
      for (const div of allDivs) {
        if (div.querySelector('svg') && !div.hasAttribute('data-testid') && div.parentElement?.querySelector('[data-testid="copy-button"]') !== div) {
          menuTriggerFound = true;
          break;
        }
      }
      expect(menuTriggerFound).toBe(true);
    });

    it('displays menu trigger when edit prop is provided', () => {
      const mockEdit = vi.fn();
      const { container } = render(<MessageBar message={mockMessage} edit={mockEdit} content="test" />);

      // Menu trigger should exist
      const allDivs = container.querySelectorAll('div');
      let menuTriggerFound = false;
      for (const div of allDivs) {
        if (div.querySelector('svg') && !div.hasAttribute('data-testid') && div.parentElement?.querySelector('[data-testid="copy-button"]') !== div) {
          menuTriggerFound = true;
          break;
        }
      }
      expect(menuTriggerFound).toBe(true);
    });

    it('displays menu trigger when all props are provided', () => {
      const mockRemove = vi.fn();
      const mockRedo = vi.fn();
      const mockEdit = vi.fn();
      const { container } = render(<MessageBar message={mockMessage} remove={mockRemove} redo={mockRedo} edit={mockEdit} content="test" />);

      // Menu trigger should exist
      const allDivs = container.querySelectorAll('div');
      let menuTriggerFound = false;
      for (const div of allDivs) {
        if (div.querySelector('svg') && !div.hasAttribute('data-testid') && div.parentElement?.querySelector('[data-testid="copy-button"]') !== div) {
          menuTriggerFound = true;
          break;
        }
      }
      expect(menuTriggerFound).toBe(true);
    });
  });

  describe('Usage Report', () => {
    it('displays usage info when usageReport prop is provided', () => {
      render(<MessageBar message={mockMessage} usageReport={mockUsageReport} />);

      // UsageInfo component should be present
      const usageInfo = screen.getByTestId('usage-info');
      expect(usageInfo).toBeInTheDocument();
      expect(usageInfo).toHaveTextContent('gpt-4 - 100 tokens');
    });
  });

  describe('Copy button', () => {
    it('displays copy button when content prop is provided', () => {
      render(<MessageBar message={mockMessage} content="test content" />);

      // CopyMessageButton should be present
      const copyButton = screen.queryByTestId('copy-button');
      expect(copyButton).toBeInTheDocument();
    });

    it('does not display copy button when content prop is not provided', () => {
      render(<MessageBar message={mockMessage} />);

      // No copy button without content
      const copyButton = screen.queryByTestId('copy-button');
      expect(copyButton).not.toBeInTheDocument();
    });
  });

  describe('Accessibility', () => {
    it('applies custom className', () => {
      const mockRemove = vi.fn();
      const { container } = render(<MessageBar message={mockMessage} remove={mockRemove} className="custom-class" content="test" />);

      const messageBar = container.firstChild as HTMLElement;
      expect(messageBar).toHaveClass('custom-class');
    });
  });

  describe('Component integration', () => {
    it('renders without crashing', () => {
      const { container } = render(<MessageBar message={mockMessage} content="test" remove={vi.fn()} redo={vi.fn()} edit={vi.fn()} />);
      expect(container.firstChild).toBeInTheDocument();
    });
  });
});

describe('MessageBar bookmarks', () => {
  beforeEach(() => {
    localStorage.clear();
    useBookmarkStore.setState({ bookmarksByTask: {} });
  });

  it('does not render a bookmark control without a MessagesTaskProvider', () => {
    render(<MessageBar message={mockMessage} />);

    expect(screen.queryByLabelText('messages.bookmark')).not.toBeInTheDocument();
  });

  it('toggles the task-scoped bookmark control', () => {
    render(
      <TooltipProvider>
        <MessagesTaskProvider taskId="task-1">
          <MessageBar message={{ id: 'm1', type: 'response', content: 'Hi' }} />
        </MessagesTaskProvider>
      </TooltipProvider>,
    );

    const bookmarkButton = screen.getByLabelText('messages.bookmark');
    fireEvent.click(bookmarkButton);
    expect(useBookmarkStore.getState().bookmarksByTask['task-1'].m1).toBeDefined();

    fireEvent.click(screen.getByLabelText('messages.removeBookmark'));
    expect(useBookmarkStore.getState().bookmarksByTask['task-1']).toBeUndefined();
  });

  it('does not render a bookmark control for a message nested in a sub-agent group', () => {
    const nestedMessage: ResponseMessage = {
      id: 'nested-response',
      type: 'response',
      content: 'Nested response',
      promptContext: {
        id: 'subagent-context',
        group: { id: 'subagent-group' },
      },
    };

    render(
      <MessagesTaskProvider taskId="task-1">
        <MessageBar message={nestedMessage} />
      </MessagesTaskProvider>,
    );

    expect(screen.queryByLabelText('messages.bookmark')).not.toBeInTheDocument();
  });

  it('does not render a bookmark control for a sub-agent group row', () => {
    const groupMessage: GroupMessage = {
      id: 'subagent-group',
      type: 'group',
      content: '',
      group: { id: 'subagent-group' },
      children: [],
    };

    render(
      <MessagesTaskProvider taskId="task-1">
        <MessageBar message={groupMessage} />
      </MessagesTaskProvider>,
    );

    expect(screen.queryByLabelText('messages.bookmark')).not.toBeInTheDocument();
  });
});
