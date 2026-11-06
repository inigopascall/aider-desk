import type { Reasoning } from './common';

/**
 * Quick chat: short side conversations about one assistant message of a task.
 *
 * Chats are stored beside the task's conversation and become part of a conversation only when the user folds one into the main thread or into a fork of it.
 */

/**
 * Where a quick chat's passage sits in its message, so that it can be highlighted again after the message re-renders.
 * Positions and context are measured in the message's rendered text with all whitespace removed, because the same
 * passage carries different whitespace in the DOM and in a selection.
 */
export interface QuickChatAnchor {
  /** The selected passage as the user saw it: the selection's text, trimmed. */
  text: string;
  /** Up to QUICK_CHAT_ANCHOR_CONTEXT_LENGTH characters just before the passage, whitespace removed. */
  prefix: string;
  /** Up to QUICK_CHAT_ANCHOR_CONTEXT_LENGTH characters just after the passage, whitespace removed. */
  suffix: string;
  /** Offset of the passage's first character, whitespace removed. */
  offset: number;
}

export const QUICK_CHAT_ANCHOR_CONTEXT_LENGTH = 48;

export interface QuickChatUsage {
  sentTokens: number;
  receivedTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cost: number;
}

export interface QuickChatTurn {
  id: string;
  role: 'user' | 'assistant';
  /** The text exactly as sent to, or received from, the model. */
  content: string;
  /** 'explain': the plain-English request that opens a chat started from a selection. */
  kind?: 'explain';
  /** ISO timestamp. */
  createdAt: string;
  /** Model id (`provider/model`) that wrote an assistant turn. */
  model?: string;
  usage?: QuickChatUsage;
  /** Part of the task's conversation was left out of this answer because the whole of it did not fit the model. */
  truncated?: boolean;
}

export interface QuickChat {
  id: string;
  /** Id of the assistant message the chat is about, as the message list knows it. */
  messageId: string;
  /** Set for a chat started from a selection. */
  anchor?: QuickChatAnchor;
  createdAt: string;
  updatedAt: string;
  turns: QuickChatTurn[];
}

export interface QuickChatSendRequest {
  /** The chat to continue. Absent: start a new chat about messageId. */
  chatId?: string;
  messageId: string;
  /** For a new chat started from a selection. */
  anchor?: QuickChatAnchor;
  /** The user's message. Absent only when starting an anchored chat: the plain-English request is then built from the anchor. */
  text?: string;
}

export interface QuickChatSettings {
  /** Model id (`provider/model`). Null falls back to the topic map model, then the task name model, then the task's agent model. */
  model: string | null;
  /** Also send the repository mappings, when the task's agent profile includes them. */
  includeRepoMappings: boolean;
  /** Reasoning level for quick-chat answers. Null sends none, leaving it to the provider. */
  reasoning: Reasoning | null;
}

export const DEFAULT_QUICK_CHAT_SETTINGS: QuickChatSettings = {
  model: null,
  includeRepoMappings: false,
  reasoning: null,
};

export const getQuickChatSettings = (settings?: { quickChat?: Partial<QuickChatSettings> } | null): QuickChatSettings => ({
  model: settings?.quickChat?.model || DEFAULT_QUICK_CHAT_SETTINGS.model,
  includeRepoMappings: settings?.quickChat?.includeRepoMappings ?? DEFAULT_QUICK_CHAT_SETTINGS.includeRepoMappings,
  reasoning:
    settings?.quickChat?.reasoning && settings.quickChat.reasoning !== 'provider-default'
      ? settings.quickChat.reasoning
      : DEFAULT_QUICK_CHAT_SETTINGS.reasoning,
});
