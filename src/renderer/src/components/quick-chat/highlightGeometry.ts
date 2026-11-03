const positiveRects = (range: Range): DOMRect[] => [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);

const lineHeightFor = (element: HTMLElement | null): number => {
  if (!element) {
    return 0;
  }
  const style = getComputedStyle(element);
  const lineHeight = Number.parseFloat(style.lineHeight);
  if (Number.isFinite(lineHeight)) {
    return lineHeight;
  }
  const fontSize = Number.parseFloat(style.fontSize);
  return Number.isFinite(fontSize) ? fontSize * 1.2 : 0;
};

export const computeQuickChatRects = (range: Range): DOMRect[] => {
  if (typeof range.getClientRects !== 'function') {
    return [];
  }
  return positiveRects(range).map((rect) => {
    let lineHeight = 0;
    const common = range.commonAncestorContainer;
    const fallback = common.nodeType === Node.ELEMENT_NODE ? (common as HTMLElement) : common.parentElement;
    const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (!range.intersectsNode(node)) {
        continue;
      }
      const clipped = document.createRange();
      try {
        clipped.selectNodeContents(node);
        if (node === range.startContainer) {
          clipped.setStart(node, range.startOffset);
        }
        if (node === range.endContainer) {
          clipped.setEnd(node, range.endOffset);
        }
        const nodeRects = positiveRects(clipped);
        if (nodeRects.some((item) => item.right > rect.left && item.left < rect.right && item.bottom > rect.top && item.top < rect.bottom)) {
          lineHeight = Math.max(lineHeight, lineHeightFor(node.parentElement));
        }
      } finally {
        clipped.detach();
      }
    }
    if (!lineHeight) {
      lineHeight = lineHeightFor(fallback);
    }
    const height = Math.max(rect.height, lineHeight);
    return new DOMRect(rect.left, rect.top - (height - rect.height) / 2, rect.width, height);
  });
};
