import type { QuickChat, QuickChatAnchor } from '@common/types';
import type { Element, Nodes, Root, RootContent } from 'hast';

export interface MarkRange {
  start: number;
  end: number;
  chatId: string;
  number?: number;
}

export const normalized = (text: string): string => text.replace(/\s/g, '');

export const hastText = (node: Nodes): string => {
  if (node.type === 'text') {
    return node.value;
  }
  if (node.type === 'raw') {
    return '';
  }
  if ('children' in node) {
    return node.children.map((child) => hastText(child)).join('');
  }
  return '';
};

const scoreAt = (text: string, index: number, anchor: QuickChatAnchor, length: number): number => {
  const prefix = text.slice(Math.max(0, index - anchor.prefix.length), index);
  const suffix = text.slice(index + length, index + length + anchor.suffix.length);
  let score = 0;
  while (score < prefix.length && score < anchor.prefix.length && prefix[prefix.length - 1 - score] === anchor.prefix[anchor.prefix.length - 1 - score]) {
    score += 1;
  }
  let after = 0;
  while (after < suffix.length && after < anchor.suffix.length && suffix[after] === anchor.suffix[after]) {
    after += 1;
  }
  return score + after;
};

export const findPassage = (text: string, anchor: QuickChatAnchor): number => {
  const haystack = normalized(text);
  const needle = normalized(anchor.text);
  if (!needle) {
    return -1;
  }
  let best = -1;
  let bestScore = -1;
  for (let index = haystack.indexOf(needle); index >= 0; index = haystack.indexOf(needle, index + 1)) {
    const score = scoreAt(haystack, index, anchor, needle.length);
    if (score > bestScore || (score === bestScore && (best < 0 || Math.abs(index - anchor.offset) < Math.abs(best - anchor.offset)))) {
      best = index;
      bestScore = score;
    }
  }
  return best;
};

export type NumberedQuickChat = QuickChat & { number?: number };

export const locatePassages = (segmentTexts: string[], chats: NumberedQuickChat[]): MarkRange[][] => {
  const starts: number[] = [];
  let total = 0;
  for (const segment of segmentTexts) {
    starts.push(total);
    total += normalized(segment).length;
  }
  const full = segmentTexts.join('');
  return segmentTexts.map((segment, segmentIndex) => {
    const start = starts[segmentIndex];
    const end = start + normalized(segment).length;
    return chats.flatMap((chat) => {
      if (!chat.anchor) {
        return [];
      }
      const passage = findPassage(full, chat.anchor);
      const passageEnd = passage + normalized(chat.anchor.text).length;
      if (passage < 0 || passageEnd <= start || passage >= end) {
        return [];
      }
      return [
        {
          start: Math.max(0, passage - start),
          end: Math.min(end, passageEnd) - start,
          chatId: chat.id,
          ...(chat.number !== undefined && passageEnd <= end ? { number: chat.number } : {}),
        },
      ];
    });
  });
};

export interface MarkedTextPart {
  text: string;
  chatId?: string;
  number?: number;
}

export const splitMarkedText = (text: string, ranges: MarkRange[], offset = 0): MarkedTextPart[] => {
  const chars: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    if (!/\s/.test(text[index])) {
      chars.push(index);
    }
  }
  if (!chars.length) {
    return text ? [{ text }] : [];
  }
  const clipped = ranges.flatMap((range) => {
    const localStart = Math.max(0, range.start - offset);
    const localEnd = Math.min(chars.length, range.end - offset);
    if (range.end <= range.start || localStart >= localEnd) {
      return [];
    }
    return [
      {
        start: chars[localStart],
        end: chars[localEnd - 1] + 1,
        chatId: range.chatId,
        ...(range.number !== undefined && range.end - offset <= chars.length ? { number: range.number } : {}),
      },
    ];
  });
  const boundaries = Array.from(new Set([0, text.length, ...clipped.flatMap((range) => [range.start, range.end])])).sort((a, b) => a - b);
  const parts: MarkedTextPart[] = [];
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    const value = text.slice(start, end);
    if (!value) {
      continue;
    }
    const range = clipped.find((candidate) => candidate.start <= start && candidate.end >= end);
    const previous = parts[parts.length - 1];
    if (previous && previous.chatId === range?.chatId) {
      previous.text += value;
      if (range?.number !== undefined && end === range.end) {
        previous.number = range.number;
      }
    } else {
      parts.push({
        text: value,
        ...(range ? { chatId: range.chatId, ...(range.number !== undefined && end === range.end ? { number: range.number } : {}) } : {}),
      });
    }
  }
  return parts;
};

const isKatex = (node: Element): boolean => Array.isArray(node.properties?.className) && node.properties.className.includes('katex');

export const wrapQuickChatRanges = (tree: Root, ranges: MarkRange[], code = false): void => {
  let offset = 0;
  const visit = (parent: Root | Element, insideKatex = false, isCode = code): void => {
    const children = parent.children;
    const next: RootContent[] = [];
    for (const child of children) {
      if (child.type === 'text' && !insideKatex) {
        const parts = splitMarkedText(child.value, ranges, offset);
        offset += normalized(child.value).length;
        for (const part of parts) {
          next.push(
            part.chatId
              ? {
                  type: 'element',
                  tagName: 'mark',
                  properties: {
                    'data-chat-id': part.chatId,
                    ...(isCode ? { 'data-code-mark': 'true' } : {}),
                  },
                  children: [{ type: 'text', value: part.text }],
                }
              : { type: 'text', value: part.text },
          );
          if (part.chatId && part.number !== undefined) {
            next.push({
              type: 'element',
              tagName: 'mark',
              properties: {
                'data-chat-id': part.chatId,
                'data-chat-number': String(part.number),
                ...(isCode ? { 'data-code-mark': 'true' } : {}),
              },
              children: [],
            });
          }
        }
      } else {
        if (child.type === 'element') {
          visit(child, insideKatex || isKatex(child), isCode || child.tagName === 'pre');
        }
        if (child.type === 'text') {
          offset += normalized(child.value).length;
        }
        next.push(child);
      }
    }
    parent.children = next as Element['children'];
  };
  visit(tree);
};

export const rehypeQuickChatMarks =
  (options: { ranges: MarkRange[]; code?: boolean }) =>
  (tree: Root): void =>
    wrapQuickChatRanges(tree, options.ranges, options.code);
