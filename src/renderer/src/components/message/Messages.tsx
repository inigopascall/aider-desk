import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { MdKeyboardDoubleArrowDown } from 'react-icons/md';
import { useTranslation } from 'react-i18next';
import { GroupMessage, isAssistantGroupMessage, isGroupMessage, isLoadingMessage, isResponseMessage, isUserMessage, Message } from '@common/types';

import { MessageBlockWrapper } from './MessageBlockWrapper';
import { flashMessageElement } from './outline';
import { MessageMap } from './MessageMap';
import { resolveTopLevelMessageId } from './resolve-scroll-target';

import { useScrollingPaused } from '@/hooks/useScrollingPaused';
import { useAltScrollAcceleration } from '@/hooks/useAltScrollAcceleration';
import { useUserMessageNavigation } from '@/hooks/useUserMessageNavigation';
import { MessagesTaskProvider } from '@/contexts/MessagesTaskContext';
import { useProcessedMessages } from '@/hooks/useProcessedMessages';
import { composeMessagesWithWorkflowRuns } from '@/utils/workflow-messages';
import { EMPTY_WORKFLOW_RUNS, WorkflowRunState } from '@/stores/taskStore';
import { IconButton } from '@/components/common/IconButton';
import { useSettingsStore } from '@/stores/settingsStore';

export type MessagesRef = {
  exportToImage: () => void;
  scrollToBottom: () => void;
  scrollToMessage: (messageId: string) => void;
};

type Props = {
  baseDir: string;
  taskId: string;
  inProgress: boolean;
  messages: Message[];
  workflowRuns?: WorkflowRunState[];
  allFiles?: string[];
  renderMarkdown: boolean;
  onContainerRef?: (container: HTMLDivElement | null) => void;
  removeMessage?: (message: Message) => void;
  removeGroup?: (group: GroupMessage) => void;
  redoUserPrompt?: (messageId: string) => void;
  editUserMessage?: (messageId: string, content: string, images?: string[]) => void;
  onInterrupt?: () => void;
  onForkFromMessage?: (message: Message) => void;
  onRemoveUpToMessage?: (message: Message) => void;
  onQuoteSelection?: (text: string) => void;
};

const MessagesComponent = forwardRef<MessagesRef, Props>(
  (
    {
      baseDir,
      taskId,
      inProgress,
      messages,
      workflowRuns,
      allFiles = [],
      renderMarkdown,
      onContainerRef,
      removeMessage,
      removeGroup,
      redoUserPrompt,
      editUserMessage,
      onInterrupt,
      onForkFromMessage,
      onRemoveUpToMessage,
      onQuoteSelection,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    const showMessageMap = useSettingsStore((state) => state.settings?.showMessageMap ?? true);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const messagesContainerRef = useRef<HTMLDivElement>(null);
    const isAltScrolling = useAltScrollAcceleration(messagesContainerRef);
    const [visibleIndex, setVisibleIndex] = useState(0);

    const activityMessageId = useMemo(() => {
      if (!inProgress) {
        return undefined;
      }

      let latestActivityMessageId: string | undefined;

      const visitMessage = (message: Message) => {
        if (isGroupMessage(message)) {
          message.children.forEach(visitMessage);
          return;
        }

        if (isAssistantGroupMessage(message)) {
          if (message.responseMessage) {
            visitMessage(message.responseMessage);
          }
          message.toolMessages.forEach(visitMessage);
          return;
        }

        if (isLoadingMessage(message) || (isResponseMessage(message) && !message.finished)) {
          latestActivityMessageId = message.id;
        }
      };

      messages.forEach(visitMessage);

      return latestActivityMessageId;
    }, [inProgress, messages]);

    const timelineMessages = useMemo(() => composeMessagesWithWorkflowRuns(messages, workflowRuns ?? EMPTY_WORKFLOW_RUNS), [messages, workflowRuns]);
    const processedMessages = useProcessedMessages(timelineMessages);

    const { scrollingPaused, setScrollingPaused, scrollToBottom, eventHandlers } = useScrollingPaused({
      onAutoScroll: () => messagesEndRef.current?.scrollIntoView(),
    });

    useEffect(() => {
      if (!scrollingPaused) {
        const frame = requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({
            block: 'end',
            inline: 'end',
            behavior: 'instant',
          });
        });
        return () => cancelAnimationFrame(frame);
      }
      return undefined;
    }, [processedMessages, scrollingPaused]);

    // Get all user message IDs
    const userMessageIds = useMemo(() => {
      return processedMessages.filter(isUserMessage).map((message) => message.id);
    }, [processedMessages]);

    const { hasPreviousUserMessage, hasNextUserMessage, renderGoToPrevious, renderGoToNext } = useUserMessageNavigation({
      containerRef: messagesContainerRef,
      userMessageIds,
      scrollToMessageByElement: (element: HTMLElement) => {
        setScrollingPaused(true);
        element.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      buttonClassName: 'hidden group-hover:block',
    });

    const scrollToMessageIndex = useCallback(
      (index: number, animated = true) => {
        const element = messagesContainerRef.current?.children.item(index);
        if (element) {
          setScrollingPaused(true);
          element.scrollIntoView({
            behavior: animated ? 'smooth' : 'instant',
            block: 'start',
          });
        }
      },
      [setScrollingPaused],
    );

    const getVisibleIndex = useCallback(() => {
      const container = messagesContainerRef.current;
      if (!container || processedMessages.length === 0) {
        return 0;
      }
      // Anchor to the last item whose top has entered the viewport. Children are in vertical order.
      const bottom = container.getBoundingClientRect().bottom;
      let start = 0;
      let end = Math.min(processedMessages.length, container.children.length);
      while (start < end) {
        const middle = Math.floor((start + end) / 2);
        if (container.children[middle].getBoundingClientRect().top < bottom) {
          start = middle + 1;
        } else {
          end = middle;
        }
      }
      return Math.max(0, start - 1);
    }, [processedMessages.length]);

    useEffect(() => {
      const container = messagesContainerRef.current;
      if (!showMessageMap || !container) {
        return undefined;
      }
      let frame: number | null = null;
      const handleScroll = () => {
        if (frame !== null) {
          cancelAnimationFrame(frame);
        }
        frame = requestAnimationFrame(() => {
          setVisibleIndex(getVisibleIndex());
          frame = null;
        });
      };
      container.addEventListener('scroll', handleScroll);
      handleScroll();
      return () => {
        container.removeEventListener('scroll', handleScroll);
        if (frame !== null) {
          cancelAnimationFrame(frame);
        }
      };
    }, [getVisibleIndex, showMessageMap]);

    useEffect(() => {
      onContainerRef?.(messagesContainerRef.current);
    }, [onContainerRef]);

    const exportToImage = useCallback(async () => {
      const messagesContainer = messagesContainerRef.current;
      if (messagesContainer === null) {
        return;
      }

      try {
        const dataUrl = await toPng(messagesContainer, {
          cacheBust: true,
          height: messagesContainer.scrollHeight,
        });
        const link = document.createElement('a');
        link.download = `session-${new Date().toISOString().replace(/:/g, '-').substring(0, 19)}.png`;
        link.href = dataUrl;
        link.click();
        link.remove();
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('Failed to export chat as PNG', err);
      }
    }, []);

    const scrollToMessage = (messageId: string) => {
      const resolvedId = resolveTopLevelMessageId(processedMessages, messageId);
      if (!resolvedId) {
        return;
      }
      setScrollingPaused(true);
      const element = messagesContainerRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(resolvedId)}"]`);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        flashMessageElement(element);
      }
    };

    useImperativeHandle(ref, () => ({
      exportToImage,
      container: messagesContainerRef.current,
      scrollToBottom,
      scrollToMessage,
    }));

    return (
      <MessagesTaskProvider taskId={taskId}>
        <div className="relative flex flex-col h-full">
          <div
            ref={messagesContainerRef}
            className={`flex flex-col flex-grow overflow-y-auto max-h-full p-4 pb-2 scrollbar-thin scrollbar-track-bg-primary-light space-y-2 ${
              isAltScrolling
                ? 'scrollbar-thumb-agent-repo-map hover:scrollbar-thumb-agent-repo-map'
                : 'scrollbar-thumb-bg-tertiary hover:scrollbar-thumb-bg-fourth'
            }`}
            {...eventHandlers}
          >
            {processedMessages.map((message) => (
              <div key={message.id} data-message-id={message.id}>
                <MessageBlockWrapper
                  baseDir={baseDir}
                  taskId={taskId}
                  message={message}
                  allFiles={allFiles}
                  renderMarkdown={renderMarkdown}
                  inProgress={inProgress}
                  removeMessage={removeMessage}
                  removeGroup={removeGroup}
                  redoUserPrompt={redoUserPrompt}
                  editUserMessage={editUserMessage}
                  onInterrupt={onInterrupt}
                  onForkFromMessage={onForkFromMessage}
                  onRemoveUpToMessage={onRemoveUpToMessage}
                  onQuoteSelection={onQuoteSelection}
                  activityMessageId={activityMessageId}
                />
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>
          {showMessageMap && (
            <MessageMap
              key={taskId}
              taskId={taskId}
              messages={processedMessages}
              visibleIndex={visibleIndex}
              onNavigate={scrollToMessageIndex}
              onScrollToBottom={scrollToBottom}
            />
          )}
          <div className="relative">
            <div className="absolute left-1/2 -translate-x-1/2 bottom-0 w-[140px] z-10 flex justify-center gap-1 pt-6 pb-1 group">
              {(hasPreviousUserMessage || hasNextUserMessage) && renderGoToPrevious()}
              {scrollingPaused && (
                <IconButton
                  icon={<MdKeyboardDoubleArrowDown className="h-6 w-6" />}
                  onClick={scrollToBottom}
                  tooltip={t('messages.scrollToBottom')}
                  className="bg-bg-primary-light border border-border-default shadow-lg hover:bg-bg-secondary transition-colors duration-200"
                  aria-label={t('messages.scrollToBottom')}
                />
              )}
              {(hasPreviousUserMessage || hasNextUserMessage) && renderGoToNext()}
            </div>
          </div>
        </div>
      </MessagesTaskProvider>
    );
  },
);

MessagesComponent.displayName = 'Messages';

export const Messages = memo(MessagesComponent);
