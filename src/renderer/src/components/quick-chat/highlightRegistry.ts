type HighlightAPI = {
  set: (name: string, highlight: Highlight) => void;
  delete: (name: string) => void;
};

type CSSHighlights = typeof CSS & { highlights: HighlightAPI };

const rangesByOwner = new Map<symbol, Range[]>();
const hoveredByOwner = new Map<symbol, Range | null>();

const getHighlights = (): CSSHighlights['highlights'] | null => {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') {
    return null;
  }
  return CSS.highlights as CSSHighlights['highlights'];
};

const refresh = (): void => {
  const highlights = getHighlights();
  if (!highlights) {
    return;
  }
  const ranges = [...rangesByOwner.values()].flat();
  const hovered = [...hoveredByOwner.values()].find((range): range is Range => range !== null);
  if (ranges.length) {
    highlights.set('quick-chat', new Highlight(...ranges));
  } else {
    highlights.delete('quick-chat');
  }
  if (hovered) {
    highlights.set('quick-chat-hover', new Highlight(hovered));
  } else {
    highlights.delete('quick-chat-hover');
  }
};

export const registerQuickChatRanges = (owner: symbol, ranges: Range[]): void => {
  rangesByOwner.set(owner, ranges);
  refresh();
};

export const removeQuickChatRanges = (owner: symbol): void => {
  rangesByOwner.delete(owner);
  hoveredByOwner.delete(owner);
  refresh();
};

export const hoverQuickChatRange = (owner: symbol, range: Range | null): void => {
  hoveredByOwner.set(owner, range);
  refresh();
};
