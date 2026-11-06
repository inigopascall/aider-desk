import { useEffect, useState, type RefObject } from 'react';

import { computeUnderlines, type Fragment, type Rect, type Stroke } from './underline-geometry';

type Props = {
  contentRef: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  revision: unknown;
  hovered: string | null;
  pending?: ReadonlySet<string>;
};

const rect = (value: DOMRect): Rect => ({
  left: value.left,
  right: value.right,
  top: value.top,
  bottom: value.bottom,
});

const hasPaintedBackground = (style: CSSStyleDeclaration) => {
  const transparent = /rgba\([^)]*,\s*0\s*\)$/;
  return (
    (style.backgroundImage !== 'none' && style.backgroundImage !== '') ||
    (style.backgroundColor !== '' && style.backgroundColor !== 'transparent' && !transparent.test(style.backgroundColor))
  );
};

export const QuickChatUnderlines = ({ contentRef, enabled, revision, hovered, pending }: Props) => {
  const [strokes, setStrokes] = useState<Stroke[]>([]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    const content = contentRef.current;
    if (!content) {
      return undefined;
    }

    let pending: number | null = null;
    let cancelled = false;

    const schedule = () => {
      if (cancelled || pending !== null) {
        return;
      }
      pending = requestAnimationFrame(() => {
        pending = null;
        if (cancelled) {
          return;
        }

        const originBox = content.parentElement?.getBoundingClientRect() ?? content.getBoundingClientRect();
        const fragments: Fragment[] = [];

        content.querySelectorAll<HTMLElement>('mark.quick-chat-mark[data-chat-id]').forEach((mark) => {
          const chatId = mark.dataset.chatId;
          if (!chatId) {
            return;
          }

          let block: HTMLElement = content;
          let node: HTMLElement | null = mark.parentElement;
          while (node && node !== content) {
            const display = getComputedStyle(node).display;
            if (!display.startsWith('inline') && display !== 'contents') {
              block = node;
              break;
            }
            node = node.parentElement;
          }

          const clips: Rect[] = [];
          node = mark.parentElement;
          while (node && node !== content) {
            const style = getComputedStyle(node);
            const clipsX = ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowX);
            const clipsY = ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowY);
            if (clipsX || clipsY) {
              const box = node.getBoundingClientRect();
              clips.push({
                left: clipsX ? box.left + node.clientLeft : -Infinity,
                right: clipsX ? box.left + node.clientLeft + node.clientWidth : Infinity,
                top: clipsY ? box.top + node.clientTop : -Infinity,
                bottom: clipsY ? box.top + node.clientTop + node.clientHeight : Infinity,
              });
            }
            node = node.parentElement;
          }

          const backgrounds: Rect[] = [];
          node = mark.parentElement;
          while (node && node !== block && node !== content) {
            const style = getComputedStyle(node);
            if (style.display.startsWith('inline') && hasPaintedBackground(style)) {
              backgrounds.push(...Array.from(node.getClientRects()).map(rect));
            }
            node = node.parentElement;
          }

          Array.from(mark.getClientRects()).forEach((value) => {
            const fragmentRect = rect(value);
            if (value.width > 0 && value.height > 0) {
              fragments.push({ chatId, block, rect: fragmentRect, backgrounds, clips });
            }
          });
        });

        if (cancelled) {
          return;
        }
        setStrokes(computeUnderlines(fragments, { left: originBox.left, top: originBox.top }));
      });
    };

    const observer = new MutationObserver(schedule);
    observer.observe(content, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(content);
    if (content.parentElement) {
      resize?.observe(content.parentElement);
    }
    content.addEventListener('scroll', schedule, { capture: true, passive: true });
    schedule();
    document.fonts?.ready.then(schedule);

    return () => {
      cancelled = true;
      observer.disconnect();
      resize?.disconnect();
      content.removeEventListener('scroll', schedule, { capture: true });
      if (pending !== null) {
        cancelAnimationFrame(pending);
      }
    };
  }, [contentRef, enabled, revision]);

  if (!enabled) {
    return null;
  }

  return (
    <div data-quick-chat-underlines aria-hidden="true" className="absolute inset-0 pointer-events-none z-10">
      {strokes.map((stroke, index) => (
        <div
          key={`${stroke.chatId}-${index}`}
          className="quick-chat-underline"
          data-chat-id={stroke.chatId}
          {...(hovered === stroke.chatId ? { 'data-hovered': 'true' } : {})}
          {...(pending?.has(stroke.chatId) ? { 'data-pending': 'true' } : {})}
          style={{ position: 'absolute', left: stroke.left, top: stroke.top, width: stroke.width, height: 2 }}
        />
      ))}
    </div>
  );
};
