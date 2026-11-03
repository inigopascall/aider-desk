import { createPortal } from 'react-dom';

import { QuickChatMarkdown } from './QuickChatMarkdown';

import type { RefObject } from 'react';

type Props = { content: string; rect: DOMRect; onMouseEnter: () => void; onMouseLeave: () => void; tooltipRef: RefObject<HTMLDivElement | null> };

export const QuickChatTooltip = ({ content, rect, onMouseEnter, onMouseLeave, tooltipRef }: Props) => {
  const width = Math.min(380, window.innerWidth - 16);
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - Math.min(320, window.innerHeight * 0.5) - 8));
  return createPortal(
    <div
      ref={tooltipRef}
      role="tooltip"
      className="fixed z-[110] max-h-[min(320px,50vh)] overflow-auto border border-text-primary bg-bg-secondary-light p-3 text-text-primary shadow"
      style={{ left, top, width }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <QuickChatMarkdown content={content} />
    </div>,
    document.body,
  );
};
