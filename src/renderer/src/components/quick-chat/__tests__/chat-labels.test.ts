import { describe, expect, it } from 'vitest';

import { getQuickChatTitle, numberQuickChats } from '../chat-labels';

import type { QuickChat } from '@common/types';

const chat = (id: string, createdAt: string, overrides: Partial<QuickChat> = {}): QuickChat => ({
  id,
  messageId: 'message',
  createdAt,
  updatedAt: createdAt,
  turns: [],
  ...overrides,
});

describe('quick-chat labels', () => {
  it('numbers chats by creation time and renumbers after removal', () => {
    const chats = [chat('three', '2024-01-03'), chat('one', '2024-01-01'), chat('two', '2024-01-02')];
    expect(numberQuickChats(chats)).toEqual(
      new Map([
        ['one', 1],
        ['two', 2],
        ['three', 3],
      ]),
    );
    expect(numberQuickChats(chats.filter((item) => item.id !== 'two'))).toEqual(
      new Map([
        ['one', 1],
        ['three', 2],
      ]),
    );
  });

  it('keeps list order for equal creation times', () => {
    expect(numberQuickChats([chat('first', 'same'), chat('second', 'same')])).toEqual(
      new Map([
        ['first', 1],
        ['second', 2],
      ]),
    );
  });

  it('returns the anchor text as the title', () => {
    expect(getQuickChatTitle(chat('one', 'now', { anchor: { text: '  anchor\n text  ', offset: 0, prefix: '', suffix: '' } }))).toBe('anchor text');
  });

  it('falls back to the first user turn with collapsed whitespace', () => {
    expect(
      getQuickChatTitle(
        chat('one', 'now', {
          turns: [
            { id: 'assistant-turn', createdAt: 'now', role: 'assistant', content: 'ignored' },
            { id: 'user-turn', createdAt: 'now', role: 'user', content: '  first\n  user   turn ' },
          ],
        }),
      ),
    ).toBe('first user turn');
  });

  it('returns an empty title without an anchor or turns', () => {
    expect(getQuickChatTitle(chat('one', 'now'))).toBe('');
  });
});
