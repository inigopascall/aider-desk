import { createContext, useContext } from 'react';

import type { ApplicationAPI } from '@common/api';

export type QuickChatContextValue = { baseDir: string; taskId: string; api: ApplicationAPI };
// Stable task/API dependency injection; mutable state lives in Zustand.
// eslint-disable-next-line no-restricted-syntax
export const QuickChatContext = createContext<QuickChatContextValue | null>(null);
export const useQuickChat = () => useContext(QuickChatContext);

export default QuickChatContext;
