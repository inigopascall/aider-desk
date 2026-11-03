import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

import { reanchorQuickChat } from './anchors';
import { useQuickChat } from './context';
import { computeQuickChatRects } from './highlightGeometry';
import { registerQuickChatRanges, removeQuickChatRanges } from './highlightRegistry';

import type { QuickChat } from '@common/types';

import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';

type Entry = { range: Range; chat: QuickChat; rects: DOMRect[] };

export const useQuickChatHighlights = (
  contentRef: RefObject<HTMLDivElement | null>,
  messageId: string,
  enabled: boolean,
  layerRef: RefObject<HTMLDivElement | null>,
): void => {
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
  const entries = useRef<Entry[]>([]);
  const frame = useRef<number | null>(null);
  const needsReanchor = useRef(false);

  useLayoutEffect(() => {
    const ownerId = owner.current;
    const content = contentRef.current;
    const layer = layerRef.current;
    const originalCursor = content?.style.cursor ?? '';
    const drawRects = () => {
      if (!layer) {
        return;
      }
      layer.replaceChildren();
      if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined' || typeof Range.prototype.getClientRects !== 'function') {
        return;
      }
      const layerRect = layer.getBoundingClientRect();
      for (const rect of entries.current.flatMap((entry) => {
        entry.rects = computeQuickChatRects(entry.range);
        return entry.rects;
      })) {
        const child = document.createElement('div');
        child.className = 'quick-chat-highlight-rect';
        child.setAttribute('aria-hidden', 'true');
        Object.assign(child.style, {
          position: 'absolute',
          left: `${rect.left - layerRect.left}px`,
          top: `${rect.top - layerRect.top}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        });
        layer.appendChild(child);
      }
    };
    const update = () => {
      if (!content || !layer || !enabled || !context) {
        entries.current = [];
        registerQuickChatRanges(ownerId, []);
        layer?.replaceChildren();
        return;
      }
      entries.current = answered.flatMap((chat) => {
        const range = reanchorQuickChat(content, chat.anchor!);
        return range ? [{ range, chat, rects: computeQuickChatRects(range) }] : [];
      });
      registerQuickChatRanges(
        ownerId,
        entries.current.map(({ range }) => range),
      );
      drawRects();
    };
    const schedule = (reanchor: boolean) => {
      if (reanchor) {
        needsReanchor.current = true;
      }
      if (frame.current === null) {
        frame.current = requestAnimationFrame(() => {
          frame.current = null;
          if (needsReanchor.current) {
            needsReanchor.current = false;
            update();
          } else {
            drawRects();
          }
        });
      }
    };
    needsReanchor.current = false;
    update();
    if (!content || !enabled || !context) {
      return () => {
        needsReanchor.current = false;
        removeQuickChatRanges(ownerId);
        layer?.replaceChildren();
      };
    }
    const observer = new MutationObserver(() => schedule(true));
    observer.observe(content, { subtree: true, childList: true, characterData: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => schedule(false));
    resize?.observe(content);
    const redraw = () => schedule(false);
    window.addEventListener('resize', redraw);
    window.addEventListener('scroll', redraw, true);
    const move = (event: MouseEvent) => {
      const hit = entries.current.some(({ rects }) =>
        rects.some((rect) => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom),
      );
      content.style.cursor = hit ? 'pointer' : originalCursor;
    };
    const leave = () => {
      content.style.cursor = originalCursor;
    };
    const click = (event: MouseEvent) => {
      const hit = entries.current.find(({ rects }) =>
        rects.some((rect) => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom),
      );
      if (hit && !event.ctrlKey && !event.shiftKey && !event.altKey && window.getSelection()?.isCollapsed) {
        useQuickChatStore.getState().actions.openChat(context.baseDir, context.taskId, hit.chat);
      }
    };
    content.addEventListener('mousemove', move);
    content.addEventListener('mouseleave', leave);
    content.addEventListener('click', click);
    return () => {
      observer.disconnect();
      resize?.disconnect();
      window.removeEventListener('resize', redraw);
      window.removeEventListener('scroll', redraw, true);
      content.removeEventListener('mousemove', move);
      content.removeEventListener('mouseleave', leave);
      content.removeEventListener('click', click);
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
      }
      frame.current = null;
      needsReanchor.current = false;
      content.style.cursor = originalCursor;
      entries.current = [];
      removeQuickChatRanges(ownerId);
      layer?.replaceChildren();
    };
  }, [answered, context, enabled, contentRef, layerRef]);
};
