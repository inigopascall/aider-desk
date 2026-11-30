/**
 * Regression test: on the real Agent.runAgent path, a trailing assistant message produced by a
 * different provider/model must reach the model without its foreign providerOptions, and must
 * carry the freshly applied cache-control providerOptions of the target model.
 *
 * sanitizeMessagesForModel and prepareMessagesForModel/applyCacheControl are NOT mocked; the
 * outbound prompt is captured from the mock language model's doStream call.
 */
import { MockLanguageModelV4 } from 'ai/test';
import { cloneDeep } from 'lodash';
import { describe, expect, it, vi } from 'vitest';
import { AutonomyMode, ContextCompactionType, DefaultTaskState, ModelModality } from '@common/types';

import { Agent } from '../agent';

import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import type { ContextMessage, TaskSettings } from '@common/types';
import type { Task } from '@/task';

import { createMockAgentProfile, createMockSettings } from '@/__tests__/mocks';

vi.mock('@/logger');

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

const textStream = (text: string) => ({
  stream: new ReadableStream<LanguageModelV4StreamPart>({
    start(controller) {
      controller.enqueue({ type: 'stream-start', warnings: [] });
      controller.enqueue({ type: 'text-start', id: 'text-1' });
      controller.enqueue({ type: 'text-delta', id: 'text-1', delta: text });
      controller.enqueue({ type: 'text-end', id: 'text-1' });
      controller.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage });
      controller.close();
    },
  }),
});

const CACHE_PROVIDER_OPTIONS = { anthropic: { cacheControl: { type: 'ephemeral' } } };

const createHarness = (model: MockLanguageModelV4) => {
  const providers = [
    { id: 'primary', name: 'Primary', provider: { name: 'openai' } },
    { id: 'target', name: 'Target', provider: { name: 'anthropic' } },
  ];

  const modelManager = {
    getProviders: vi.fn(() => providers),
    getCacheControl: vi.fn(() => ({ providerOptions: CACHE_PROVIDER_OPTIONS })),
    getProviderParameters: vi.fn(() => ({})),
    getProviderOptions: vi.fn(() => ({})),
    getModelSettings: vi.fn((providerId: string, modelId: string) => ({ id: modelId, providerId, maxOutputTokens: 1024, temperature: 0.7 })),
    createLlm: vi.fn(() => model),
    normalizeMessages: vi.fn((_provider, _model, messages) => messages),
    isStreamingDisabled: vi.fn(() => false),
    isToolCallStreamingDisabled: vi.fn(() => false),
    isRetryable: vi.fn(() => false),
    getUsageReport: vi.fn(() => ({ sentTokens: 1, receivedTokens: 1, messageCost: 0 })),
    getModelModalities: vi.fn(() => ({ input: new Set([ModelModality.Text]), output: new Set([ModelModality.Text]) })),
    getProviderModelInfo: vi.fn(() => undefined),
  };

  const extensionManager = {
    dispatchEvent: vi.fn(async (_eventName: string, event: Record<string, unknown>) => event),
    getTools: vi.fn(() => []),
  };

  const agent = new Agent(
    {
      getUserId: vi.fn(() => 'user-1'),
      getSettings: vi.fn(() =>
        createMockSettings({
          taskSettings: {
            contextCompactingThreshold: { percentage: 0, tokens: 0 },
            contextCompactionType: ContextCompactionType.Compact,
          } as TaskSettings,
        }),
      ),
    } as never,
    { getProjectProfiles: vi.fn(() => []) } as never,
    { getMcpServerTools: vi.fn(async () => ({})) } as never,
    { getProjectServers: vi.fn(() => ({})), getMergedServers: vi.fn(() => ({})) } as never,
    modelManager as never,
    { captureAgentRun: vi.fn() } as never,
    { isMemoryEnabled: vi.fn(() => false), getMemoryEmbeddingProgress: vi.fn(() => ({ status: 'idle' })) } as never,
    { getSystemPrompt: vi.fn(async () => 'System prompt') } as never,
    extensionManager as never,
  );
  vi.spyOn(agent as unknown as { getAvailableTools: () => Promise<Record<string, unknown>> }, 'getAvailableTools').mockResolvedValue({});

  const task = {
    taskId: 'task-1',
    task: {
      id: 'task-1',
      name: 'Cache control test',
      state: DefaultTaskState.InProgress,
      autonomyMode: AutonomyMode.Autonomous,
      provider: 'target',
      model: 'target-model',
    },
    project: { baseDir: '/tmp/project' },
    getProjectDir: vi.fn(() => '/tmp/project'),
    getTaskDir: vi.fn(() => '/tmp/project'),
    getTaskAgentProfileId: vi.fn(() => undefined),
    getContextMessages: vi.fn(async () => []),
    getContextFiles: vi.fn(async () => []),
    getRepoMap: vi.fn(() => ''),
    addLogMessage: vi.fn(),
    updateTask: vi.fn(async () => undefined),
    processResponseMessage: vi.fn(async () => undefined),
    addToolMessage: vi.fn(),
    addContextMessage: vi.fn(async () => undefined),
    flushContext: vi.fn(async () => undefined),
    removeMessage: vi.fn(),
    sendToolApprovalRequest: vi.fn(),
    startToolInput: vi.fn(),
    processToolInputDelta: vi.fn(),
    finishToolInput: vi.fn(),
    resetContext: vi.fn(),
    updateTaskData: vi.fn(),
  } as unknown as Task;

  const profile = createMockAgentProfile({
    provider: 'target',
    model: 'target-model',
    isSubagent: false,
    useAiderTools: false,
    usePowerTools: false,
    useSubagents: false,
    useTaskTools: false,
    useMemoryTools: false,
    useSkillsTools: false,
    useTodoTools: false,
    useExtensionTools: false,
    enabledServers: [],
    includeContextFiles: false,
    includeRepoMappings: false,
    maxIterations: 1,
    temperature: undefined,
    maxTokens: undefined,
  });

  return { agent, task, profile };
};

describe('Agent.runAgent cache control with a foreign trailing assistant message', () => {
  it('strips foreign providerOptions and applies fresh cache-control options to the outbound trailing assistant', async () => {
    const model = new MockLanguageModelV4({ doStream: async () => textStream('Reply') });
    const { agent, task, profile } = createHarness(model);

    // Trailing assistant produced by a different provider/model, carrying stored provider payloads
    const history = [
      { id: 'user-1', role: 'user', content: 'Hello', timestamp: 1 },
      {
        id: 'assistant-1',
        role: 'assistant',
        model: 'primary/primary-model',
        content: [{ type: 'text', text: 'Earlier reply', providerOptions: { openai: { itemId: 'foreign-part' } } }],
        providerOptions: { openai: { itemId: 'foreign-message' } },
      },
    ] as unknown as ContextMessage[];
    const historySnapshot = cloneDeep(history);

    // prompt=null keeps the assistant message as the last message of the outbound request
    await agent.runAgent(task, profile, null, 'agent', undefined, history, [], 'System prompt', true);

    expect(model.doStreamCalls).toHaveLength(1);
    const outbound = model.doStreamCalls[0].prompt;
    const assistantMessages = outbound.filter((message) => message.role === 'assistant');
    expect(assistantMessages).toHaveLength(1);
    const outboundAssistant = assistantMessages[0];

    // The assistant message is the last outbound message and its text is retained
    expect(outbound.at(-1)).toBe(outboundAssistant);
    expect(JSON.stringify(outboundAssistant.content)).toContain('Earlier reply');

    // Foreign provider options are gone at message and part level
    expect(JSON.stringify(outboundAssistant)).not.toContain('foreign-message');
    expect(JSON.stringify(outboundAssistant)).not.toContain('foreign-part');
    expect(outboundAssistant.providerOptions).not.toHaveProperty('openai');

    // Freshly applied cache control is present
    expect(outboundAssistant.providerOptions).toEqual(CACHE_PROVIDER_OPTIONS);

    // The stored history was not mutated
    expect(history).toEqual(historySnapshot);
  });
});
