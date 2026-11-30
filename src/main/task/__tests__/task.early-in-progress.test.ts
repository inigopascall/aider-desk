import { describe, expect, it, vi } from 'vitest';
import { DefaultTaskState, type AgentProfile, type TaskData } from '@common/types';

import { Task } from '../task';

import { createMockAgentProfile } from '@/__tests__/mocks';

vi.mock('@/logger');

const createFakeTask = (state: TaskData['state'] = DefaultTaskState.ReadyForReview) => {
  const profile = createMockAgentProfile();
  const taskData: TaskData = {
    id: 'task-1',
    baseDir: '/project',
    name: 'Task',
    state,
    agentProfileId: profile.id,
    mainModel: '',
    aiderTotalCost: 0,
    agentTotalCost: 0,
  };
  // mirrors the real saveTask which applies updates onto this.task before emitting
  const saveTask = vi.fn(async (updates?: Partial<TaskData>): Promise<TaskData> => {
    if (updates) {
      Object.assign(taskData, updates);
    }
    return taskData;
  });
  const runPromptInAgent = vi.fn(async () => []);
  const runPromptInAider = vi.fn(async () => []);
  const ensureWorktreeCreated = vi.fn(async () => undefined);
  const getTaskAgentProfile = vi.fn(async (): Promise<AgentProfile | null> => profile);
  const addLogMessage = vi.fn();
  const runAgent = vi.fn(async () => []);
  const fake = {
    task: taskData,
    project: { baseDir: '/project', addToInputHistory: vi.fn(async () => undefined) },
    taskId: 'task-1',
    currentQuestion: undefined,
    currentPromptContext: null,
    isCompacting: false,
    queuedPrompts: [],
    isPromptRunning: vi.fn(() => false),
    agent: { isRunning: vi.fn(() => false), runAgent },
    saveTask,
    runPromptInAgent,
    runPromptInAider,
    ensureWorktreeCreated,
    waitForCurrentAgentToFinish: vi.fn(async () => undefined),
    waitForCurrentPromptToFinish: vi.fn(async () => undefined),
    getTaskAgentProfile,
    validateUserInvocableSkill: vi.fn(async () => undefined),
    isWaitingForApproval: vi.fn(() => false),
    addUserMessage: vi.fn(),
    addLogMessage,
    telemetryManager: { captureRunPrompt: vi.fn(async () => undefined) },
    extensionManager: { dispatchEvent: vi.fn(async (_name: string, event: Record<string, unknown>) => event) },
    sendRequestContextInfo: vi.fn(),
    sendTaskGitStatusUpdated: vi.fn(),
    sendUpdatedFilesUpdated: vi.fn(),
    sendSkillsUpdated: vi.fn(),
    resolveAgentRunPromises: vi.fn(),
    runNextQueuedPrompt: vi.fn(async () => []),
    store: { getSettings: () => ({ language: 'en', taskSettings: { smartTaskState: false } }) },
    contextManager: {
      getContextMessages: vi.fn(async () => []),
      toConnectorMessages: vi.fn(() => []),
      addContextMessage: vi.fn(),
      flush: vi.fn(async () => undefined),
    },
    durabilityManager: {
      discardPendingRoots: vi.fn(async () => undefined),
      getRecoverableRoots: vi.fn(() => []),
    },
  };
  return {
    fake: fake as unknown as Task,
    taskData,
    mocks: { saveTask, runPromptInAgent, runPromptInAider, ensureWorktreeCreated, getTaskAgentProfile, addLogMessage, runAgent },
    profile: profile as AgentProfile,
  };
};

describe('runPrompt early InProgress state', () => {
  it('marks the task InProgress before running setup steps', async () => {
    const { fake, mocks, taskData } = createFakeTask(DefaultTaskState.ReadyForReview);
    const order: string[] = [];
    mocks.saveTask.mockImplementation(async () => {
      order.push('saveTask');
      return taskData;
    });
    mocks.ensureWorktreeCreated.mockImplementation(async () => {
      order.push('ensureWorktreeCreated');
    });

    await Task.prototype.runPrompt.call(fake, 'Hello', 'agent', false, 'user-1', false);

    expect(order).toEqual(['saveTask', 'ensureWorktreeCreated']);
    expect(mocks.saveTask).toHaveBeenCalledWith({ state: DefaultTaskState.InProgress });
  });

  it('does not save state again when the task is already InProgress', async () => {
    const { fake, mocks } = createFakeTask(DefaultTaskState.InProgress);

    await Task.prototype.runPrompt.call(fake, 'Hello', 'agent', false, 'user-1', false);

    expect(mocks.saveTask).not.toHaveBeenCalled();
  });

  it('reverts to the previous state when the prompt is blocked by an extension', async () => {
    const { fake, mocks } = createFakeTask(DefaultTaskState.ReadyForReview);
    Object.assign(fake, { extensionManager: { dispatchEvent: vi.fn(async () => ({ blocked: true })) } });

    const responses = await Task.prototype.runPrompt.call(fake, 'Hello', 'agent', false, 'user-1', false);

    expect(responses).toEqual([]);
    expect(mocks.saveTask).toHaveBeenNthCalledWith(1, { state: DefaultTaskState.InProgress });
    expect(mocks.saveTask).toHaveBeenNthCalledWith(2, { state: DefaultTaskState.ReadyForReview });
  });

  it('reverts to the previous state when a skill fails to activate', async () => {
    const { fake, mocks } = createFakeTask(DefaultTaskState.ReadyForReview);
    Object.assign(fake, {
      validateUserInvocableSkill: vi.fn(async () => {
        throw new Error('Unknown skill');
      }),
    });

    const responses = await Task.prototype.runPrompt.call(fake, '/skill:my-skill do it', 'agent', false, 'user-1', false);

    expect(responses).toEqual([]);
    expect(mocks.saveTask).toHaveBeenNthCalledWith(1, { state: DefaultTaskState.InProgress });
    expect(mocks.saveTask).toHaveBeenNthCalledWith(2, { state: DefaultTaskState.ReadyForReview });
    expect(mocks.addLogMessage).toHaveBeenCalledWith('error', 'Unknown skill');
  });

  it('reverts to the previous state when no agent profile is found', async () => {
    const { fake, mocks } = createFakeTask(DefaultTaskState.ReadyForReview);
    mocks.getTaskAgentProfile.mockResolvedValue(null);

    await expect(Task.prototype.runPrompt.call(fake, 'Hello', 'agent', false, 'user-1', false)).rejects.toThrow('No active Agent profile found');

    expect(mocks.saveTask).toHaveBeenNthCalledWith(1, { state: DefaultTaskState.InProgress });
    expect(mocks.saveTask).toHaveBeenNthCalledWith(2, { state: DefaultTaskState.ReadyForReview });
  });

  it('does not revert when the task was interrupted during setup', async () => {
    const { fake, mocks, taskData } = createFakeTask(DefaultTaskState.ReadyForReview);
    mocks.ensureWorktreeCreated.mockImplementation(async () => {
      // simulate interruptResponse flipping the state while setup is running
      taskData.state = DefaultTaskState.Interrupted;
    });

    const responses = await Task.prototype.runPrompt.call(fake, 'Hello', 'agent', false, 'user-1', false);

    expect(responses).toEqual([]);
    expect(mocks.saveTask).toHaveBeenCalledTimes(1);
    expect(mocks.saveTask).toHaveBeenCalledWith({ state: DefaultTaskState.InProgress });
    expect(taskData.state).toBe(DefaultTaskState.Interrupted);
  });
});

describe('runPromptInAgent state guard', () => {
  it('skips the agent run when the state changed during setup', async () => {
    const { fake, mocks, taskData, profile } = createFakeTask(DefaultTaskState.InProgress);
    mocks.ensureWorktreeCreated.mockImplementation(async () => {
      taskData.state = DefaultTaskState.Interrupted;
    });

    const responses = await Task.prototype.runPromptInAgent.call(
      fake,
      profile,
      'agent',
      'Hello',
      { id: 'ctx-1' },
      undefined,
      undefined,
      undefined,
      false,
      false,
    );

    expect(responses).toEqual([]);
    expect(mocks.saveTask).not.toHaveBeenCalled();
    expect(mocks.runAgent).not.toHaveBeenCalled();
  });

  it('starts the agent and marks the task InProgress when the state is unchanged', async () => {
    const { fake, mocks, profile } = createFakeTask(DefaultTaskState.InProgress);

    await Task.prototype.runPromptInAgent.call(fake, profile, 'agent', 'Hello', { id: 'ctx-1' }, undefined, undefined, undefined, false, false);

    expect(mocks.saveTask).toHaveBeenCalledWith(expect.objectContaining({ state: DefaultTaskState.InProgress }));
    expect(mocks.runAgent).toHaveBeenCalledOnce();
  });
});

describe('runPromptInAider state guard', () => {
  it('skips the aider run when the state changed during setup', async () => {
    const { fake, mocks, taskData } = createFakeTask(DefaultTaskState.InProgress);
    mocks.ensureWorktreeCreated.mockImplementation(async () => {
      taskData.state = DefaultTaskState.Interrupted;
    });

    const responses = await Task.prototype.runPromptInAider.call(fake, 'code', 'Hello', { id: 'ctx-1' }, false);

    expect(responses).toEqual([]);
    expect(mocks.saveTask).not.toHaveBeenCalled();
  });
});

describe('resumeTask early InProgress state', () => {
  it('marks the task InProgress before loading the profile', async () => {
    const { fake, mocks, profile, taskData } = createFakeTask(DefaultTaskState.Interrupted);
    const order: string[] = [];
    mocks.saveTask.mockImplementation(async () => {
      order.push('saveTask');
      return taskData;
    });
    mocks.runPromptInAgent.mockImplementation(async () => {
      order.push('runPromptInAgent');
      return [];
    });

    await Task.prototype.resumeTask.call(fake, 'agent');

    expect(order).toEqual(['saveTask', 'runPromptInAgent']);
    expect(mocks.saveTask).toHaveBeenCalledWith({ state: DefaultTaskState.InProgress });
    expect(mocks.runPromptInAgent).toHaveBeenCalledWith(profile, 'agent', null, undefined);
  });

  it('reverts to the previous state when no agent profile is found', async () => {
    const { fake, mocks } = createFakeTask(DefaultTaskState.Interrupted);
    mocks.getTaskAgentProfile.mockResolvedValue(null);

    await expect(Task.prototype.resumeTask.call(fake, 'agent')).rejects.toThrow('No active Agent profile found for resume');

    expect(mocks.saveTask).toHaveBeenNthCalledWith(1, { state: DefaultTaskState.InProgress });
    expect(mocks.saveTask).toHaveBeenNthCalledWith(2, { state: DefaultTaskState.Interrupted });
  });
});
