import { useContext, type MouseEvent, type ReactNode } from 'react';

import { QuickChatMarkContext } from './mark-context';
import './quick-chat.css';

type Props = {
  children?: ReactNode;
  'data-chat-id'?: string;
  'data-code-mark'?: string;
  'data-chat-number'?: string;
  node?: unknown;
};

export const QuickChatMark = ({ children, 'data-chat-id': chatId, 'data-code-mark': codeMark, 'data-chat-number': chatNumber }: Props) => {
  const context = useContext(QuickChatMarkContext);
  const Tag = codeMark === 'true' ? 'span' : 'mark';
  const handlePointerEnter = () => {
    if (chatId) {
      context?.setHovered(chatId);
    }
  };
  const handlePointerLeave = () => {
    if (chatId) {
      context?.setHovered(null);
    }
  };
  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (chatId) {
      context?.open(chatId, event);
    }
  };
  if (chatNumber !== undefined) {
    return (
      <span
        className="quick-chat-number"
        data-number={chatNumber}
        data-hovered={chatId && context?.hovered === chatId ? 'true' : undefined}
        aria-hidden="true"
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onClick={handleClick}
      />
    );
  }
  return (
    <Tag
      className={codeMark === 'true' ? 'quick-chat-code-mark' : 'quick-chat-mark'}
      data-chat-id={chatId}
      data-pending={chatId && context?.pending.has(chatId) ? 'true' : undefined}
      data-hovered={chatId && context?.hovered === chatId ? 'true' : undefined}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
    >
      {children}
    </Tag>
  );
};
