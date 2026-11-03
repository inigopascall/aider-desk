import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { reanchorQuickChat } from './anchors';
import { useQuickChat } from './context';
import { QuickChatTooltip } from './QuickChatTooltip';
import { hoverQuickChatRange, registerQuickChatRanges, removeQuickChatRanges } from './highlightRegistry';

import type { QuickChat } from '@common/types';

import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';

type Entry = { range: Range; chat: QuickChat };
type Tooltip = { content: string; rect: DOMRect };

export const useQuickChatHighlights = (contentRef: RefObject<HTMLDivElement | null>, messageId: string, enabled: boolean): ReactNode => {
  const context = useQuickChat();
  const chats = useQuickChatStore((state) => (context ? state.chatsByTask[getQuickChatTaskKey(context.baseDir, context.taskId)] : undefined));
  const answered = useMemo(
    () =>
      enabled && context
        ? (chats ?? []).filter((chat) => chat.messageId === messageId && chat.anchor && chat.turns?.some((turn) => turn.role === 'assistant'))
        : [],
    [chats, context, enabled, messageId],
  );
  const owner = useRef(Symbol('quick-chat'));
  const ownerId = owner.current;
  const entries = useRef<Entry[]>([]);
  const hovered = useRef<QuickChat | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const originalCursor = useRef('');
  const hideTimer = useRef<number | null>(null);
  const showTimer = useRef<number | null>(null);
  const frame = useRef<number | null>(null);
  const [tooltip, setTooltip] = useState<Tooltip | null>(null);

  useLayoutEffect(() => {
    const content = contentRef.current;
    const update = () => {
      frame.current = null;
      entries.current =
        content && enabled && context
          ? answered.flatMap((chat) => {
              const range = reanchorQuickChat(content, chat.anchor!);
              return range ? [{ range, chat }] : [];
            })
          : [];
      registerQuickChatRanges(
        ownerId,
        entries.current.map((entry) => entry.range),
      );
    };
    update();
    if (!content || !enabled || !context) {
      return;
    }
    const observer = new MutationObserver(() => {
      if (frame.current === null) {
        frame.current = requestAnimationFrame(update);
      }
    });
    observer.observe(content, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
      }
      frame.current = null;
    };
  });

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || !enabled || !context) {
      return;
    }
    originalCursor.current = content.style.cursor;
    const clearTimers = () => {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
      }
      if (showTimer.current !== null) {
        window.clearTimeout(showTimer.current);
      }
      hideTimer.current = null;
      showTimer.current = null;
    };
    const clearHover = () => {
      setTooltip(null);
      hoverQuickChatRange(ownerId, null);
      hovered.current = null;
      content.style.cursor = originalCursor.current;
    };
    const hide = () => {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
      }
      hideTimer.current = window.setTimeout(() => {
        clearHover();
        clearTimers();
      }, 150);
    };
    const move = (event: MouseEvent) => {
      const entry = entries.current.find(
        ({ range }) =>
          typeof range.getClientRects === 'function' &&
          [...range.getClientRects()].some(
            (rect) => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
          ),
      );
      if (!entry) {
        return hide();
      }
      if (hovered.current === entry.chat) {
        if (hideTimer.current !== null) {
          window.clearTimeout(hideTimer.current);
          hideTimer.current = null;
        }
        return;
      }
      clearTimers();
      hovered.current = entry.chat;
      hoverQuickChatRange(ownerId, entry.range);
      content.style.cursor = 'pointer';
      showTimer.current = window.setTimeout(() => {
        const rect = [...entry.range.getClientRects()].find((item) => item.width || item.height);
        if (rect) {
          setTooltip({ content: entry.chat.turns.find((turn) => turn.role === 'assistant')?.content ?? '', rect });
        }
      }, 350);
    };
    const click = (event: MouseEvent) => {
      const entry = entries.current.find(
        ({ range }) =>
          typeof range.getClientRects === 'function' &&
          [...range.getClientRects()].some(
            (rect) => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
          ),
      );
      if (entry && !event.ctrlKey && !event.shiftKey && window.getSelection()?.isCollapsed) {
        useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, entry.chat);
        clearTimers();
        clearHover();
      }
    };
    content.addEventListener('mousemove', move);
    content.addEventListener('mouseleave', hide);
    content.addEventListener('click', click);
    const scroll = (event: Event) => {
      if (!tooltipRef.current?.contains(event.target as Node)) {
        hide();
      }
    };
    window.addEventListener('scroll', scroll, true);
    return () => {
      content.removeEventListener('mousemove', move);
      content.removeEventListener('mouseleave', hide);
      content.removeEventListener('click', click);
      window.removeEventListener('scroll', scroll, true);
      clearTimers();
      hoverQuickChatRange(ownerId, null);
      hovered.current = null;
      content.style.cursor = originalCursor.current;
    };
  }, [answered, context, enabled, contentRef]);

  useLayoutEffect(
    () => () => {
      removeQuickChatRanges(ownerId);
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
      }
      if (showTimer.current !== null) {
        window.clearTimeout(showTimer.current);
      }
    },
    [],
  );
  return tooltip ? (
    <QuickChatTooltip
      content={tooltip.content}
      rect={tooltip.rect}
      tooltipRef={tooltipRef}
      onMouseEnter={() => {
        if (hideTimer.current !== null) {
          window.clearTimeout(hideTimer.current);
        }
      }}
      onMouseLeave={() => {
        if (hideTimer.current !== null) {
          window.clearTimeout(hideTimer.current);
        }
        hideTimer.current = window.setTimeout(() => {
          setTooltip(null);
          hoverQuickChatRange(ownerId, null);
          hovered.current = null;
          const content = contentRef.current;
          if (content) {
            content.style.setProperty('cursor', originalCursor.current);
          }
        }, 150);
      }}
    />
  ) : null;
};
