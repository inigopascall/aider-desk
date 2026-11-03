import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FocusTrap } from 'focus-trap-react';
import { useTranslation } from 'react-i18next';
import { MdClose, MdDeleteOutline, MdSend, MdMergeType, MdCallSplit } from 'react-icons/md';

import { QuickChatTurnMessage } from './QuickChatTurnMessage';
import { QuickChatPassage } from './QuickChatPassage';
import { QuickChatIconButton } from './QuickChatIconButton';

import type { QuickChat, QuickChatTurn } from '@common/types';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useApi } from '@/contexts/ApiContext';
import { useQuickChatStore, type QuickChatOperation, QuickChatSession } from '@/stores/quickChatStore';

type Props = { session: QuickChatSession; chat?: QuickChat; operation?: QuickChatOperation };

export const QuickChatPanel = ({ session, chat, operation }: Props) => {
  const { t } = useTranslation();
  const api = useApi();
  const ref = useRef<HTMLTextAreaElement>(null);
  const turnsRef = useRef<HTMLDivElement>(null);
  const actions = useQuickChatStore((state) => state.actions);
  const [confirm, setConfirm] = useState<null | 'delete' | 'fold' | 'fork'>(null);
  const pending = operation?.pending ?? false;
  const turns = [...(chat?.turns ?? []), ...(operation?.optimisticTurn ? [operation.optimisticTurn] : [])];
  const assistant = [...turns].reverse().find((turn) => turn.role === 'assistant');
  const pendingInitial = !session.chatId && !!session.anchor && !pending && !operation?.request;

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
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 text-text-primary backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('quickChat.title')}
        className="flex h-[80vh] max-h-[80vh] w-[calc(1109px_+_2.42rem)] max-w-[94vw] flex-col rounded-xl border border-bg-tertiary-strong bg-bg-secondary-light-strongest shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-bg-tertiary-strong px-4 py-3">
          <h2 className="font-medium">
            {t('quickChat.title')}
            {assistant?.model ? ` · ${assistant.model}` : ''}
          </h2>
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

            return <QuickChatTurnMessage key={turn.id} turn={turn} explain={explain} />;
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
        <div className="flex gap-2 border-t border-bg-tertiary-strong p-3">
          <textarea
            ref={ref}
            aria-label={t('quickChat.input')}
            value={operation?.draft ?? ''}
            placeholder={t('quickChat.placeholder')}
            onChange={(e) => actions.setDraft(session.key, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            className="min-h-16 flex-1 resize-none border border-border-dark-light bg-bg-primary p-2 text-xs placeholder:text-xs text-text-primary scrollbar-thin scrollbar-track-bg-primary-light scrollbar-thumb-bg-tertiary hover:scrollbar-thumb-bg-fourth"
          />
          <QuickChatIconButton
            label={t('quickChat.send')}
            disabled={pending || (!pendingInitial && !operation?.draft.trim())}
            onClick={() => send()}
            icon={<MdSend className="h-4 w-4" />}
          />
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
