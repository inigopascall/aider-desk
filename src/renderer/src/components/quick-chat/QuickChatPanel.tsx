import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import { FocusTrap } from 'focus-trap-react';
import { useTranslation } from 'react-i18next';
import { MdClose, MdDeleteOutline, MdSend, MdMergeType, MdCallSplit, MdSettings } from 'react-icons/md';
import { FaRegUser } from 'react-icons/fa';

import { QuickChatTurnMessage } from './QuickChatTurnMessage';
import { QuickChatPassage } from './QuickChatPassage';
import { QuickChatIconButton } from './QuickChatIconButton';
import { getQuickChatTitle, numberQuickChats } from './chat-labels';

import type { QuickChat, QuickChatTurn } from '@common/types';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Tooltip } from '@/components/ui/Tooltip';
import { useApi } from '@/contexts/ApiContext';
import { getQuickChatTaskKey, useQuickChatStore, type QuickChatOperation, QuickChatSession } from '@/stores/quickChatStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useResponsive } from '@/hooks/useResponsive';
import { appendQuoteToDraft } from '@/utils/quote-text';
import { openSettingsPage } from '@/stores/settingsNavigationStore';

type Props = { session: QuickChatSession; chat?: QuickChat; operation?: QuickChatOperation };

export const QuickChatPanel = ({ session, chat, operation }: Props) => {
  const { t } = useTranslation();
  const api = useApi();
  const ref = useRef<HTMLTextAreaElement>(null);
  const turnsRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
  const actions = useQuickChatStore((state) => state.actions);
  const quoteSelection = (text: string) => {
    const currentDraft = useQuickChatStore.getState().operations[session.key]?.draft ?? '';
    actions.setDraft(session.key, appendQuoteToDraft(currentDraft, text));
    requestAnimationFrame(() => {
      ref.current?.focus();
      const end = ref.current?.value.length ?? 0;
      ref.current?.setSelectionRange(end, end);
    });
  };
  const [confirm, setConfirm] = useState<null | 'delete' | 'fold' | 'fork'>(null);
  const submitOnEnter = useSettingsStore((state) => state.settings?.promptBehavior.submitOnEnter ?? false);
  const { isMobile } = useResponsive();
  const pending = operation?.pending ?? false;
  const turns = [...(chat?.turns ?? []), ...(operation?.optimisticTurn ? [operation.optimisticTurn] : [])];
  const assistant = [...turns].reverse().find((turn) => turn.role === 'assistant');
  const pendingInitial = !session.chatId && !!session.anchor && !pending && !operation?.request;
  const taskChats = useQuickChatStore((state) => state.chatsByTask[getQuickChatTaskKey(session.baseDir, session.taskId)] ?? []);
  const sessions = useQuickChatStore((state) => state.sessions);
  // Tabs cover this reply only: its saved chats in creation order, then its passages not sent yet.
  const messageChats = taskChats.filter((item) => item.messageId === session.messageId);
  const chatNumbers = numberQuickChats(messageChats);
  const orderedChats = [...messageChats].sort((left, right) => (chatNumbers.get(left.id) ?? 0) - (chatNumbers.get(right.id) ?? 0));
  const unsentSessions = Object.values(sessions).filter(
    (item) =>
      item.baseDir === session.baseDir &&
      item.taskId === session.taskId &&
      item.messageId === session.messageId &&
      !item.chatId &&
      (!!item.anchor || item.key === session.key),
  );
  const truncateTitle = (title: string) => `${title.slice(0, 120)}${title.length > 120 ? '…' : ''}`;

  useEffect(() => {
    if (!confirm) {
      ref.current?.focus();
    }
  }, [confirm]);

  useEffect(() => {
    turnsRef.current?.scrollTo?.(0, turnsRef.current.scrollHeight);
  }, [turns.length, pending]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      if (confirm) {
        setConfirm(null);
      } else {
        actions.close();
      }
    };

    document.addEventListener('keydown', onKey, true);

    return () => document.removeEventListener('keydown', onKey, true);
  }, [confirm, actions]);

  const send = (text = operation?.draft.trim() ?? '') => {
    if ((!text && !pendingInitial) || pending) {
      return;
    }

    void actions.send(api, session, text);
  };

  const confirmAction = () => {
    const promise = confirm === 'delete' ? actions.remove(api, session) : confirm === 'fork' ? actions.fork(api, session) : actions.fold(api, session);
    void promise.then(() => setConfirm(null));
  };

  const body = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 text-text-primary backdrop-blur-sm"
      onMouseDown={(event) => {
        backdropMouseDownRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const onBackdrop = event.target === event.currentTarget;
        if (onBackdrop && backdropMouseDownRef.current) {
          actions.close();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('quickChat.title')}
        className="flex h-[80vh] max-h-[80vh] w-[calc(1109px_+_2.42rem)] max-w-[94vw] flex-col rounded-xl border border-bg-tertiary-strong bg-bg-secondary-light-strongest shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-bg-tertiary-strong px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="font-medium">
              {t('quickChat.title')}
              {assistant?.model ? ` · ${assistant.model}` : ''}
            </h2>
            <QuickChatIconButton
              label={t('quickChat.settings')}
              onClick={() => {
                actions.close();
                openSettingsPage('tasks', { sectionId: 'quick-chat' });
              }}
              icon={<MdSettings className="h-4 w-4" />}
            />
          </div>
          <div className="flex gap-2">
            <QuickChatIconButton
              label={t('quickChat.delete')}
              disabled={!session.chatId || pending}
              onClick={() => setConfirm('delete')}
              icon={<MdDeleteOutline className="h-4 w-4" />}
            />
            <QuickChatIconButton
              label={t('quickChat.fork')}
              disabled={!session.chatId || pending || !assistant}
              onClick={() => setConfirm('fork')}
              icon={<MdCallSplit className="h-4 w-4" />}
            />
            <QuickChatIconButton
              label={t('quickChat.fold')}
              disabled={!session.chatId || pending || !assistant}
              onClick={() => setConfirm('fold')}
              icon={<MdMergeType className="h-4 w-4" />}
            />
            <QuickChatIconButton label={t('quickChat.close')} onClick={actions.close} icon={<MdClose className="h-4 w-4" />} />
          </div>
        </header>
        <div role="tablist" aria-label={t('quickChat.tabs')} className="flex items-center gap-1 overflow-x-auto border-b border-bg-tertiary-strong px-4 py-1.5">
          {orderedChats.map((chatItem) => {
            const selected = chatItem.id === session.chatId;
            return (
              <Tooltip key={chatItem.id} content={truncateTitle(getQuickChatTitle(chatItem))}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={clsx(
                    'min-w-6 h-6 rounded px-1.5 text-2xs',
                    selected
                      ? 'bg-bg-tertiary font-semibold text-[color:var(--quick-chat-highlight)]'
                      : 'text-text-muted hover:bg-bg-tertiary hover:text-text-primary',
                  )}
                  onClick={() => {
                    if (!selected) {
                      actions.openChat(session.baseDir, session.taskId, chatItem);
                    }
                  }}
                >
                  {chatNumbers.get(chatItem.id)}
                </button>
              </Tooltip>
            );
          })}
          {unsentSessions.map((item, index) => {
            const selected = item.key === session.key;
            return (
              <Tooltip key={item.key} content={truncateTitle(item.anchor?.text.replace(/\s+/g, ' ').trim() || t('quickChat.unsent'))}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={clsx(
                    'min-w-6 h-6 rounded border border-dashed border-border-default px-1.5 text-2xs',
                    selected
                      ? 'bg-bg-tertiary font-semibold text-[color:var(--quick-chat-highlight)]'
                      : 'text-text-muted hover:bg-bg-tertiary hover:text-text-primary',
                  )}
                  onClick={() => {
                    if (!selected) {
                      actions.resumeSession(item.key);
                    }
                  }}
                >
                  {messageChats.length + index + 1}
                </button>
              </Tooltip>
            );
          })}
        </div>
        <div
          ref={turnsRef}
          className="flex-1 space-y-3 overflow-y-auto scrollbar-thin scrollbar-track-bg-primary-light scrollbar-thumb-bg-tertiary hover:scrollbar-thumb-bg-fourth p-4 text-xs"
        >
          {(chat?.anchor || session.anchor) && <QuickChatPassage text={(chat?.anchor || session.anchor)!.text} />}
          {pendingInitial && (
            <button type="button" onClick={() => send('')}>
              {t('quickChat.explain')}
            </button>
          )}
          {turns.map((turn: QuickChatTurn, index) => {
            const explain = turn.role === 'assistant' && turns[index - 1]?.role === 'user' && turns[index - 1]?.kind === 'explain';

            return <QuickChatTurnMessage key={turn.id} turn={turn} explain={explain} onQuoteSelection={quoteSelection} />;
          })}
          {pending && <QuickChatTurnMessage thinking />}

          {operation?.error && (
            <div role="alert">
              {operation.error}
              <button type="button" onClick={() => void actions.retry(api, session)}>
                {t('quickChat.retry')}
              </button>
            </div>
          )}
        </div>
        <div className="flex items-start gap-2 p-4">
          <div className="mt-[3px] shrink-0">
            <FaRegUser className="h-3.5 w-3.5 text-text-tertiary" />
          </div>
          <div className="relative min-w-0 flex-1 rounded-md bg-bg-secondary">
            <textarea
              ref={ref}
              aria-label={t('quickChat.input')}
              value={operation?.draft ?? ''}
              placeholder={t('quickChat.placeholder')}
              onChange={(e) => actions.setDraft(session.key, e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.altKey || e.metaKey) {
                  return;
                }

                if (isMobile) {
                  return;
                }

                if (e.ctrlKey) {
                  e.preventDefault();
                  if (e.shiftKey || !submitOnEnter) {
                    send();
                    return;
                  }

                  const value = e.currentTarget.value;
                  const start = e.currentTarget.selectionStart;
                  const end = e.currentTarget.selectionEnd;
                  const nextValue = `${value.slice(0, start)}\n${value.slice(end)}`;
                  actions.setDraft(session.key, nextValue);
                  requestAnimationFrame(() => {
                    ref.current?.focus();
                    ref.current?.setSelectionRange(start + 1, start + 1);
                  });
                  return;
                }

                if (!e.shiftKey && submitOnEnter) {
                  e.preventDefault();
                  send();
                }
              }}
              className="block w-full min-h-16 resize-none !border-0 bg-transparent p-2 pr-10 text-xs placeholder:text-xs text-text-primary focus:!outline-none focus:!ring-0 focus:!shadow-none focus:!border-0 scrollbar-thin scrollbar-track-bg-primary-light scrollbar-thumb-bg-tertiary hover:scrollbar-thumb-bg-fourth"
            />
            <div className="absolute right-2 top-1.5">
              {!!operation?.draft.trim() && (
                <QuickChatIconButton label={t('quickChat.send')} disabled={pending} onClick={() => send()} icon={<MdSend className="h-4 w-4" />} />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(
    <>
      {!confirm && (
        <FocusTrap
          focusTrapOptions={{
            fallbackFocus: () => ref.current!,
            returnFocusOnDeactivate: true,
            escapeDeactivates: false,
            allowOutsideClick: true,
          }}
        >
          {body}
        </FocusTrap>
      )}
      {confirm && (
        <ConfirmDialog
          title={t(confirm === 'delete' ? 'quickChat.deleteTitle' : confirm === 'fork' ? 'quickChat.forkTitle' : 'quickChat.foldTitle')}
          onConfirm={confirmAction}
          onCancel={() => setConfirm(null)}
          confirmButtonText={t(confirm === 'delete' ? 'common.confirm' : confirm === 'fork' ? 'quickChat.fork' : 'quickChat.fold')}
          cancelButtonText={t('common.cancel')}
        >
          {t(confirm === 'delete' ? 'quickChat.deleteConfirm' : confirm === 'fork' ? 'quickChat.forkConfirm' : 'quickChat.foldConfirm')}
        </ConfirmDialog>
      )}
    </>,
    document.body,
  );
};
