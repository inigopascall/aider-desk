import { createContext, useContext, useEffect, useMemo, useOptimistic, startTransition, ReactNode, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AgentProfile } from '@common/types';

import { useApi } from '@/contexts/ApiContext';
import { showErrorNotification } from '@/utils/notifications';

export interface AgentsContextType {
  profiles: AgentProfile[];
  loading: boolean;
  error: string | null;
  getProfiles: (projectDir: string) => AgentProfile[];
  getWorkflowAgentProfiles: () => AgentProfile[];
  createProfile: (profile: AgentProfile, projectDir?: string) => Promise<void>;
  updateProfile: (profile: AgentProfile, projectDir?: string) => Promise<void>;
  deleteProfile: (profileId: string, projectDir?: string) => Promise<void>;
  refreshProfiles: (projectDir?: string) => Promise<void>;
  updateProfilesOrder: (agentProfiles: AgentProfile[]) => Promise<void>;
}

const AgentsContext = createContext<AgentsContextType | undefined>(undefined);

interface AgentsProviderProps {
  children: ReactNode;
}

export const AgentsProvider = ({ children }: AgentsProviderProps) => {
  const [profiles, setProfiles] = useState<AgentProfile[]>([]);
  const [optimisticProfiles, setOptimisticProfiles] = useOptimistic(profiles);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const api = useApi();
  const { t } = useTranslation();
  // Incremented by every refresh request and every pushed update. A refresh
  // response is applied only if nothing newer has started or arrived since.
  const profilesSequenceRef = useRef(0);
  // Keys (`filePath\nmessage`) of profile load errors already toasted. Rebuilt
  // on every update so an error that disappears and returns toasts again.
  const shownLoadErrorKeysRef = useRef<Set<string>>(new Set());
  // Latest-ref for t: the listener reads the current translator at event time
  // without the subscription depending on t's identity.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const refreshProfiles = useCallback(async () => {
    const sequence = ++profilesSequenceRef.current;
    try {
      setLoading(true);
      setError(null);
      const result = await api.getAllAgentProfiles();
      if (sequence === profilesSequenceRef.current) {
        setProfiles(result);
      }
    } catch (err) {
      if (sequence === profilesSequenceRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load agent profiles');
      }
    } finally {
      if (sequence === profilesSequenceRef.current) {
        setLoading(false);
      }
    }
  }, [api]);

  const getProfiles = useCallback(
    (projectDir: string) => {
      // Workflow agents (no projectDir) are excluded from every project's main-thread list
      return optimisticProfiles.filter((p) => (p.projectDir === projectDir || !p.projectDir) && !p.workflowAgent);
    },
    [optimisticProfiles],
  );

  const getWorkflowAgentProfiles = useCallback(() => {
    return optimisticProfiles.filter((p) => p.workflowAgent === true);
  }, [optimisticProfiles]);

  const createProfile = useCallback(
    async (profile: AgentProfile, projectDir?: string) => {
      try {
        startTransition(async () => {
          setOptimisticProfiles((current) => [...current, profile]);
          await api.createAgentProfile(profile, projectDir);
          await refreshProfiles();
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to create agent profile');
        throw err;
      }
    },
    [api, refreshProfiles, setOptimisticProfiles],
  );

  const updateProfile = useCallback(
    async (profile: AgentProfile, projectDir?: string) => {
      try {
        startTransition(async () => {
          setOptimisticProfiles((current) => current.map((p) => (p.id === profile.id ? profile : p)));
          await api.updateAgentProfile(profile, projectDir);
          await refreshProfiles();
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update agent profile');
        throw err;
      }
    },
    [api, refreshProfiles, setOptimisticProfiles],
  );

  const deleteProfile = useCallback(
    async (profileId: string, projectDir?: string) => {
      try {
        startTransition(async () => {
          setOptimisticProfiles((current) => current.filter((p) => p.id !== profileId));
          await api.deleteAgentProfile(profileId, projectDir);
          await refreshProfiles();
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to delete agent profile');
        throw err;
      }
    },
    [api, refreshProfiles, setOptimisticProfiles],
  );

  const updateProfilesOrder = useCallback(
    async (agentProfiles: AgentProfile[]): Promise<void> => {
      try {
        startTransition(async () => {
          setOptimisticProfiles(agentProfiles);
          await api.updateAgentProfilesOrder(agentProfiles);
          await refreshProfiles();
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to update agent profiles order');
        throw err;
      }
    },
    [api, refreshProfiles, setOptimisticProfiles],
  );

  useEffect(() => {
    void refreshProfiles();

    // Register event listener for agent profiles updates
    const unsubscribe = api.addAgentProfilesUpdatedListener((data) => {
      profilesSequenceRef.current++;
      setProfiles(data.profiles);
      setLoading(false);

      // Surface profile load errors as persistent toasts, once per distinct error
      const currentKeys = new Set<string>();
      for (const error of data.loadErrors ?? []) {
        const key = `${error.filePath}\n${error.message}`;
        currentKeys.add(key);
        if (!shownLoadErrorKeysRef.current.has(key)) {
          showErrorNotification(tRef.current('agentProfiles.loadError', { filePath: error.filePath, message: error.message }), false);
        }
      }
      shownLoadErrorKeysRef.current = currentKeys;
    });

    return () => {
      unsubscribe();
    };
  }, [api, refreshProfiles]);

  const value = useMemo<AgentsContextType>(
    () => ({
      profiles: optimisticProfiles,
      loading,
      error,
      createProfile,
      updateProfile,
      deleteProfile,
      refreshProfiles,
      getProfiles,
      getWorkflowAgentProfiles,
      updateProfilesOrder,
    }),
    [
      optimisticProfiles,
      loading,
      error,
      createProfile,
      updateProfile,
      deleteProfile,
      refreshProfiles,
      getProfiles,
      getWorkflowAgentProfiles,
      updateProfilesOrder,
    ],
  );

  return <AgentsContext.Provider value={value}>{children}</AgentsContext.Provider>;
};

export const useAgents = (): AgentsContextType => {
  const context = useContext(AgentsContext);
  if (context === undefined) {
    throw new Error('useAgents must be used within an AgentsProvider');
  }
  return context;
};
