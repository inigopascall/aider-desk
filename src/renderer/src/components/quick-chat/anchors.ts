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

export const reanchorQuickChat = (container: HTMLElement, anchor: QuickChatAnchor): Range | null => {
  const map = textMap(container);
  const target = normalized(anchor.text);
  if (!target) {
    return null;
  }
  const exact = anchor.offset >= 0 && map.text.slice(anchor.offset, anchor.offset + target.length) === target ? anchor.offset : -1;
  let best = -1;
  if (exact >= 0) {
    best = exact;
  } else {
    let score = -1;
    for (let index = 0; index <= map.text.length - target.length; index += 1) {
      if (map.text.slice(index, index + target.length) !== target) {
        continue;
      }
      const prefix = map.text.slice(Math.max(0, index - anchor.prefix.length), index);
      const suffix = map.text.slice(index + target.length, index + target.length + anchor.suffix.length);
      let current = 0;
      while (current < prefix.length && prefix[prefix.length - 1 - current] === anchor.prefix[anchor.prefix.length - 1 - current]) {
        current += 1;
      }
      let after = 0;
      while (after < suffix.length && suffix[after] === anchor.suffix[after]) {
        after += 1;
      }
      if (current + after > score) {
        score = current + after;
        best = index;
      }
    }
  }
  if (best < 0) {
    return null;
  }
  const range = document.createRange();
  const first = map.characters[best];
  const last = map.characters[best + target.length - 1];
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  return range;
};
