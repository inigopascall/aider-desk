import { clsx } from 'clsx';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FaRegUser } from 'react-icons/fa';
import { RiRobot2Line } from 'react-icons/ri';

import { QuickChatMarkdown } from './QuickChatMarkdown';

import type { QuickChatTurn } from '@common/types';

import { useMessageSelection } from '@/hooks/useMessageSelection';

type Props = {
  turn?: QuickChatTurn;
  explain?: boolean;
  thinking?: boolean;
  onQuoteSelection?: (text: string) => void;
};

export const QuickChatTurnMessage = ({ turn, explain = false, thinking = false, onQuoteSelection }: Props) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const selectable = !!turn && turn.role === 'assistant' && !thinking && turn.kind !== 'explain';
  const { selectionMode, onMouseDown } = useMessageSelection({ contentRef, onQuote: selectable ? onQuoteSelection : undefined });
  const { t } = useTranslation();
  const role = turn?.role ?? 'assistant';

  return (
    <div className="flex items-start gap-2" data-quick-chat-turn={role} role={thinking ? 'status' : undefined}>
      <div className={clsx('shrink-0', role === 'user' ? 'mt-[3px]' : 'mt-[1px]')}>
        {role === 'user' ? <FaRegUser className="h-3.5 w-3.5 text-text-tertiary" /> : <RiRobot2Line className="h-4 w-4 text-text-muted" />}
      </div>
      <div
        data-quick-chat-turn-box
        className={clsx(
          'min-w-0 flex-1 rounded-md border border-border-dark-light bg-bg-secondary p-2',
          explain && 'text-warning-light [&_p]:text-sm [&_li]:text-sm',
        )}
      >
        {thinking ? (
          <span>{t('quickChat.thinking')}</span>
        ) : turn?.kind === 'explain' ? (
          <span>{t('quickChat.explain')}</span>
        ) : turn ? (
          <div ref={contentRef} onMouseDown={onMouseDown} className={clsx(selectionMode && 'quote-selection-source')}>
            <QuickChatMarkdown content={turn.content} />
          </div>
        ) : null}
        {turn?.truncated && <div className="text-xs text-text-muted">{t('quickChat.truncated')}</div>}
      </div>
    </div>
  );
};
