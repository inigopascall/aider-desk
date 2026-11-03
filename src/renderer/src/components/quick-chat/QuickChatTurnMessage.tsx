import { clsx } from 'clsx';
import { useTranslation } from 'react-i18next';
import { FaRegUser } from 'react-icons/fa';
import { RiRobot2Line } from 'react-icons/ri';

import { QuickChatMarkdown } from './QuickChatMarkdown';

import type { QuickChatTurn } from '@common/types';

type Props = {
  turn?: QuickChatTurn;
  explain?: boolean;
  thinking?: boolean;
};

export const QuickChatTurnMessage = ({ turn, explain = false, thinking = false }: Props) => {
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
          <QuickChatMarkdown content={turn.content} />
        ) : null}
        {turn?.truncated && <div className="text-xs text-text-muted">{t('quickChat.truncated')}</div>}
      </div>
    </div>
  );
};
