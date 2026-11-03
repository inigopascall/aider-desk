import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FocusTrap } from 'focus-trap-react';
import { useTranslation } from 'react-i18next';

import { QuickChatMarkdown } from './QuickChatMarkdown';
import { QuickChatPassage } from './QuickChatPassage';

import type { QuickChat, QuickChatTurn } from '@common/types';

import { useApi } from '@/contexts/ApiContext';
import { useQuickChatStore, QuickChatSession } from '@/stores/quickChatStore';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';

type Props = { session: QuickChatSession; chat?: QuickChat; operation?: { pending: boolean; error?: string; draft: string } };

export const QuickChatPanel = ({ session, chat, operation }: Props) => {
  const { t } = useTranslation();
  const api = useApi();
  const ref = useRef<HTMLTextAreaElement>(null);
  const turnsRef = useRef<HTMLDivElement>(null);
  const actions = useQuickChatStore((state) => state.actions);
  const [confirm, setConfirm] = useState(false);
  const pending = operation?.pending ?? false;
  const turns = chat?.turns ?? [];
  const assistant = [...turns].reverse().find((turn) => turn.role === 'assistant');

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
        setConfirm(false);
      } else {
        actions.close();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [confirm, actions]);

  const send = () => {
    const text = operation?.draft.trim();
    if (text && !pending) {
      void actions.send(api, session, text);
    }
  };
  const body = (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 text-text-primary backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('quickChat.title')}
        className="flex h-[80vh] max-h-[80vh] w-[640px] max-w-[94vw] flex-col rounded-xl border border-bg-tertiary-strong bg-bg-secondary-light-strongest shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-bg-tertiary-strong px-4 py-3">
          <h2 className="font-medium">
            {t('quickChat.title')}
            {assistant?.model ? ` · ${assistant.model}` : ''}
          </h2>
          <div className="flex gap-2">
            <button type="button" disabled={!session.chatId || pending} onClick={() => setConfirm(true)}>
              {t('quickChat.delete')}
            </button>
            <button type="button" onClick={actions.close}>
              {t('quickChat.close')}
            </button>
          </div>
        </header>
        <div ref={turnsRef} className="flex-1 space-y-3 overflow-y-auto p-4">
          {(chat?.anchor || session.anchor) && <QuickChatPassage text={(chat?.anchor || session.anchor)!.text} />}
          {turns.map((turn: QuickChatTurn) => (
            <div key={turn.id} className={turn.role === 'user' ? 'whitespace-pre-wrap' : ''}>
              {turn.kind === 'explain' ? t('quickChat.explain') : turn.role === 'assistant' ? <QuickChatMarkdown content={turn.content} /> : turn.content}
              {turn.truncated && <div className="text-xs text-text-muted">{t('quickChat.truncated')}</div>}
            </div>
          ))}
          {pending && <div role="status">{t('quickChat.thinking')}</div>}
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
            className="min-h-16 flex-1 resize-none border border-border-dark-light bg-bg-primary p-2 text-text-primary"
          />
          <button type="button" disabled={pending || !operation?.draft.trim()} onClick={send}>
            {t('quickChat.send')}
          </button>
        </div>
      </div>
    </div>
  );
  return createPortal(
    <>
      {!confirm && (
        <FocusTrap focusTrapOptions={{ fallbackFocus: () => ref.current!, returnFocusOnDeactivate: true, escapeDeactivates: false, allowOutsideClick: true }}>
          {body}
        </FocusTrap>
      )}
      {confirm && (
        <ConfirmDialog
          title={t('quickChat.deleteTitle')}
          onConfirm={() => {
            void actions.remove(api, session).then(() => setConfirm(false));
          }}
          onCancel={() => setConfirm(false)}
          confirmButtonText={t('common.confirm')}
          cancelButtonText={t('common.cancel')}
        >
          {t('quickChat.deleteConfirm')}
        </ConfirmDialog>
      )}
    </>,
    document.body,
  );
};
