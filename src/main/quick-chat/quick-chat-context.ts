import { randomUUID } from 'node:crypto';

import { getQuickChatSettings, getTaskNavigationSettings } from '@common/types';

import { QuickChatError } from './errors';

import type { ModelMessage } from 'ai';
import type { AgentProfile, ContextMessage, QuickChat, QuickChatTurn, SettingsData } from '@common/types';

import { estimateMessageTokens } from '@/agent/utils';

export const QUICK_CHAT_SYSTEM_PROMPT = `You are in a quick side conversation with the developer you have been working with. They are reading your last reply and have stepped aside to ask about it, without interrupting the main conversation. The conversation so far is given, up to the reply they are asking about, together with the files you were working with; use it to make your answers accurate and specific.

Answer in the most basic, plain, everyday language you can — the kind you would use with a smart friend who does not program. No jargon, no technobabble; where a technical word is unavoidable, say in a few words what it means the first time you use it. Be clear and concise: a few short sentences, or a short list when there are several points, the important thing first. Be conversational and direct. Do not repeat the passage back, restate the question, or add background or caveats you were not asked for. If what they ask about reports a result (a table, a count, a test run), say what it means for the developer: what is fine, what needs attention, and why. If the conversation does not tell you something, say so in one sentence rather than guess.`;

export const QUICK_CHAT_EXPLAIN_PROMPT =
  "Please rephrase this part of your last reply in the most basic, plain-language, layman's terms you possibly can. Avoid jargon and technobabble. Answer as clearly and concisely as possible.";

const quoteBlock = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');

export const buildExplainTurn = (text: string): string => `${QUICK_CHAT_EXPLAIN_PROMPT}\n\n${quoteBlock(text)}`;

/** The chat's turns as the model and the folded conversation see them: a chat started from a passage carries the passage, quoted, in its first message. */
export const turnsWithPassage = (chat: QuickChat): QuickChatTurn[] => {
  const first = chat.turns.findIndex((turn) => turn.role === 'user');
  if (!chat.anchor || first === -1 || chat.turns[first].kind === 'explain') {
    return chat.turns;
  }
  const passage = quoteBlock(chat.anchor.text);
  return chat.turns.map((turn, index) => (index === first ? { ...turn, content: `${passage}\n\n${turn.content}` } : turn));
};

export const resolveQuickChatModel = (settings: SettingsData, profile: AgentProfile | null): string => {
  const quickChat = getQuickChatSettings(settings);
  const navigation = getTaskNavigationSettings(settings);
  const model =
    quickChat?.model ||
    navigation?.summaryModel ||
    settings.taskSettings?.taskNameModel ||
    (profile?.provider && profile.model ? `${profile.provider}/${profile.model}` : null);
  if (!model) {
    throw new QuickChatError('no-model', 'No model is available for quick chats. Choose one in Settings → Tasks → Quick chat.');
  }
  return model;
};

export const resolveStoredMessageId = (messageId: string, messages: ContextMessage[]): string | undefined => {
  const withoutDuplicate = messageId.replace(/#dup\d+$/, '');
  const candidates = [messageId, withoutDuplicate, withoutDuplicate.replace(/-\d{1,3}$/, '')];
  return candidates.find((candidate) => messages.some((message) => message.id === candidate));
};

export const findFoldInsertionIndex = (messages: ContextMessage[], storedId: string): number => {
  const sourceIndex = messages.findIndex((message) => message.id === storedId);
  if (sourceIndex === -1) {
    throw new QuickChatError('not-found', 'The reply this chat is about is no longer in the conversation.');
  }
  // Insert after the complete agent turn to preserve tool-call/result pairs.
  const userIndex = messages.findIndex((message, index) => index > sourceIndex && message.role === 'user');
  let index = userIndex === -1 ? messages.length : userIndex;
  // Step past chats already folded in from this reply or an earlier one, so folds stay in the order they were made.
  const positions = new Map(messages.map((message, position) => [message.id, position]));
  while (index < messages.length) {
    const fold = messages[index].promptContext?.quickChatFold;
    const foldSourceIndex = fold ? positions.get(fold.sourceMessageId) : undefined;
    if (foldSourceIndex === undefined || foldSourceIndex > sourceIndex) {
      break;
    }
    index++;
  }
  return index;
};

export const buildFoldedMessages = (chat: QuickChat, sourceMessageId: string): ContextMessage[] =>
  turnsWithPassage(chat).map((turn) => {
    const id = randomUUID();
    const common = {
      id,
      content: turn.content,
      promptContext: { id, quickChatFold: { sourceMessageId } },
      timestamp: Date.parse(turn.createdAt),
    };
    return turn.role === 'user' ? { ...common, role: 'user' } : { ...common, role: 'assistant', model: turn.model };
  });

const renderOutput = (output: unknown): string => {
  if (!output || typeof output !== 'object') {
    return output === undefined ? '' : (JSON.stringify(output) ?? '');
  }
  const record = output as { type: string; value?: unknown };
  if (record.type === 'text' || record.type === 'error-text') {
    return String(record.value);
  }
  if (record.type === 'json' || record.type === 'error-json') {
    return JSON.stringify(record.value) ?? '';
  }
  if (record.type === 'content' && Array.isArray(record.value)) {
    return record.value
      .map((part: { type: string; text?: string }) => {
        if (part.type === 'text') {
          return part.text ?? '';
        }
        if (part.type === 'file' || part.type === 'image') {
          return '[image]';
        }
        return JSON.stringify(part);
      })
      .join('\n');
  }
  return JSON.stringify(output) ?? '';
};

const renderToolResult = (toolName: string, output: unknown): string => `[Result of tool ${toolName}]:\n${renderOutput(output)}`;

export const flattenConversation = (messages: ContextMessage[]): ModelMessage[] =>
  messages.flatMap((message) => {
    if (message.role === 'tool') {
      return [{ role: 'user', content: message.content.map((part) => renderToolResult(part.toolName, part.output)).join('\n\n') } as ModelMessage];
    }
    if (message.role !== 'assistant' || typeof message.content === 'string') {
      return [message as ModelMessage];
    }
    const content = message.content.flatMap<Exclude<(typeof message.content)[number], { type: 'reasoning' } | { type: 'tool-call' } | { type: 'tool-result' }>>(
      (part) => {
        if (part.type === 'reasoning') {
          return [];
        }
        if (part.type === 'tool-call') {
          return [{ type: 'text', text: `[Called tool ${part.toolName} with input: ${JSON.stringify(part.input)}]` }];
        }
        if (part.type === 'tool-result') {
          return [{ type: 'text', text: renderToolResult(part.toolName, part.output) }];
        }
        return [part];
      },
    );
    return content.length ? [{ ...message, content } as ModelMessage] : [];
  });

export const QUICK_CHAT_TRUNCATION_NOTICE = '(The earlier part of this conversation was left out because it is too long.)';

export const fitQuickChatContext = (input: {
  conversation: ModelMessage[];
  fileMessages: ModelMessage[];
  turns: ModelMessage[];
  filesAfterConversation: boolean;
  maxInputTokens?: number;
  estimate?: (messages: ModelMessage[]) => number;
}): { messages: ModelMessage[]; truncated: boolean } => {
  const estimate = input.estimate ?? estimateMessageTokens;
  const conversation = [...input.conversation];
  const files = [...input.fileMessages];
  const turns = [...input.turns];
  let truncated = false;
  const compose = (): ModelMessage[] => {
    const context = truncated ? [{ role: 'user', content: QUICK_CHAT_TRUNCATION_NOTICE } as ModelMessage, ...conversation] : conversation;
    if (input.filesAfterConversation) {
      return [...context, ...files, ...turns];
    }
    return [...files, ...context, ...turns];
  };
  if (input.maxInputTokens !== undefined) {
    while (estimate([{ role: 'system', content: QUICK_CHAT_SYSTEM_PROMPT }, ...compose()]) > input.maxInputTokens * 0.9 && conversation.length > 1) {
      conversation.shift();
      truncated = true;
    }
    if (estimate([{ role: 'system', content: QUICK_CHAT_SYSTEM_PROMPT }, ...compose()]) > input.maxInputTokens * 0.9) {
      throw new QuickChatError(
        'too-long',
        'This conversation is too long for the quick chat model. Choose a model with a larger context in Settings → Tasks → Quick chat.',
      );
    }
  }
  return { messages: compose(), truncated };
};
