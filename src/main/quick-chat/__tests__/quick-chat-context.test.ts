import { describe, expect, it } from 'vitest';

import {
  QUICK_CHAT_EXPLAIN_PROMPT,
  QUICK_CHAT_SYSTEM_PROMPT,
  buildExplainTurn,
  resolveStoredMessageId,
  flattenConversation,
  fitQuickChatContext,
  resolveQuickChatModel,
} from '../quick-chat-context';
import { QuickChatError } from '../errors';

import type { ContextMessage, SettingsData } from '@common/types';

const message = (id: string, role: ContextMessage['role'], content: ContextMessage['content']): ContextMessage => ({ id, role, content }) as ContextMessage;

const settings = (value: Partial<SettingsData>): SettingsData => value as SettingsData;

describe('quick-chat context', () => {
  it('builds the explain turn and keeps the two system-prompt paragraphs', () => {
    expect(QUICK_CHAT_EXPLAIN_PROMPT).toBe(
      "Please rephrase this part of your last reply in the most basic, plain-language, layman's terms you possibly can. Avoid jargon and technobabble. Answer as clearly and concisely as possible.",
    );
    expect(buildExplainTurn('first\n\nlast')).toBe(`${QUICK_CHAT_EXPLAIN_PROMPT}\n\n> first\n>\n> last`);
    expect(QUICK_CHAT_SYSTEM_PROMPT.split('\n\n')).toHaveLength(2);
  });

  it('resolves stored message ids in the documented order', () => {
    const messages = [
      message('a', 'assistant', 'a'),
      message('a-2', 'assistant', 'b'),
      message('a#dup3', 'assistant', 'c'),
      message('a-2#dup3', 'assistant', 'd'),
    ];
    expect(resolveStoredMessageId('a', messages)).toBe('a');
    expect(resolveStoredMessageId('a-2', messages)).toBe('a-2');
    expect(resolveStoredMessageId('a#dup3', messages)).toBe('a#dup3');
    expect(resolveStoredMessageId('a-2#dup3', messages)).toBe('a-2#dup3');
    expect(resolveStoredMessageId('a-2', [message('a', 'assistant', 'a')])).toBe('a');
    expect(resolveStoredMessageId('a#dup3', [message('a', 'assistant', 'a')])).toBe('a');
    expect(resolveStoredMessageId('a-2#dup3', [message('a', 'assistant', 'a')])).toBe('a');
    expect(resolveStoredMessageId('a-1234', [message('a', 'assistant', 'a')])).toBeUndefined();
    expect(resolveStoredMessageId('unknown', messages)).toBeUndefined();
    expect(resolveStoredMessageId('a-2#dup3', [message('a-2', 'assistant', 'b'), message('a-2#dup3', 'assistant', 'd')])).toBe('a-2#dup3');
  });

  it('flattens conversation parts without mutating input', () => {
    const original = [
      message('u', 'user', [{ type: 'text', text: 'u' }, { type: 'image', image: 'x' } as never]),
      message('s', 'assistant', 'answer'),
      message('r', 'assistant', [{ type: 'reasoning', text: 'hidden' }]),
      message('e', 'assistant', []),
      message('m', 'assistant', [
        { type: 'reasoning', text: 'hidden' },
        { type: 'text', text: 'kept' },
        { type: 'tool-call', toolCallId: '1', toolName: 'read', input: { x: 1 } },
      ]),
      message('t', 'tool', [
        { type: 'tool-result', toolCallId: '1', toolName: 'read', output: { type: 'text', value: 'text' } },
        { type: 'tool-result', toolCallId: '2', toolName: 'write', output: { type: 'json', value: { ok: true } } },
      ]),
    ];
    const flattened = flattenConversation(original);
    expect(flattened).toEqual([
      original[0],
      original[1],
      {
        ...original[4],
        content: [
          { type: 'text', text: 'kept' },
          { type: 'text', text: '[Called tool read with input: {"x":1}]' },
        ],
      },
      { role: 'user', content: '[Result of tool read]:\ntext\n\n[Result of tool write]:\n{"ok":true}' },
    ]);
    expect(original[4].content).toHaveLength(3);
    expect(
      flattenConversation([
        message('x', 'tool', [
          {
            type: 'tool-result',
            toolCallId: '1',
            toolName: 'x',
            output: {
              type: 'content',
              value: [
                { type: 'text', text: 'one' },
                { type: 'file', data: { type: 'text', text: 'x' }, mediaType: 'x' },
                { type: 'image', image: 'x' } as never,
                { type: 'text', text: 'two' },
              ],
            },
          },
        ]),
      ]),
    ).toEqual([{ role: 'user', content: '[Result of tool x]:\none\n[image]\n[image]\ntwo' }]);
  });

  it.each([
    [{ type: 'error-text', value: 'oops' }, 'oops'],
    [{ type: 'error-json', value: { code: 1 } }, '{"code":1}'],
    [{ type: 'future', value: { code: 1 } }, '{"type":"future","value":{"code":1}}'],
  ])('flattens tool output %j', (output, expected) => {
    const input = { id: 't', role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'x', output }] } as unknown as ContextMessage;
    expect(flattenConversation([input])).toEqual([{ role: 'user', content: `[Result of tool x]:\n${expected}` }]);
  });

  it('keeps unknown fitting-limit messages in their configured placement order', () => {
    for (const filesAfterConversation of [false, true]) {
      const conversation = [{ role: 'assistant', content: 'reply' } as const];
      const fileMessages = [{ role: 'user', content: 'file' } as const];
      const turns = [{ role: 'user', content: 'ask' } as const];
      const fitted = fitQuickChatContext({
        conversation,
        fileMessages,
        turns,
        filesAfterConversation,
      });
      expect(fitted.truncated).toBe(false);
      expect(fitted.messages).toEqual(filesAfterConversation ? [conversation[0], fileMessages[0], turns[0]] : [fileMessages[0], conversation[0], turns[0]]);
    }
  });

  it('counts the truncation notice while fitting messages', () => {
    const fitted = fitQuickChatContext({
      conversation: [
        { role: 'assistant', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'assistant', content: 'c' },
      ],
      fileMessages: [{ role: 'user', content: 'file' }],
      turns: [{ role: 'user', content: 'ask' }],
      filesAfterConversation: true,
      maxInputTokens: 6,
      estimate: (messages: { content: unknown }[]) => messages.length,
    });
    expect(fitted.messages).toEqual([
      { role: 'user', content: '(The earlier part of this conversation was left out because it is too long.)' },
      { role: 'assistant', content: 'c' },
      { role: 'user', content: 'file' },
      { role: 'user', content: 'ask' },
    ]);
    expect(fitted.truncated).toBe(true);
  });

  it('formats embedded assistant tool results and preserves user strings', () => {
    const user = message('u', 'user', 'unchanged');
    const assistant = message('a', 'assistant', [
      { type: 'tool-result', toolCallId: '1', toolName: 'x', output: { type: 'error-text', value: 'oops' } },
    ] as never);
    expect(flattenConversation([assistant, user])).toEqual([{ ...assistant, content: [{ type: 'text', text: '[Result of tool x]:\noops' }] }, user]);
    expect(flattenConversation([user])[0]).toBe(user);
  });

  it('fits context in order, preserves references, and counts the notice', () => {
    const oldA = { role: 'user', content: 'a'.repeat(100) } as const;
    const oldB = { role: 'assistant', content: 'b'.repeat(60) } as const;
    const last = { role: 'user', content: 'c'.repeat(10) } as const;
    const files = [{ role: 'user', content: 'files' } as const];
    const turns = [{ role: 'user', content: 'earlier turn' } as const, { role: 'assistant', content: 'new' } as const];
    const input = {
      conversation: [oldA, oldB, last],
      fileMessages: files,
      turns,
      filesAfterConversation: true,
      maxInputTokens: 100,
      estimate: (messages: { content: unknown }[]) =>
        messages
          .filter(
            (m) =>
              typeof m.content === 'string' &&
              m.content !== QUICK_CHAT_SYSTEM_PROMPT &&
              m.content !== '(The earlier part of this conversation was left out because it is too long.)',
          )
          .reduce((n, m) => n + String(m.content).length, 0),
    };
    const fitted = fitQuickChatContext(input);
    expect(fitted.messages.slice(0, 2)).toEqual([
      { role: 'user', content: '(The earlier part of this conversation was left out because it is too long.)' },
      oldB,
    ]);
    expect(fitted.messages).toContain(last);
    expect(fitted.messages).toContain(files[0]);
    expect(fitted.messages).toContain(turns[1]);
    expect(fitted.truncated).toBe(true);
    expect(input.conversation).toEqual([oldA, oldB, last]);
    expect(() => fitQuickChatContext({ ...input, maxInputTokens: 1 })).toThrowError(QuickChatError);
  });

  it.each([
    [
      {
        quickChat: { model: 'quick/model' },
        taskNavigation: { summaryModel: 'nav/model' },
        taskSettings: { taskNameModel: 'task/model' },
      },
      { provider: 'profile', model: 'model' },
      'quick/model',
    ],
    [{ taskNavigation: { summaryModel: 'nav/model' }, taskSettings: { taskNameModel: 'task/model' } }, { provider: 'profile', model: 'model' }, 'nav/model'],
    [{ taskSettings: { taskNameModel: 'task/model' } }, { provider: 'profile', model: 'model' }, 'task/model'],
    [{}, { provider: 'profile', model: 'model' }, 'profile/model'],
  ])('resolves model fallbacks', (value, profile, expected) =>
    expect(resolveQuickChatModel(settings(value as Partial<SettingsData>), profile as never)).toBe(expected),
  );

  it('throws the exact no-model error', () =>
    expect(() => resolveQuickChatModel(settings({}), null)).toThrow('No model is available for quick chats. Choose one in Settings → Tasks → Quick chat.'));
});
