import { QUICK_CHAT_ANCHOR_CONTEXT_LENGTH, type QuickChatAnchor } from '@common/types';

const normalized = (text: string): string => text.replace(/\s/g, '');

type Character = { node: Text; offset: number };

const textMap = (container: HTMLElement): { text: string; characters: Character[] } => {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const characters: Character[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node.textContent ?? '';
    for (let offset = 0; offset < text.length; offset += 1) {
      if (!/\s/.test(text[offset])) {
        characters.push({ node: node as Text, offset });
      }
    }
  }
  return { text: characters.map((character) => character.node.textContent?.[character.offset] ?? '').join(''), characters };
};

const isDescendant = (container: HTMLElement, node: Node): boolean => node === container || container.contains(node);

export const captureQuickChatAnchor = (container: HTMLElement, range: Range): QuickChatAnchor | null => {
  if (!isDescendant(container, range.startContainer) || !isDescendant(container, range.endContainer)) {
    return null;
  }
  const map = textMap(container);
  const before = document.createRange();
  before.selectNodeContents(container);
  before.setEnd(range.startContainer, range.startOffset);
  const offset = normalized(before.toString()).length;
  const target = range.toString().trim();
  if (!target) {
    return null;
  }
  const length = normalized(target).length;
  return {
    text: target,
    offset,
    prefix: map.text.slice(Math.max(0, offset - QUICK_CHAT_ANCHOR_CONTEXT_LENGTH), offset),
    suffix: map.text.slice(offset + length, offset + length + QUICK_CHAT_ANCHOR_CONTEXT_LENGTH),
  };
};
