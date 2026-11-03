import { useQuickChat } from './context';
import { QuickChatPanel } from './QuickChatPanel';

import { useQuickChatStore } from '@/stores/quickChatStore';

export const QuickChatModal = ({ active }: { active: boolean }) => {
  const context = useQuickChat();
  const session = useQuickChatStore((state) => state.openSession);
  const chats = useQuickChatStore((state) => state.chatsByTask[context ? JSON.stringify([context.baseDir, context.taskId]) : ''] ?? []);
  const operations = useQuickChatStore((state) => state.operations);
  if (!active || !context || !session || session.baseDir !== context.baseDir || session.taskId !== context.taskId) {
    return null;
  }
  return <QuickChatPanel key={session.key} session={session} chat={chats.find((item) => item.id === session.chatId)} operation={operations[session.key]} />;
};
