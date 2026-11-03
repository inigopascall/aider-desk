import { useEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { createPortal } from 'react-dom';
import { MdOutlineChatBubbleOutline } from 'react-icons/md';
import { useTranslation } from 'react-i18next';

import { useQuickChat } from './context';

import { useClickOutside } from '@/hooks/useClickOutside';
import { getQuickChatTaskKey, useQuickChatStore } from '@/stores/quickChatStore';

export const QuickChatButton = ({ messageId }: { messageId: string }) => {
  const context = useQuickChat();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ bottom: 0, right: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const chats = useQuickChatStore((state) => (context ? (state.chatsByTask[getQuickChatTaskKey(context.baseDir, context.taskId)] ?? []) : []));
  const taskChats = useMemo(() => chats.filter((chat) => chat.messageId === messageId), [chats, messageId]);
  const sessions = useQuickChatStore((state) => Object.values(state.sessions));
  const operations = useQuickChatStore((state) => state.operations);
  const recoverableSessions = useMemo(
    () =>
      sessions.filter(
        (session) =>
          session.baseDir === context?.baseDir &&
          session.taskId === context?.taskId &&
          session.messageId === messageId &&
          !session.chatId &&
          session.anchor &&
          (() => {
            const op = operations[session.key];
            return !!(op?.request || op?.pending);
          })(),
      ),
    [context, messageId, operations, sessions],
  );
  const actions = useQuickChatStore((state) => state.actions);
  const close = () => setOpen(false);
  useClickOutside([buttonRef, menuRef], close, open);
  useEffect(() => {
    if (!open) {
      return;
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open]);
  if (!context) {
    return null;
  }
  const startGeneral = () => {
    actions.startGeneral(context.baseDir, context.taskId, messageId);
    close();
  };
  const toggle = () => {
    if (open) {
      return close();
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    setPosition({
      bottom: Math.min(window.innerHeight - 8, Math.max(8, window.innerHeight - rect.top + 8)),
      right: Math.max(8, Math.min(window.innerWidth - Math.min(320, window.innerWidth - 16) - 8, window.innerWidth - rect.right)),
    });
    setOpen(true);
  };
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={t('quickChat.open')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={taskChats.length === 0 && recoverableSessions.length === 0 ? startGeneral : toggle}
        className={clsx(
          'inline-flex items-center gap-1 transition-colors',
          taskChats.length > 0 ? 'text-warning-light hover:text-warning-light' : 'text-text-dark hover:text-text-primary',
        )}
      >
        <MdOutlineChatBubbleOutline className="h-4 w-4" />
        {taskChats.length > 0 && <span className="text-2xs">{taskChats.length}</span>}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className="fixed z-50 max-h-64 overflow-auto scrollbar-thin scrollbar-track-bg-primary-light scrollbar-thumb-bg-tertiary hover:scrollbar-thumb-bg-fourth bg-bg-secondary-light text-text-primary text-xs"
            style={{ bottom: position.bottom, right: position.right, width: 'min(320px, calc(100vw - 16px))' }}
          >
            {recoverableSessions.map((session) => (
              <button
                key={session.key}
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-1 p-2 text-left text-text-muted hover:text-text-primary hover:bg-bg-tertiary"
                onClick={() => {
                  actions.resumeSession(session.key);
                  close();
                }}
              >
                {session.anchor?.text?.slice(0, 80)}
              </button>
            ))}
            {taskChats.map((chat) => (
              <button
                key={chat.id}
                type="button"
                role="menuitem"
                className="flex w-full gap-1 p-2 text-left hover:bg-bg-tertiary"
                onClick={() => {
                  actions.openChat(context.baseDir, context.taskId, chat);
                  close();
                }}
              >
                <span>{chat.anchor?.text?.slice(0, 80) || t('quickChat.general')}</span>
                <span>{new Date(chat.createdAt).toLocaleString()}</span>
              </button>
            ))}
            <button type="button" role="menuitem" className="flex w-full gap-1 p-2 text-left hover:bg-bg-tertiary" onClick={startGeneral}>
              {t('quickChat.newChat')}
            </button>
          </div>,
          document.body,
        )}
    </>
  );
};
