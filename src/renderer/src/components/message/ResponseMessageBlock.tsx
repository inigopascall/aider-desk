import { clsx } from 'clsx';
import { useMemo, useRef, useState } from 'react';
import { LuWorkflow } from 'react-icons/lu';
import { RiRobot2Line } from 'react-icons/ri';
import { ResponseMessage, getWorkflowColor } from '@common/types';

import { useQuickChat } from '../quick-chat/context';
import { captureQuickChatAnchor } from '../quick-chat/anchors';
import { QuickChatMarkContext, type MarkContextValue } from '../quick-chat/mark-context';
import { QuickChatUnderlines } from '../quick-chat/QuickChatUnderlines';
import { numberQuickChats } from '../quick-chat/chat-labels';

import { MessageBar } from './MessageBar';

import type { NumberedQuickChat } from '../quick-chat/marks';

import { useParsedContent } from '@/hooks/useParsedContent';
import { useMessageSelection, flashQuoteSelection } from '@/hooks/useMessageSelection';
import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';

type Props = {
  baseDir: string;
  taskId?: string;
  message: ResponseMessage;
  allFiles: string[];
  renderMarkdown: boolean;
  compact?: boolean;
  hideMessageBar?: boolean;
  showThinking?: boolean;
  showActivityIndicator?: boolean;
  onRemove?: () => void;
  onFork?: () => void;
  onRemoveUpTo?: () => void;
  onQuoteSelection?: (text: string) => void;
};

export const ResponseMessageBlock = ({
  baseDir,
  taskId,
  message,
  allFiles,
  renderMarkdown,
  compact = false,
  hideMessageBar = false,
  showThinking = true,
  showActivityIndicator = false,
  onRemove,
  onFork,
  onRemoveUpTo,
  onQuoteSelection,
}: Props) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const quickChat = useQuickChat();
  const chats = useQuickChatStore((state) => state.chatsByTask[getQuickChatTaskKey(quickChat?.baseDir ?? '', quickChat?.taskId ?? '')]);
  const sessions = useQuickChatStore((state) => state.sessions);
  const [hovered, setHovered] = useState<string | null>(null);
  const baseClasses = 'rounded-md max-w-full text-xs bg-bg-secondary text-text-primary';

  const workflowMeta = message.promptContext?.workflow;
  const marked = useMemo<{ chats: NumberedQuickChat[]; pending: ReadonlySet<string> }>(() => {
    // Chats are numbered per reply: 1, 2, 3 among the chats about this message.
    const numbers = numberQuickChats((chats ?? []).filter((chat) => chat.messageId === message.id));
    const answered =
      quickChat && message.finished === true && renderMarkdown
        ? (chats ?? [])
            .filter((chat) => chat.messageId === message.id && chat.anchor && chat.turns.some((turn) => turn.role === 'assistant'))
            .map((chat) => ({ ...chat, number: numbers.get(chat.id) }))
        : [];
    const pendingSessions =
      quickChat && message.finished === true && renderMarkdown
        ? Object.values(sessions).filter(
            (session) =>
              session.baseDir === quickChat.baseDir &&
              session.taskId === quickChat.taskId &&
              session.messageId === message.id &&
              session.anchor &&
              !session.chatId,
          )
        : [];
    return {
      chats: [
        ...answered,
        ...pendingSessions.map((session) => ({
          id: session.key,
          messageId: session.messageId,
          anchor: session.anchor,
          createdAt: '',
          updatedAt: '',
          turns: [],
        })),
      ],
      pending: new Set(pendingSessions.map((session) => session.key)),
    };
  }, [quickChat, message.finished, renderMarkdown, chats, message.id, sessions]);
  const answered = marked.chats;
  const pendingIds = marked.pending;
  const markContext = useMemo<MarkContextValue>(
    () => ({
      hovered,
      setHovered,
      pending: pendingIds,
      open: (id, event) => {
        if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || !window.getSelection()?.isCollapsed) {
          return;
        }
        const chat = answered.find((item) => item.id === id);
        if (quickChat && chat) {
          event.preventDefault();
          event.stopPropagation();
          if (pendingIds.has(id)) {
            useQuickChatStore.getState().actions.resumeSession(id);
          } else {
            useQuickChatStore.getState().actions.openChat(quickChat.baseDir, quickChat.taskId, chat);
          }
        }
      },
    }),
    [hovered, answered, quickChat, pendingIds],
  );

  const parsedContent = useParsedContent(baseDir, message.content, allFiles, renderMarkdown, showThinking, message.reasoning, taskId, answered);

  const { selectionMode, onMouseDown: handleMouseDown } = useMessageSelection({
    contentRef,
    onQuote: onQuoteSelection,
    onExplain:
      quickChat && message.finished === true
        ? (range, content, selection) => {
            const anchor = captureQuickChatAnchor(content, range);
            if (!anchor) {
              return;
            }
            flashQuoteSelection(range, true);
            selection.removeAllRanges();
            useQuickChatStore.getState().actions.startExplanation(quickChat.api, quickChat.baseDir, quickChat.taskId, message.id, anchor);
          }
        : undefined,
  });

  if (!parsedContent || (Array.isArray(parsedContent) && parsedContent.length === 0)) {
    return null;
  }

  return (
    <div
      data-message-block
      className={clsx(
        baseClasses,
        'relative flex flex-col group',
        !renderMarkdown && 'break-words whitespace-pre-wrap',
        !compact && 'p-3 border border-border-dark-light',
      )}
    >
      <div className="flex items-start gap-2">
        <div className="mt-[1px] relative">
          {workflowMeta ? (
            <LuWorkflow className="w-4 h-4" style={{ color: getWorkflowColor(workflowMeta.workflowId) }} />
          ) : (
            <RiRobot2Line className="text-text-muted w-4 h-4" />
          )}
        </div>
        <QuickChatMarkContext.Provider value={markContext}>
          <div className="relative min-w-0 w-full">
            <div
              ref={contentRef}
              onMouseDown={handleMouseDown}
              onClickCapture={(event) => {
                if (event.altKey && quickChat && message.finished === true && event.target instanceof Element && event.target.closest('a')) {
                  event.preventDefault();
                }
              }}
              data-response-content
              className={clsx(
                'flex-grow-1 w-full min-w-0 overflow-hidden',
                selectionMode === 'quote' && 'quote-selection-source',
                selectionMode === 'explain' && 'explain-selection-source',
              )}
            >
              {parsedContent}
            </div>
            {answered.length > 0 && (
              <QuickChatUnderlines contentRef={contentRef} enabled={answered.length > 0} revision={parsedContent} hovered={hovered} pending={pendingIds} />
            )}
          </div>
        </QuickChatMarkContext.Provider>
      </div>
      {!hideMessageBar && (
        <MessageBar
          message={message}
          content={message.content || message.reasoning}
          usageReport={message.usageReport}
          remove={onRemove}
          onFork={onFork}
          onRemoveUpTo={onRemoveUpTo}
          showActivityIndicator={showActivityIndicator}
        />
      )}
    </div>
  );
};
