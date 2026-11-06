import type { QuickChat } from '@common/types';

/** Numbers every chat of a task 1, 2, 3… in creation order. Numbers are not stored: removing a chat renumbers the later ones. */
export const numberQuickChats = (chats: QuickChat[]): Map<string, number> => {
  const ordered = chats
    .map((chat, index) => ({ chat, index }))
    .sort((left, right) => left.chat.createdAt.localeCompare(right.chat.createdAt) || left.index - right.index);
  return new Map(ordered.map(({ chat }, position) => [chat.id, position + 1]));
};

/** One-line title of a chat: its passage, or else its first user message, with whitespace collapsed. */
export const getQuickChatTitle = (chat: QuickChat): string =>
  (chat.anchor?.text ?? chat.turns.find((turn) => turn.role === 'user')?.content ?? '').replace(/\s+/g, ' ').trim();
