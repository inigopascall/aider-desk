import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';

export const flashQuoteSelection = (range: Range, explain = false) => {
  if (!range.getClientRects) {
    return;
  }
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
  if (!rects.length) {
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
  contentRef: React.RefObject<HTMLElement | null>;
  onQuote?: (text: string) => void;
  onExplain?: (range: Range, content: HTMLElement, selection: Selection) => void;
};

export const useMessageSelection = ({ contentRef, onQuote, onExplain }: Props) => {
  const [selectionMode, setSelectionMode] = useState<'quote' | 'explain' | null>(null);
  const suppressAltRelease = useRef(false);
  const onMouseDown = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0) {
      return;
    }
    if (event.ctrlKey && onQuote) {
      setSelectionMode('quote');
    } else if (event.altKey && !event.ctrlKey && onExplain) {
      setSelectionMode('explain');
      suppressAltRelease.current = true;
    }
  };
  useEffect(() => {
    const altUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt' && suppressAltRelease.current) {
        event.preventDefault();
        suppressAltRelease.current = false;
      }
    };

    window.addEventListener('keyup', altUp, true);
    return () => window.removeEventListener('keyup', altUp, true);
  }, []);

  useEffect(() => {
    if (!selectionMode) {
      return;
    }

    const cancel = () => setSelectionMode(null);
    const keyUp = (event: KeyboardEvent) => {
      if (event.key === 'Control' || (event.key === 'Alt' && selectionMode === 'explain')) {
        cancel();
      }
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        cancel();
      }
    };
    const mouseUp = (event: globalThis.MouseEvent) => {
      const mode = selectionMode;
      setSelectionMode(null);
      if ((mode === 'quote' && !event.ctrlKey) || (mode === 'explain' && (!event.altKey || event.ctrlKey))) {
        return;
      }
      const selection = window.getSelection();
      const content = contentRef.current;
      const selectedText = selection?.toString().trim();
      if (
        !selection ||
        selection.isCollapsed !== false ||
        !selection.rangeCount ||
        !content ||
        !content.contains(selection.anchorNode) ||
        !content.contains(selection.focusNode) ||
        !selectedText
      ) {
        return;
      }
      const range = selection.getRangeAt(0);
      if (mode === 'quote') {
        flashQuoteSelection(range);
        onQuote?.(selectedText);
      } else if (onExplain) {
        onExplain(range, content, selection);
      }
    };

    window.addEventListener('mouseup', mouseUp);
    window.addEventListener('blur', cancel);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('keydown', keyDown, true);
    return () => {
      window.removeEventListener('mouseup', mouseUp);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('keydown', keyDown, true);
    };
  }, [selectionMode, contentRef, onQuote, onExplain]);
  return { selectionMode, onMouseDown };
};
