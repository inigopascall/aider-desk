import { createWithEqualityFn } from 'zustand/traditional';
import { devtools } from 'zustand/middleware';
import { shallow } from 'zustand/vanilla/shallow';

import { useTaskNavigationStore } from './taskNavigationStore';
import { useCommandPaletteStore } from './commandPaletteStore';

import type { ApplicationAPI } from '@common/api';
import type { QuickChat, QuickChatAnchor, QuickChatSendRequest, QuickChatTurn } from '@common/types';

export type QuickChatSession = {
  key: string;
  baseDir: string;
  taskId: string;
  messageId: string;
  chatId?: string;
  anchor?: QuickChatAnchor;
};

export const getQuickChatTaskKey = (baseDir: string, taskId: string): string => JSON.stringify([baseDir, taskId]);

export type QuickChatOperation = {
  pending: boolean;
  error?: string;
  request?: QuickChatSendRequest;
  draft: string;
  draftAtRequest?: string;
  optimisticTurn?: QuickChatTurn;
  failedAction?: 'remove' | 'fold' | 'fork';
};

type QuickChatState = {
  chatsByTask: Record<string, QuickChat[]>;
  loadState: Record<string, 'loading' | 'loaded'>;
  loadErrors: Record<string, string | undefined>;
  sessions: Record<string, QuickChatSession>;
  openSession: QuickChatSession | null;
  operations: Record<string, QuickChatOperation>;
  actions: {
    load: (api: ApplicationAPI, baseDir: string, taskId: string) => Promise<void>;
    startExplanation: (api: ApplicationAPI, baseDir: string, taskId: string, messageId: string, anchor: QuickChatAnchor) => void;
    startGeneral: (baseDir: string, taskId: string, messageId: string) => void;
    openChat: (baseDir: string, taskId: string, chat: QuickChat) => void;
    resumeSession: (sessionKey: string) => void;
    close: () => void;
    setDraft: (key: string, text: string) => void;
    send: (api: ApplicationAPI, session: QuickChatSession, text?: string) => Promise<boolean>;
    retry: (api: ApplicationAPI, session: QuickChatSession) => Promise<boolean>;
    fold: (api: ApplicationAPI, session: QuickChatSession) => Promise<boolean>;
    remove: (api: ApplicationAPI, session: QuickChatSession) => Promise<boolean>;
    fork: (api: ApplicationAPI, session: QuickChatSession) => Promise<boolean>;
  };
};

const sanitizeError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
};

const uniqueKey = (): string => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const operation = (state: QuickChatState, key: string): QuickChatOperation => state.operations[key] ?? { pending: false, draft: '' };

const store = createWithEqualityFn<QuickChatState>()(
  devtools((set, get) => {
    const sendRequest = async (api: ApplicationAPI, session: QuickChatSession, request: QuickChatSendRequest, draftAtSend: string): Promise<boolean> => {
      const current = get().operations[session.key];
      if (current?.pending) {
        return false;
      }
      const optimisticTurn: QuickChatTurn = {
        id: uniqueKey(),
        role: 'user',
        content: request.text ?? '',
        ...(request.text === undefined ? { kind: 'explain' } : {}),
        createdAt: new Date().toISOString(),
      };
      set((state) => ({
        operations: {
          ...state.operations,
          [session.key]: {
            ...operation(state, session.key),
            pending: true,
            error: undefined,
            request,
            draftAtRequest: draftAtSend,
            draft: '',
            optimisticTurn,
            failedAction: undefined,
          },
        },
      }));
      try {
        const chat = await api.sendQuickChatMessage(session.baseDir, session.taskId, request);
        set((state) => {
          const taskKey = getQuickChatTaskKey(session.baseDir, session.taskId);
          const chats = (state.chatsByTask[taskKey] ?? []).filter((item) => item.id !== chat.id);
          const updatedSession = { ...session, chatId: chat.id };
          return {
            chatsByTask: { ...state.chatsByTask, [taskKey]: [...chats, chat] },
            sessions: { ...state.sessions, [session.key]: updatedSession },
            openSession: state.openSession?.key === session.key ? updatedSession : state.openSession,
            operations: {
              ...state.operations,
              [session.key]: {
                ...operation(state, session.key),
                pending: false,
                error: undefined,
                request: undefined,
                draftAtRequest: undefined,
                optimisticTurn: undefined,
                failedAction: undefined,
              },
            },
          };
        });
        return true;
      } catch (error) {
        set((state) => ({
          operations: {
            ...state.operations,
            [session.key]: {
              ...operation(state, session.key),
              pending: false,
              error: sanitizeError(error),
              optimisticTurn: undefined,
              draft: operation(state, session.key).draft || draftAtSend || request.text || '',
            },
          },
        }));
        return false;
      }
    };

    const finishChat = async (api: ApplicationAPI, session: QuickChatSession, kind: 'remove' | 'fold' | 'fork'): Promise<boolean> => {
      const current = get().operations[session.key];
      const key = getQuickChatTaskKey(session.baseDir, session.taskId);
      const chat = (get().chatsByTask[key] ?? []).find((item) => item.id === session.chatId);
      if (current?.pending || !session.chatId || !chat || (kind !== 'remove' && !chat.turns.some((turn) => turn.role === 'assistant'))) {
        return false;
      }
      set((state) => ({
        operations: {
          ...state.operations,
          [session.key]: {
            ...operation(state, session.key),
            pending: true,
            error: undefined,
            request: undefined,
            draftAtRequest: undefined,
            failedAction: undefined,
          },
        },
      }));
      try {
        await (kind === 'fold'
          ? api.foldQuickChat(session.baseDir, session.taskId, session.chatId)
          : kind === 'fork'
            ? api.forkQuickChat(session.baseDir, session.taskId, session.chatId)
            : api.deleteQuickChat(session.baseDir, session.taskId, session.chatId));
        set((state) => ({
          chatsByTask: { ...state.chatsByTask, [key]: (state.chatsByTask[key] ?? []).filter((item) => item.id !== session.chatId) },
          openSession: state.openSession?.key === session.key ? null : state.openSession,
          sessions: Object.fromEntries(
            Object.entries(state.sessions).filter(
              ([sessionKey, item]) =>
                sessionKey !== session.key && !(item.baseDir === session.baseDir && item.taskId === session.taskId && item.chatId === session.chatId),
            ),
          ),
          operations: Object.fromEntries(
            Object.entries(state.operations).filter(
              ([operationKey]) =>
                operationKey !== session.key &&
                !(
                  state.sessions[operationKey]?.baseDir === session.baseDir &&
                  state.sessions[operationKey]?.taskId === session.taskId &&
                  state.sessions[operationKey]?.chatId === session.chatId
                ),
            ),
          ),
        }));
        return true;
      } catch (error) {
        set((state) => ({
          operations: {
            ...state.operations,
            [session.key]: { ...operation(state, session.key), pending: false, error: sanitizeError(error), failedAction: kind },
          },
        }));
        return false;
      }
    };

    return {
      chatsByTask: {},
      loadState: {},
      loadErrors: {},
      sessions: {},
      openSession: null,
      operations: {},
      actions: {
        load: async (api, baseDir, taskId) => {
          const key = getQuickChatTaskKey(baseDir, taskId);
          const current = get();
          if (current.loadState[key]) {
            return;
          }
          set((state) => ({ loadState: { ...state.loadState, [key]: 'loading' }, loadErrors: { ...state.loadErrors, [key]: undefined } }));
          try {
            const chats = await api.listQuickChats(baseDir, taskId);
            set((state) => {
              const existing = state.chatsByTask[key] ?? [];
              const merged = [...chats.filter((chat) => !existing.some((item) => item.id === chat.id)), ...existing];
              return { chatsByTask: { ...state.chatsByTask, [key]: merged }, loadState: { ...state.loadState, [key]: 'loaded' } };
            });
          } catch (error) {
            set((state) => {
              const loadState = { ...state.loadState };
              delete loadState[key];
              return { loadState, loadErrors: { ...state.loadErrors, [key]: sanitizeError(error) } };
            });
          }
        },
        startExplanation: (_api, baseDir, taskId, messageId, anchor) => {
          showQuickChat();
          const session = { key: uniqueKey(), baseDir, taskId, messageId, anchor };
          set((state) => ({
            sessions: { ...state.sessions, [session.key]: session },
            openSession: session,
            operations: { ...state.operations, [session.key]: { pending: false, draft: '' } },
          }));
        },
        startGeneral: (baseDir, taskId, messageId) => {
          showQuickChat();
          const found = Object.values(get().sessions).find(
            (session) => session.baseDir === baseDir && session.taskId === taskId && session.messageId === messageId && !session.anchor && !session.chatId,
          );
          const session = found ?? { key: uniqueKey(), baseDir, taskId, messageId };
          set((state) => ({
            sessions: { ...state.sessions, [session.key]: session },
            openSession: session,
            operations: { ...state.operations, [session.key]: operation(state, session.key) },
          }));
        },
        openChat: (baseDir, taskId, chat) => {
          showQuickChat();
          const found = Object.values(get().sessions).find((session) => session.baseDir === baseDir && session.taskId === taskId && session.chatId === chat.id);
          const session = found ?? {
            key: `${getQuickChatTaskKey(baseDir, taskId)}:${chat.id}`,
            baseDir,
            taskId,
            messageId: chat.messageId,
            chatId: chat.id,
            anchor: chat.anchor,
          };
          set((state) => ({
            sessions: { ...state.sessions, [session.key]: session },
            openSession: session,
            operations: { ...state.operations, [session.key]: operation(state, session.key) },
          }));
        },
        resumeSession: (sessionKey) => {
          const session = get().sessions[sessionKey];
          if (!session) {
            return;
          }
          showQuickChat();
          set({ openSession: session });
        },
        close: () =>
          set((state) => {
            const session = state.openSession;
            if (!session) {
              return { openSession: null };
            }
            // Passages never sent are discarded, including ones left in other tabs.
            const discarded = Object.values(state.sessions)
              .filter((item) => {
                const current = operation(state, item.key);
                return (
                  item.baseDir === session.baseDir && item.taskId === session.taskId && !!item.anchor && !item.chatId && !current.request && !current.pending
                );
              })
              .map((item) => item.key);
            if (!discarded.length) {
              return { openSession: null };
            }
            const sessions = { ...state.sessions };
            const operations = { ...state.operations };
            discarded.forEach((key) => {
              delete sessions[key];
              delete operations[key];
            });
            return { openSession: null, sessions, operations };
          }),
        setDraft: (key, text) => set((state) => ({ operations: { ...state.operations, [key]: { ...operation(state, key), draft: text } } })),
        send: async (api, session, text) => {
          const current = get().operations[session.key];
          const value = (text ?? current?.draft ?? '').trim();
          const draftAtSend = current?.draft ?? '';
          if (!value && (session.chatId || !session.anchor)) {
            return false;
          }
          const request: QuickChatSendRequest = session.chatId
            ? { chatId: session.chatId, messageId: session.messageId, text: value }
            : session.anchor
              ? value
                ? { messageId: session.messageId, anchor: session.anchor, text: value }
                : { messageId: session.messageId, anchor: session.anchor }
              : { messageId: session.messageId, text: value };
          return sendRequest(api, session, request, draftAtSend);
        },
        retry: async (api, session) => {
          const current = get().operations[session.key];
          const request = current?.request;
          if (request) {
            const draftBeforeRetry = current?.draft ?? '';
            const result = await sendRequest(api, session, request, current?.draftAtRequest ?? '');
            const after = get().operations[session.key];
            if (result && draftBeforeRetry && draftBeforeRetry !== request.text && !after?.draft) {
              get().actions.setDraft(session.key, draftBeforeRetry);
            }
            return result;
          }
          return current?.failedAction === 'fold'
            ? get().actions.fold(api, session)
            : current?.failedAction === 'fork'
              ? get().actions.fork(api, session)
              : current?.failedAction === 'remove'
                ? get().actions.remove(api, session)
                : false;
        },
        fold: (api, session) => finishChat(api, session, 'fold'),
        fork: (api, session) => finishChat(api, session, 'fork'),
        remove: (api, session) => finishChat(api, session, 'remove'),
      },
    };
  }),
  shallow,
);

export const useQuickChatStore = store;

export const showQuickChat = (): void => {
  useTaskNavigationStore.setState({ topicMapOpen: false, quickSwitcherOpen: false, globalSearchOpen: false });
  if (useCommandPaletteStore.getState().isOpen) {
    useCommandPaletteStore.getState().closePalette();
  }
};
