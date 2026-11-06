import { randomUUID } from 'node:crypto';

import { generateText, type LanguageModelUsage, type ModelMessage } from 'ai';
import { DefaultTaskState, ToolApprovalState, getQuickChatSettings } from '@common/types';
import { compareBaseDirs, extractProviderModel } from '@common/utils';

import {
  fitQuickChatContext,
  flattenConversation,
  QUICK_CHAT_SYSTEM_PROMPT,
  buildExplainTurn,
  turnsWithPassage,
  resolveQuickChatModel,
  resolveStoredMessageId,
  findFoldInsertionIndex,
  buildFoldedMessages,
} from './quick-chat-context';
import { deleteQuickChat, readQuickChats, updateQuickChats } from './quick-chat-store';
import { QuickChatError } from './errors';
import { setQuickChatManager } from './instance';

import type { AgentProfile, ContextMessage, QuickChat, QuickChatSendRequest, QuickChatTurn, TaskData } from '@common/types';
import type { Store } from '@/store';
import type { DataManager } from '@/data-manager/data-manager';
import type { ModelManager } from '@/models/model-manager';
import type { Task } from '@/task/task';

import { prepareMessagesForModel } from '@/agent/message-preparation';
import { sanitizeMessagesForModel } from '@/agent/message-sanitizer';
import logger from '@/logger';

export interface QuickChatTask {
  task: Task['task'];
  getProjectDir(): string;
  getContextMessages(): Promise<ContextMessage[]>;
  replaceContextMessages(messages: ContextMessage[]): Promise<void>;
  isPromptRunning(): boolean;
  getContextMessagesUpTo(id: string): Promise<ContextMessage[]>;
  getTaskAgentProfile(): Promise<AgentProfile | null>;
  getContextFileMessages(profile: AgentProfile, modelId: string): Promise<ModelMessage[]>;
}

export type QuickChatGenerateOptions = Parameters<typeof generateText>[0];
export type QuickChatGenerateResult = {
  text: string;
  usage: LanguageModelUsage;
  providerMetadata?: Awaited<ReturnType<typeof generateText>>['providerMetadata'];
};
export type QuickChatGenerate = (options: QuickChatGenerateOptions) => Promise<QuickChatGenerateResult>;

export type QuickChatManagerDependencies = {
  store: Pick<Store, 'getSettings'>;
  projectManager: {
    getProjects(): Array<{
      baseDir: string;
      getTask(taskId: string): QuickChatTask | null | undefined;
      forkTask(taskId: string, messageId: string, appendMessages?: ContextMessage[]): Promise<TaskData>;
    }>;
  };
  modelManager: Pick<
    ModelManager,
    | 'getProviders'
    | 'createLlm'
    | 'getProviderOptions'
    | 'getProviderParameters'
    | 'getCacheControl'
    | 'normalizeMessages'
    | 'getModelSettings'
    | 'getUsageReport'
  >;
  dataManager: Pick<DataManager, 'saveMessage'>;
  generate?: QuickChatGenerate;
};

/** Manages quick-chat persistence and model requests for open tasks. */
export class QuickChatManager {
  private readonly inFlight = new Set<string>();
  private disposed = false;

  constructor(private readonly dependencies: QuickChatManagerDependencies) {}

  dispose(): void {
    this.disposed = true;
    setQuickChatManager(null);
  }

  private requireTask(projectDir: string, taskId: string): QuickChatTask {
    if (this.disposed) {
      throw new QuickChatError('not-found', 'The task is not open.');
    }
    const project = this.dependencies.projectManager.getProjects().find((item) => compareBaseDirs(item.baseDir, projectDir));
    const task = project?.getTask(taskId);
    if (!task) {
      throw new QuickChatError('not-found', 'The task is not open.');
    }
    return task;
  }

  async list(projectDir: string, taskId: string): Promise<QuickChat[]> {
    const task = this.requireTask(projectDir, taskId);
    return readQuickChats(task.getProjectDir(), taskId);
  }

  async delete(projectDir: string, taskId: string, chatId: string): Promise<void> {
    const task = this.requireTask(projectDir, taskId);
    return deleteQuickChat(task.getProjectDir(), taskId, chatId);
  }

  async fold(projectDir: string, taskId: string, chatId: string): Promise<void> {
    const task = this.requireTask(projectDir, taskId);
    const canonicalProjectDir = task.getProjectDir();
    const key = JSON.stringify([canonicalProjectDir, taskId, ['chat', chatId]]);
    if (this.inFlight.has(key)) {
      throw new QuickChatError('busy', 'An answer is already being written for this chat.');
    }
    this.inFlight.add(key);
    try {
      const chats = await readQuickChats(canonicalProjectDir, taskId);
      const chat = chats.find((item) => item.id === chatId);
      if (!chat) {
        throw new QuickChatError('not-found', 'This chat was not found.');
      }
      if (!chat.turns.some((turn) => turn.role === 'assistant')) {
        throw new QuickChatError('invalid', 'This chat has no answer to fold in yet.');
      }
      if (task.isPromptRunning() || task.task.state === DefaultTaskState.InProgress) {
        throw new QuickChatError('busy', 'The task is busy. Fold the chat in when it has finished.');
      }
      const messages = await task.getContextMessages();
      const storedId = resolveStoredMessageId(chat.messageId, messages);
      if (!storedId) {
        throw new QuickChatError('not-found', 'The reply this chat is about is no longer in the conversation.');
      }
      const index = findFoldInsertionIndex(messages, storedId);
      const folded = buildFoldedMessages(chat, storedId);
      if (this.requireTask(canonicalProjectDir, taskId) !== task) {
        throw new QuickChatError('not-found', 'The task is not open.');
      }
      await task.replaceContextMessages([...messages.slice(0, index), ...folded, ...messages.slice(index)]);
      try {
        await deleteQuickChat(canonicalProjectDir, taskId, chatId);
      } catch (error) {
        logger.warn('Failed to delete quick chat after folding into the conversation', {
          projectDir: canonicalProjectDir,
          taskId,
          chatId,
          error,
        });
      }
    } finally {
      this.inFlight.delete(key);
    }
  }

  async fork(projectDir: string, taskId: string, chatId: string): Promise<TaskData> {
    const task = this.requireTask(projectDir, taskId);
    const canonicalProjectDir = task.getProjectDir();
    const key = JSON.stringify([canonicalProjectDir, taskId, ['chat', chatId]]);
    if (this.inFlight.has(key)) {
      throw new QuickChatError('busy', 'An answer is already being written for this chat.');
    }
    this.inFlight.add(key);
    try {
      const chats = await readQuickChats(canonicalProjectDir, taskId);
      const chat = chats.find((item) => item.id === chatId);
      if (!chat) {
        throw new QuickChatError('not-found', 'This chat was not found.');
      }
      if (!chat.turns.some((turn) => turn.role === 'assistant')) {
        throw new QuickChatError('invalid', 'This chat has no answer to fold in yet.');
      }
      const messages = await task.getContextMessages();
      const storedId = resolveStoredMessageId(chat.messageId, messages);
      if (!storedId) {
        throw new QuickChatError('not-found', 'The reply this chat is about is no longer in the conversation.');
      }
      const project = this.dependencies.projectManager.getProjects().find((item) => compareBaseDirs(item.baseDir, canonicalProjectDir));
      if (!project || project.getTask(taskId) !== task) {
        throw new QuickChatError('not-found', 'The task is not open.');
      }
      const forkedTask = await project.forkTask(taskId, storedId, buildFoldedMessages(chat, storedId));
      try {
        await deleteQuickChat(canonicalProjectDir, taskId, chatId);
      } catch (error) {
        logger.warn('Failed to delete quick chat after folding into a fork', { projectDir: canonicalProjectDir, taskId, chatId, error });
      }
      return forkedTask;
    } finally {
      this.inFlight.delete(key);
    }
  }

  async send(projectDir: string, taskId: string, request: QuickChatSendRequest): Promise<QuickChat> {
    if (!request || typeof request !== 'object') {
      throw new QuickChatError('invalid', 'Invalid quick-chat request.');
    }
    if (typeof request.messageId !== 'string' || !request.messageId.trim()) {
      throw new QuickChatError('invalid', 'A message ID is required.');
    }
    if (request.text !== undefined && (typeof request.text !== 'string' || !request.text.trim())) {
      throw new QuickChatError('invalid', 'Message text cannot be empty.');
    }
    if (
      request.anchor !== undefined &&
      (!request.anchor ||
        typeof request.anchor.text !== 'string' ||
        !request.anchor.text.trim() ||
        !Number.isInteger(request.anchor.offset) ||
        request.anchor.offset < 0 ||
        typeof request.anchor.prefix !== 'string' ||
        typeof request.anchor.suffix !== 'string')
    ) {
      throw new QuickChatError('invalid', 'Invalid message anchor.');
    }
    if (request.chatId !== undefined && (typeof request.chatId !== 'string' || !request.chatId)) {
      throw new QuickChatError('invalid', 'Invalid chat ID.');
    }

    const task = this.requireTask(projectDir, taskId);
    const canonicalProjectDir = task.getProjectDir();
    const key = JSON.stringify([
      canonicalProjectDir,
      taskId,
      request.chatId ? ['chat', request.chatId] : ['new', request.messageId, request.anchor?.offset ?? 'general'],
    ]);
    if (this.inFlight.has(key)) {
      throw new QuickChatError('busy', 'An answer is already being written for this chat.');
    }
    this.inFlight.add(key);
    try {
      const chats = await readQuickChats(canonicalProjectDir, taskId);
      const existing = request.chatId ? chats.find((chat) => chat.id === request.chatId) : undefined;
      if (request.chatId && !existing) {
        throw new QuickChatError('not-found', 'This chat was not found.');
      }
      if ((existing || !request.anchor) && request.text === undefined) {
        throw new QuickChatError('invalid', 'Message text is required.');
      }
      const chat: QuickChat = existing
        ? { ...existing, turns: [...existing.turns] }
        : {
            id: randomUUID(),
            messageId: request.messageId,
            anchor: request.anchor,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            turns: [],
          };
      const userTurn: QuickChatTurn = {
        id: randomUUID(),
        role: 'user',
        content: request.text ?? buildExplainTurn(request.anchor!.text),
        createdAt: new Date().toISOString(),
        ...(request.text ? {} : { kind: 'explain' as const }),
      };
      const profile = await task.getTaskAgentProfile();
      const settings = this.dependencies.store.getSettings();
      const reasoning = getQuickChatSettings(settings).reasoning ?? undefined;
      const modelId = resolveQuickChatModel(settings, profile);
      const [providerId, modelName] = extractProviderModel(modelId);
      const provider = this.dependencies.modelManager.getProviders().find((item) => item.id === providerId);
      if (!provider) {
        throw new Error(`Provider ${providerId} not found`);
      }
      const allMessages = await task.getContextMessages();
      const resolved = resolveStoredMessageId(chat.messageId, allMessages);
      const conversation = flattenConversation(resolved ? await task.getContextMessagesUpTo(resolved) : allMessages);
      const fileMessages = profile
        ? await task.getContextFileMessages(
            {
              ...profile,
              toolApprovals: { ...profile.toolApprovals, 'power---file_read': ToolApprovalState.Never },
              includeRepoMappings: profile.includeRepoMappings && getQuickChatSettings(settings).includeRepoMappings,
            },
            modelId,
          )
        : [];
      const fitted = fitQuickChatContext({
        conversation,
        fileMessages,
        turns: turnsWithPassage({ ...chat, turns: chat.turns.concat(userTurn) }).map(({ role, content }) => ({ role, content }) as ModelMessage),
        filesAfterConversation: profile?.includeContextFiles ?? true,
        maxInputTokens: this.dependencies.modelManager.getModelSettings(providerId, modelName)?.maxInputTokens,
      });
      let messages = this.dependencies.modelManager.normalizeMessages(provider, modelName, fitted.messages);
      messages = await prepareMessagesForModel(
        sanitizeMessagesForModel(messages, modelId),
        this.dependencies.modelManager.getCacheControl(provider, modelName),
      );
      const model = await this.dependencies.modelManager.createLlm(
        provider,
        modelName,
        settings,
        canonicalProjectDir,
        undefined,
        QUICK_CHAT_SYSTEM_PROMPT,
        undefined,
        randomUUID(),
      );
      const generate = this.dependencies.generate ?? generateText;
      const result = await generate({
        model,
        instructions: QUICK_CHAT_SYSTEM_PROMPT,
        messages,
        abortSignal: AbortSignal.timeout(120000),
        providerOptions: this.dependencies.modelManager.getProviderOptions(provider, modelName, reasoning),
        ...this.dependencies.modelManager.getProviderParameters(provider, modelName, reasoning),
        ...(reasoning ? { reasoning } : {}),
      });
      if (!result.text.trim()) {
        throw new QuickChatError('empty-answer', 'The model returned an empty answer. Please try again.');
      }
      const usageReport = this.dependencies.modelManager.getUsageReport(task as Task, provider, modelName, result.usage, result.providerMetadata);
      const assistant: QuickChatTurn = {
        id: randomUUID(),
        role: 'assistant',
        content: result.text,
        createdAt: new Date().toISOString(),
        model: modelId,
        usage: {
          sentTokens: usageReport.sentTokens,
          receivedTokens: usageReport.receivedTokens,
          cacheReadTokens: usageReport.cacheReadTokens,
          cacheWriteTokens: usageReport.cacheWriteTokens,
          cost: usageReport.messageCost,
        },
        ...(fitted.truncated ? { truncated: true } : {}),
      };
      if (this.requireTask(canonicalProjectDir, taskId) !== task) {
        throw new QuickChatError('not-found', 'The task is not open.');
      }
      const saved = await updateQuickChats(canonicalProjectDir, taskId, (current) => {
        const found = current.find((item) => item.id === chat.id);
        if (existing && !found) {
          throw new QuickChatError('not-found', 'This chat was not found.');
        }
        const next = found
          ? { ...found, turns: [...found.turns, userTurn, assistant], updatedAt: assistant.createdAt }
          : { ...chat, turns: [userTurn, assistant], updatedAt: assistant.createdAt };
        return { chats: found ? current.map((item) => (item.id === chat.id ? next : item)) : [...current, next], result: next };
      });
      this.dependencies.dataManager.saveMessage(assistant.id, 'assistant', canonicalProjectDir, taskId, usageReport.model, usageReport, {
        quickChatId: chat.id,
        content: assistant.content,
      });
      return saved;
    } finally {
      this.inFlight.delete(key);
    }
  }
}

export const initQuickChat = (dependencies: QuickChatManagerDependencies): QuickChatManager => {
  const manager = new QuickChatManager(dependencies);
  setQuickChatManager(manager);
  return manager;
};
export default initQuickChat;
export { QuickChatError } from './errors';
