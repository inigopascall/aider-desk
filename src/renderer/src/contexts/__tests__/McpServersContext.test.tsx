import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReactNode } from 'react';
import { ApplicationAPI } from '@common/api';
import { McpServerConfig } from '@common/types';

import { McpServersProvider, useMcpServers } from '../McpServersContext';

import { useApi } from '@/contexts/ApiContext';
import { createMockApi } from '@/__tests__/mocks/api';

vi.mock('@/contexts/ApiContext', () => ({
  useApi: vi.fn(),
}));

type ServersData = Awaited<ReturnType<ApplicationAPI['getMcpServers']>>;

const PROJECT_DIR = '/home/user/project';

const serverConfig = (command: string): McpServerConfig => ({ command, args: [] }) as unknown as McpServerConfig;

const createDeferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const wrapper = ({ children }: { children: ReactNode }) => <McpServersProvider>{children}</McpServersProvider>;

describe('McpServersContext syncServers', () => {
  let mockApi: ReturnType<typeof createMockApi>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockApi = createMockApi();
    mockApi.getMcpServers.mockResolvedValueOnce({ global: { kb: serverConfig('kb') }, projectServers: {} });
    vi.mocked(useApi).mockReturnValue(mockApi);
  });

  const renderServers = async () => {
    const hook = renderHook(() => useMcpServers(), { wrapper });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    return hook;
  };

  it('adds the servers of a project that loaded after the first fetch', async () => {
    const { result } = await renderServers();
    expect(result.current.getMergedServers(PROJECT_DIR)).toEqual({ kb: serverConfig('kb') });

    mockApi.getMcpServers.mockResolvedValueOnce({
      global: { kb: serverConfig('kb') },
      projectServers: { [PROJECT_DIR]: { 'hub3-laravel-boost': serverConfig('ssh') } },
    });
    await act(async () => {
      await result.current.syncServers();
    });

    expect(result.current.getMergedServers(PROJECT_DIR)).toEqual({
      kb: serverConfig('kb'),
      'hub3-laravel-boost': serverConfig('ssh'),
    });
  });

  it('keeps the current objects and never sets loading when nothing has changed', async () => {
    const { result } = await renderServers();
    const globalBefore = result.current.globalServers;
    const projectBefore = result.current.projectServers;
    const pending = createDeferred<ServersData>();
    mockApi.getMcpServers.mockReturnValueOnce(pending.promise);

    let sync!: Promise<void>;
    act(() => {
      sync = result.current.syncServers();
    });
    expect(result.current.loading).toBe(false);

    await act(async () => {
      pending.resolve({ global: { kb: serverConfig('kb') }, projectServers: {} });
      await sync;
    });

    expect(result.current.globalServers).toBe(globalBefore);
    expect(result.current.projectServers).toBe(projectBefore);
  });

  it('keeps the servers already shown when the request fails', async () => {
    const { result } = await renderServers();
    mockApi.getMcpServers.mockRejectedValueOnce(new Error('offline'));

    await act(async () => {
      await result.current.syncServers();
    });

    expect(result.current.globalServers).toEqual({ kb: serverConfig('kb') });
    expect(result.current.error).toBeNull();
  });
});
