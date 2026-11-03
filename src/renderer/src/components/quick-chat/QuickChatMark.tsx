import { useContext, type MouseEvent, type ReactNode } from 'react';

import { QuickChatMarkContext } from './mark-context';

type Props = {
  children?: ReactNode;
  'data-chat-id'?: string;
  'data-code-mark'?: string;
  node?: unknown;
};

export const QuickChatMark = ({ children, 'data-chat-id': chatId, 'data-code-mark': codeMark }: Props) => {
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
  return (
    <Tag
      className={codeMark === 'true' ? 'quick-chat-code-mark' : 'quick-chat-mark'}
      data-chat-id={chatId}
      data-hovered={chatId && context?.hovered === chatId ? 'true' : undefined}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
    >
      {children}
    </Tag>
  );
};
