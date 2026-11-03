type HighlightAPI = {
  set: (name: string, highlight: Highlight) => void;
  delete: (name: string) => void;
};

type CSSHighlights = typeof CSS & { highlights: HighlightAPI };

const rangesByOwner = new Map<symbol, Range[]>();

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
  if (ranges.length) {
    highlights.set('quick-chat', new Highlight(...ranges));
  } else {
    highlights.delete('quick-chat');
  }
};

export const registerQuickChatRanges = (owner: symbol, ranges: Range[]): void => {
  rangesByOwner.set(owner, ranges);
  refresh();
};

export const removeQuickChatRanges = (owner: symbol): void => {
  rangesByOwner.delete(owner);
  refresh();
};

export const refreshQuickChatHighlights = (): void => {
  refresh();
};
