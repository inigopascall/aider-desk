import { describe, expect, it } from 'vitest';
import { DEFAULT_QUICK_CHAT_SETTINGS, getQuickChatSettings } from '@common/types';

import {
  QUICK_CHAT_EXPLAIN_PROMPT,
  QUICK_CHAT_SYSTEM_PROMPT,
  buildExplainTurn,
  turnsWithPassage,
  resolveStoredMessageId,
  flattenConversation,
  fitQuickChatContext,
  resolveQuickChatModel,
  buildFoldedMessages,
  findFoldInsertionIndex,
} from '../quick-chat-context';
import { QuickChatError } from '../errors';

import type { ContextMessage, SettingsData, QuickChat } from '@common/types';

const message = (id: string, role: ContextMessage['role'], content: ContextMessage['content']): ContextMessage => ({ id, role, content }) as ContextMessage;

const settings = (value: Partial<SettingsData>): SettingsData => value as SettingsData;

describe('quick-chat context', () => {
  it('resolves quick-chat reasoning settings', () => {
    expect(DEFAULT_QUICK_CHAT_SETTINGS.reasoning).toBeNull();
    expect(getQuickChatSettings().reasoning).toBeNull();
    expect(getQuickChatSettings({ quickChat: { reasoning: 'provider-default' } }).reasoning).toBeNull();
    expect(getQuickChatSettings({ quickChat: { reasoning: 'none' } }).reasoning).toBe('none');
  });
  it('builds the explain turn and keeps the two system-prompt paragraphs', () => {
    expect(QUICK_CHAT_EXPLAIN_PROMPT).toBe(
      "Please rephrase this part of your last reply in the most basic, plain-language, layman's terms you possibly can. Avoid jargon and technobabble. Answer as clearly and concisely as possible.",
    );
    expect(buildExplainTurn('first\n\nlast')).toBe(`${QUICK_CHAT_EXPLAIN_PROMPT}\n\n> first\n>\n> last`);
    expect(QUICK_CHAT_SYSTEM_PROMPT.split('\n\n')).toHaveLength(2);
  });

  it('quotes an anchored passage before a typed first question and preserves other turns', () => {
    const chat = {
      id: 'chat',
      messageId: 'message',
      anchor: { text: 'line one\nline two', offset: 0, prefix: '', suffix: '' },
      createdAt: '',
      updatedAt: '',
      turns: [
        { id: 'u1', role: 'user', content: 'my question', createdAt: '' },
        { id: 'a1', role: 'assistant', content: 'answer', createdAt: '', model: 'model' },
      ],
    } as QuickChat;
    expect(turnsWithPassage(chat).map(({ content }) => content)).toEqual(['> line one\n> line two\n\nmy question', 'answer']);
    const explainTurns: QuickChat['turns'] = [{ ...chat.turns[0], kind: 'explain', content: 'explain' }, ...chat.turns.slice(1)];
    expect(turnsWithPassage({ ...chat, turns: explainTurns })).toBe(explainTurns);
    expect(turnsWithPassage({ ...chat, anchor: undefined })).toBe(chat.turns);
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

describe('fold helpers', () => {
  const messages = [
    message('u', 'user', 'question'),
    message('a', 'assistant', [{ type: 'tool-call', toolCallId: 'c', toolName: 'x', input: {} }]),
    message('r', 'tool', [{ type: 'tool-result', toolCallId: 'c', toolName: 'x', output: { type: 'text', value: 'result' } }]),
    message('b', 'assistant', 'final'),
    message('next', 'user', 'next'),
    message('end', 'assistant', 'end'),
  ];

  it('skips tool and assistant messages until the next user message', () => {
    expect(findFoldInsertionIndex(messages, 'a')).toBe(4);
  });

  it('inserts at the end when the source is in the last turn', () => {
    expect(findFoldInsertionIndex(messages.slice(0, 4), 'a')).toBe(4);
  });

  it('inserts at the end when the source is the last message', () => {
    expect(findFoldInsertionIndex(messages.slice(0, 2), 'a')).toBe(2);
  });

  it('rejects a missing source', () => {
    expect(() => findFoldInsertionIndex(messages, 'missing')).toThrow('The reply this chat is about is no longer in the conversation.');
  });

  const chat = (id: string, sourceMessageId: string): QuickChat => ({
    id,
    messageId: sourceMessageId,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:01.000Z',
    turns: [
      { id: `${id}-u`, role: 'user', content: `${id} user`, createdAt: '2024-01-01T00:00:00.000Z' },
      { id: `${id}-a`, role: 'assistant', content: `${id} assistant`, createdAt: '2024-01-01T00:00:01.000Z', model: 'test/model' },
    ],
  });

  it('folds an anchored typed question with its quoted passage', () => {
    const anchored = { ...chat('x', 'reply'), anchor: { text: 'line one\nline two', offset: 0, prefix: '', suffix: '' } };
    expect(buildFoldedMessages(anchored, 'reply')[0].content).toMatch(/^> line one\n> line two\n\n/);
  });

  it('tags every folded message with its source reply', () => {
    const folded = buildFoldedMessages(chat('x', 'reply'), 'reply');
    expect(folded.every((item) => item.promptContext?.quickChatFold?.sourceMessageId === 'reply')).toBe(true);
  });

  it('keeps folds in the order they were made when the reply is last', () => {
    let current: ContextMessage[] = [message('reply', 'assistant', 'reply')];
    for (const item of ['x', 'y']) {
      const index = findFoldInsertionIndex(current, 'reply');
      current = [...current.slice(0, index), ...buildFoldedMessages(chat(item, 'reply'), 'reply'), ...current.slice(index)];
    }
    expect(current.slice(1).map((item) => item.content)).toEqual(['x user', 'x assistant', 'y user', 'y assistant']);
  });

  it('keeps folds after an earlier reply turn and before a real user message', () => {
    let current: ContextMessage[] = [message('reply', 'assistant', 'reply'), message('u', 'user', 'U'), message('end', 'assistant', 'end')];
    for (const item of ['x', 'y']) {
      const index = findFoldInsertionIndex(current, 'reply');
      current = [...current.slice(0, index), ...buildFoldedMessages(chat(item, 'reply'), 'reply'), ...current.slice(index)];
    }
    expect(current.map((item) => item.content)).toEqual(['reply', 'x user', 'x assistant', 'y user', 'y assistant', 'U', 'end']);
  });

  it('orders folds from multiple replies and appends later folds to their source', () => {
    let current: ContextMessage[] = [message('a', 'assistant', 'A'), message('tool', 'tool', []), message('b', 'assistant', 'B')];
    for (const [id, source] of [
      ['B1', 'b'],
      ['A1', 'a'],
      ['A2', 'a'],
    ] as const) {
      const index = findFoldInsertionIndex(current, source);
      current = [...current.slice(0, index), ...buildFoldedMessages(chat(id, source), source), ...current.slice(index)];
    }
    expect(current.map((item) => item.content)).toEqual(['A', [], 'B', 'A1 user', 'A1 assistant', 'A2 user', 'A2 assistant', 'B1 user', 'B1 assistant']);
  });

  it('inserts before an older untagged fold', () => {
    const current = [message('reply', 'assistant', 'reply'), message('old', 'user', 'old'), message('old-a', 'assistant', 'old answer')];
    expect(findFoldInsertionIndex(current, 'reply')).toBe(1);
  });

  it('preserves turns verbatim with fresh identities and no duplicated usage', () => {
    const chat: QuickChat = {
      id: 'chat',
      messageId: 'a',
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:03.000Z',
      turns: [
        { id: 'u1', role: 'user', kind: 'explain', content: buildExplainTurn('line\n\nquoted'), createdAt: '2024-01-01T00:00:00.000Z' },
        {
          id: 'a1',
          role: 'assistant',
          content: ' answer\n ',
          model: 'test/one',
          usage: { sentTokens: 1, receivedTokens: 2, cost: 3 },
          truncated: true,
          createdAt: '2024-01-01T00:00:01.000Z',
        },
        { id: 'u2', role: 'user', content: '  follow up  ', createdAt: '2024-01-01T00:00:02.000Z' },
        { id: 'a2', role: 'assistant', content: 'last', model: 'test/two', createdAt: '2024-01-01T00:00:03.000Z' },
      ],
    };
    const before = structuredClone(chat);
    const folded = buildFoldedMessages(chat, 'a');
    expect(folded.map(({ role, content }) => ({ role, content }))).toEqual(chat.turns.map(({ role, content }) => ({ role, content })));
    expect(folded.map((item) => item.timestamp)).toEqual(chat.turns.map((turn) => Date.parse(turn.createdAt)));
    expect(folded.filter((item) => item.role === 'assistant').map((item) => item.model)).toEqual(['test/one', 'test/two']);
    expect(new Set(folded.map((item) => item.id)).size).toBe(4);
    for (const item of folded) {
      expect(item.promptContext).toEqual({ id: item.id, quickChatFold: { sourceMessageId: 'a' } });
      expect(item.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      expect(chat.turns.map((turn) => turn.id)).not.toContain(item.id);
      for (const field of ['usageReport', 'usage', 'kind', 'truncated']) {
        expect(item).not.toHaveProperty(field);
      }
    }
    expect(chat).toEqual(before);
    expect(buildFoldedMessages(chat, 'a').map((item) => item.id)).not.toEqual(folded.map((item) => item.id));
  });
});
