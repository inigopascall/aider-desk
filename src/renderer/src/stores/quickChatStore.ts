import { createWithEqualityFn } from 'zustand/traditional';
import { devtools } from 'zustand/middleware';
import { shallow } from 'zustand/vanilla/shallow';

import { useTaskNavigationStore } from './taskNavigationStore';
import { useCommandPaletteStore } from './commandPaletteStore';

import type { ApplicationAPI } from '@common/api';
import type { QuickChat, QuickChatAnchor, QuickChatSendRequest } from '@common/types';

export type QuickChatSession = {
  key: string;
  baseDir: string;
  taskId: string;
  messageId: string;
  chatId?: string;
  anchor?: QuickChatAnchor;
};

export const getQuickChatTaskKey = (baseDir: string, taskId: string): string => JSON.stringify([baseDir, taskId]);

type QuickChatOperation = {
  pending: boolean;
  error?: string;
  request?: QuickChatSendRequest;
  draft: string;
  draftAtRequest?: string;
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
    remove: (api: ApplicationAPI, session: QuickChatSession) => Promise<boolean>;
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
      set((state) => ({
        operations: {
          ...state.operations,
          [session.key]: { ...operation(state, session.key), pending: true, error: undefined, request, draftAtRequest: draftAtSend },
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
                draft: operation(state, session.key).draft === draftAtSend ? '' : operation(state, session.key).draft,
              },
            },
          };
        });
        return true;
      } catch (error) {
        set((state) => ({
          operations: { ...state.operations, [session.key]: { ...operation(state, session.key), pending: false, error: sanitizeError(error) } },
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
        startExplanation: (api, baseDir, taskId, messageId, anchor) => {
          showQuickChat();
          const session = { key: uniqueKey(), baseDir, taskId, messageId, anchor };
          set((state) => ({
            sessions: { ...state.sessions, [session.key]: session },
            openSession: session,
            operations: { ...state.operations, [session.key]: { pending: false, draft: '' } },
          }));
          void sendRequest(api, session, { messageId, anchor }, '');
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
        close: () => set({ openSession: null }),
        setDraft: (key, text) => set((state) => ({ operations: { ...state.operations, [key]: { ...operation(state, key), draft: text } } })),
        send: async (api, session, text) => {
          const current = get().operations[session.key];
          const value = text ?? current?.draft ?? '';
          const draftAtSend = current?.draft ?? '';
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
          const request = get().operations[session.key]?.request;
          return request
            ? sendRequest(api, session, request, get().operations[session.key]?.draftAtRequest ?? '')
            : session.chatId
              ? get().actions.remove(api, session)
              : false;
        },
        remove: async (api, session) => {
          const current = get().operations[session.key];
          if (current?.pending || !session.chatId) {
            return false;
          }
          set((state) => ({
            operations: {
              ...state.operations,
              [session.key]: { ...operation(state, session.key), pending: true, request: undefined, draftAtRequest: undefined, error: undefined },
            },
          }));
          try {
            await api.deleteQuickChat(session.baseDir, session.taskId, session.chatId);
            set((state) => {
              const key = getQuickChatTaskKey(session.baseDir, session.taskId);
              return {
                chatsByTask: { ...state.chatsByTask, [key]: (state.chatsByTask[key] ?? []).filter((chat) => chat.id !== session.chatId) },
                openSession: state.openSession?.key === session.key ? null : state.openSession,
                sessions: Object.fromEntries(Object.entries(state.sessions).filter(([key, item]) => key !== session.key && item.chatId !== session.chatId)),
                operations: Object.fromEntries(
                  Object.entries(state.operations).filter(([key]) => key !== session.key && state.sessions[key]?.chatId !== session.chatId),
                ),
              };
            });
            return true;
          } catch (error) {
            set((state) => ({
              operations: { ...state.operations, [session.key]: { ...operation(state, session.key), pending: false, error: sanitizeError(error) } },
            }));
            return false;
          }
        },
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
