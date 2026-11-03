import type { QuickChatManager } from './quick-chat-manager';

let quickChatManager: QuickChatManager | null = null;

export const setQuickChatManager = (instance: QuickChatManager | null): void => {
  quickChatManager = instance;
};

export const getQuickChatManager = (): QuickChatManager | null => {
  return quickChatManager;
};

export const requireQuickChatManager = (): QuickChatManager => {
  if (quickChatManager === null) {
    throw new Error('Quick chat is not initialised');
  }

  return quickChatManager;
};
