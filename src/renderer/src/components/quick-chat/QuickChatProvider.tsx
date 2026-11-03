import { ReactNode, useEffect, useMemo } from 'react';

import { QuickChatContext } from './context';
import { QuickChatModal } from './QuickChatModal';

import { useApi } from '@/contexts/ApiContext';
import { useQuickChatStore } from '@/stores/quickChatStore';

type Props = { baseDir: string; taskId: string; children: ReactNode; active: boolean; loaded: boolean };
export const QuickChatProvider = ({ baseDir, taskId, children, active, loaded }: Props) => {
  const api = useApi();
  const load = useQuickChatStore((state) => state.actions.load);
  const value = useMemo(() => ({ baseDir, taskId, api }), [baseDir, taskId, api]);
  useEffect(() => {
    if (active && loaded) {
      void load(api, baseDir, taskId);
    }
  }, [active, loaded, load, api, baseDir, taskId]);
  return (
    <QuickChatContext.Provider value={value}>
      {children}
      <QuickChatModal active={active && loaded} />
    </QuickChatContext.Provider>
  );
};
