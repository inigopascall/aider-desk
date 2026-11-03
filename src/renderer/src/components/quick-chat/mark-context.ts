import { createContext, type MouseEvent } from 'react';

export interface MarkContextValue {
  hovered: string | null;
  setHovered: (id: string | null) => void;
  open: (id: string, event: MouseEvent<HTMLElement>) => void;
}

// eslint-disable-next-line no-restricted-syntax
export const QuickChatMarkContext = createContext<MarkContextValue | null>(null);
