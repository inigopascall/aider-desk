import { ipcMain } from 'electron';

import { requireQuickChatManager } from './instance';

import type { QuickChatSendRequest } from '@common/types';

export const setupQuickChatIpcHandlers = (): void => {
  ipcMain.handle('quick-chat-list', (_event, baseDir: string, taskId: string) => requireQuickChatManager().list(baseDir, taskId));

  ipcMain.handle('quick-chat-send', (_event, baseDir: string, taskId: string, request: QuickChatSendRequest) =>
    requireQuickChatManager().send(baseDir, taskId, request),
  );

  ipcMain.handle('quick-chat-delete', (_event, baseDir: string, taskId: string, chatId: string) => requireQuickChatManager().delete(baseDir, taskId, chatId));

  ipcMain.handle('quick-chat-fold', (_event, baseDir: string, taskId: string, chatId: string) => requireQuickChatManager().fold(baseDir, taskId, chatId));

  ipcMain.handle('quick-chat-fork', (_event, baseDir: string, taskId: string, chatId: string) => requireQuickChatManager().fork(baseDir, taskId, chatId));
};

export default setupQuickChatIpcHandlers;
