import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';

import { QuickChatMark } from './QuickChatMark';
import { splitMarkedText, type MarkRange } from './marks';

export const markCodeNodes = (nodes: ReactNode, ranges: MarkRange[]): ReactNode => {
  if (!ranges.length) {
    return nodes;
  }
  let offset = 0;
  const visit = (value: ReactNode): ReactNode => {
    if (Array.isArray(value)) {
      return Children.map(value, visit);
    }
    if (typeof value === 'string' || typeof value === 'number') {
      const text = String(value);
      const parts = splitMarkedText(text, ranges, offset);
      offset += text.replace(/\s/g, '').length;
      return parts.map((part, index) =>
        part.chatId ? (
          <>
            <QuickChatMark key={index} data-chat-id={part.chatId} data-code-mark="true">
              {part.text}
            </QuickChatMark>
            {part.number !== undefined && <QuickChatMark key={`${index}-number`} data-chat-id={part.chatId} data-chat-number={String(part.number)} />}
          </>
        ) : (
          part.text
        ),
      );
    }
    if (!isValidElement(value)) {
      return value;
    }
    const element = value as ReactElement<{ children?: ReactNode }>;
    return cloneElement(element, { children: visit(element.props.children) });
  };
  return visit(nodes);
};
