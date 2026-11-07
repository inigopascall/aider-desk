import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReactNode } from 'react';
import { DEFAULT_AGENT_PROFILE } from '@common/agent';
import { ApplicationAPI } from '@common/api';
import { AgentProfile, AgentProfileLoadError } from '@common/types';

import { AgentsProvider, useAgents } from '../AgentsContext';

import { useApi } from '@/contexts/ApiContext';
import { createMockApi } from '@/__tests__/mocks/api';
import { showErrorNotification } from '@/utils/notifications';

vi.mock('@/contexts/ApiContext', () => ({
  useApi: vi.fn(),
}));

vi.mock('@/utils/notifications', () => ({
  showErrorNotification: vi.fn(),
  showSuccessNotification: vi.fn(),
  showInfoNotification: vi.fn(),
  showWarningNotification: vi.fn(),
}));

type ProfilesUpdatedListener = Parameters<ApplicationAPI['addAgentProfilesUpdatedListener']>[0];
type ProfilesUpdatedData = Parameters<ProfilesUpdatedListener>[0];

const createProfile = (id: string): AgentProfile => ({
  ...DEFAULT_AGENT_PROFILE,
  id,
  name: id,
  projectDir: undefined,
  workflowAgent: false,
});

const createLoadError = (filePath: string, message: string): AgentProfileLoadError => ({ filePath, message });

const wrapper = ({ children }: { children: ReactNode }) => <AgentsProvider>{children}</AgentsProvider>;

// The suite-wide react-i18next mock makes t() return the key itself
const errorToast = 'agentProfiles.loadError';

describe('AgentsContext - profile load error toasts', () => {
  const showErrorNotificationMock = vi.mocked(showErrorNotification);
  let mockApi: ReturnType<typeof createMockApi>;
  const listeners: { profilesUpdated?: ProfilesUpdatedListener } = {};

  beforeEach(() => {
    vi.clearAllMocks();
    delete listeners.profilesUpdated;
    mockApi = createMockApi();
    mockApi.getAllAgentProfiles.mockResolvedValue([]);
    mockApi.addAgentProfilesUpdatedListener.mockImplementation((listener) => {
      listeners.profilesUpdated = listener;
      return () => undefined;
    });
    vi.mocked(useApi).mockReturnValue(mockApi);
  });

  const renderAgents = async () => {
    const hook = renderHook(() => useAgents(), { wrapper });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    return hook;
  };

  const pushUpdate = (loadErrors: AgentProfileLoadError[]) => {
    act(() => {
      listeners.profilesUpdated?.({ profiles: [createProfile('p1')], loadErrors } as ProfilesUpdatedData);
    });
  };

  it('shows one persistent toast per distinct error', async () => {
    await renderAgents();

    pushUpdate([createLoadError('/agents/a/config.json', 'boom'), createLoadError('/agents/b/config.json', 'bang')]);

    expect(showErrorNotificationMock).toHaveBeenCalledTimes(2);
    expect(showErrorNotificationMock).toHaveBeenNthCalledWith(1, errorToast, false);
    expect(showErrorNotificationMock).toHaveBeenNthCalledWith(2, errorToast, false);
  });

  it('does not repeat a toast when an identical update arrives again', async () => {
    await renderAgents();

    const errors = [createLoadError('/agents/a/config.json', 'boom')];
    pushUpdate(errors);
    pushUpdate(errors);

    expect(showErrorNotificationMock).toHaveBeenCalledTimes(1);
  });

  it('shows a new toast after the error clears and then recurs', async () => {
    await renderAgents();

    const errors = [createLoadError('/agents/a/config.json', 'boom')];
    pushUpdate(errors);
    expect(showErrorNotificationMock).toHaveBeenCalledTimes(1);

    pushUpdate([]);
    expect(showErrorNotificationMock).toHaveBeenCalledTimes(1);

    pushUpdate(errors);
    expect(showErrorNotificationMock).toHaveBeenCalledTimes(2);
    expect(showErrorNotificationMock).toHaveBeenLastCalledWith(errorToast, false);
  });
});
