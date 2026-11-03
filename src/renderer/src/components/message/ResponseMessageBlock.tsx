import { clsx } from 'clsx';
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { LuWorkflow } from 'react-icons/lu';
import { RiRobot2Line } from 'react-icons/ri';
import { ResponseMessage, getWorkflowColor, type QuickChat } from '@common/types';

import { useQuickChat } from '../quick-chat/context';
import { captureQuickChatAnchor } from '../quick-chat/anchors';
import { QuickChatMarkContext, type MarkContextValue } from '../quick-chat/mark-context';
import { QuickChatUnderlines } from '../quick-chat/QuickChatUnderlines';

import { MessageBar } from './MessageBar';

import { useParsedContent } from '@/hooks/useParsedContent';
import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';

const flashQuoteSelection = (range: Range, explain = false) => {
  if (!range.getClientRects) {
    return;
  }

  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
  if (rects.length === 0) {
    return;
  }

  const overlay = document.createElement('div');
  overlay.className = `quote-selection-fade${explain ? ' explain-selection-fade' : ''}`;
  overlay.setAttribute('aria-hidden', 'true');

  rects.forEach((rect) => {
    const child = document.createElement('div');
    child.className = 'quote-selection-fade-rect';
    child.style.left = `${rect.left}px`;
    child.style.top = `${rect.top}px`;
    child.style.width = `${rect.width}px`;
    child.style.height = `${rect.height}px`;
    overlay.appendChild(child);
  });

  document.body.appendChild(overlay);
  window.setTimeout(() => overlay.remove(), 180);
};

type Props = {
  baseDir: string;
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
  const suppressAltRelease = useRef(false);
  const quickChat = useQuickChat();
  const chats = useQuickChatStore((state) => state.chatsByTask[getQuickChatTaskKey(quickChat?.baseDir ?? '', quickChat?.taskId ?? '')]);
  const [selectionMode, setSelectionMode] = useState<'quote' | 'explain' | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const baseClasses = 'rounded-md max-w-full text-xs bg-bg-secondary text-text-primary';

  const workflowMeta = message.promptContext?.workflow;
  const answered = useMemo<QuickChat[]>(
    () =>
      quickChat && message.finished === true && renderMarkdown
        ? (chats ?? []).filter((chat) => chat.messageId === message.id && chat.anchor && chat.turns.some((turn) => turn.role === 'assistant'))
        : [],
    [quickChat, message.finished, renderMarkdown, chats, message.id],
  );
  const markContext = useMemo<MarkContextValue>(
    () => ({
      hovered,
      setHovered,
      open: (id, event) => {
        if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || !window.getSelection()?.isCollapsed) {
          return;
        }
        const chat = answered.find((item) => item.id === id);
        if (quickChat && chat) {
          event.preventDefault();
          event.stopPropagation();
          useQuickChatStore.getState().actions.openChat(quickChat.baseDir, quickChat.taskId, chat);
        }
      },
    }),
    [hovered, answered, quickChat],
  );

  const parsedContent = useParsedContent(baseDir, message.content, allFiles, renderMarkdown, showThinking, message.reasoning, answered);

  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    if (event.ctrlKey && onQuoteSelection) {
      setSelectionMode('quote');
    } else if (event.altKey && !event.ctrlKey && quickChat && message.finished === true) {
      setSelectionMode('explain');
      suppressAltRelease.current = true;
    }
  };

  useEffect(() => {
    const handleAltKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt' && suppressAltRelease.current) {
        event.preventDefault();
        suppressAltRelease.current = false;
      }
    };
    window.addEventListener('keyup', handleAltKeyUp, true);
    return () => window.removeEventListener('keyup', handleAltKeyUp, true);
  }, []);

  useEffect(() => {
    if (!selectionMode) {
      return undefined;
    }

    const cancel = () => setSelectionMode(null);
    const handleMouseUp = (event: globalThis.MouseEvent) => {
      const mode = selectionMode;
      setSelectionMode(null);
      if ((mode === 'quote' && !event.ctrlKey) || (mode === 'explain' && (!event.altKey || event.ctrlKey)) || !mode) {
        return;
      }

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed !== false || selection.rangeCount === 0) {
        return;
      }

      const range = selection.getRangeAt(0);
      const content = contentRef.current;
      if (!content || !content.contains(selection.anchorNode) || !content.contains(selection.focusNode)) {
        return;
      }

      const selectedText = selection.toString().trim();
      if (!selectedText) {
        return;
      }

      if (mode === 'quote') {
        flashQuoteSelection(range);
        onQuoteSelection?.(selectedText);
      } else if (quickChat && message.finished === true) {
        const anchor = captureQuickChatAnchor(content, range);
        if (!anchor) {
          return;
        }
        flashQuoteSelection(range, true);
        selection.removeAllRanges();
        useQuickChatStore.getState().actions.startExplanation(quickChat.api, quickChat.baseDir, quickChat.taskId, message.id, anchor);
      }
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Control' || (event.key === 'Alt' && selectionMode === 'explain')) {
        cancel();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        cancel();
      }
    };

    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', cancel);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectionMode, onQuoteSelection, quickChat, message.id, message.finished]);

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
            {answered.length > 0 && <QuickChatUnderlines contentRef={contentRef} enabled={answered.length > 0} revision={parsedContent} hovered={hovered} />}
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
