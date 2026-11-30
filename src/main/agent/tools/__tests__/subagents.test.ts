/**
 * Tests for the subagents tool, covering how the target subagent profile is resolved when the tool runs.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSubagentId } from '@common/agent';
import { SUBAGENTS_TOOL_GROUP_NAME, SUBAGENTS_TOOL_RUN_TASK, TOOL_GROUP_NAME_SEPARATOR } from '@common/tools';
import { InvocationMode } from '@common/types';

const { mockRunSubagentTask } = vi.hoisted(() => ({ mockRunSubagentTask: vi.fn() }));

vi.mock('@/agent/subagent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/agent/subagent')>()),
  runSubagentTask: mockRunSubagentTask,
}));

const createSubagentProfile = (model: string): any => ({
  id: 'runner',
  name: 'Runner',
  model,
  toolApprovals: {},
  toolSettings: {},
  subagent: {
    enabled: true,
    invocationMode: InvocationMode.Automatic,
    description: 'd',
  },
});

describe('Subagents Tools - run_task', () => {
  let createSubagentsToolset: any;
  let task: any;
  let mainProfile: any;
  let agentProfileManager: any;
  let currentProfiles: any[];

  beforeEach(async () => {
    vi.clearAllMocks();

    mockRunSubagentTask.mockResolvedValue({ status: 'success', messages: [], promptContext: { id: 'pc' } });

    currentProfiles = [createSubagentProfile('old-model')];

    task = { project: { baseDir: '/p' }, addToolMessage: vi.fn() };
    mainProfile = { id: 'main', name: 'Main', toolApprovals: {}, toolSettings: {}, subagent: { enabled: false } };
    agentProfileManager = { getProjectProfiles: vi.fn(() => currentProfiles) };

    const { ApprovalManager } = await import('../approval-manager');
    vi.spyOn(ApprovalManager.prototype, 'handleToolApproval').mockResolvedValue([true, undefined] as never);

    const subagentsModule = await import('../subagents');
    createSubagentsToolset = subagentsModule.createSubagentsToolset;
  });

  const getRunTaskTool = async () => {
    const tools = await createSubagentsToolset({}, task, agentProfileManager, mainProfile);
    return tools[`${SUBAGENTS_TOOL_GROUP_NAME}${TOOL_GROUP_NAME_SEPARATOR}${SUBAGENTS_TOOL_RUN_TASK}`];
  };

  it('uses the profile as it is at call time', async () => {
    const tool = await getRunTaskTool();
    currentProfiles = [createSubagentProfile('new-model')];

    await tool.execute({ subagentId: getSubagentId(currentProfiles[0]), prompt: 'x' }, { toolCallId: 'call-1' });

    expect(mockRunSubagentTask).toHaveBeenCalledTimes(1);
    expect(mockRunSubagentTask).toHaveBeenCalledWith(expect.objectContaining({ targetSubagent: expect.objectContaining({ model: 'new-model' }) }));
  });

  it('falls back to the profile captured at run start when it is no longer found', async () => {
    const tool = await getRunTaskTool();
    currentProfiles = [];

    await tool.execute({ subagentId: getSubagentId(createSubagentProfile('old-model')), prompt: 'x' }, { toolCallId: 'call-1' });

    expect(mockRunSubagentTask).toHaveBeenCalledTimes(1);
    expect(mockRunSubagentTask).toHaveBeenCalledWith(expect.objectContaining({ targetSubagent: expect.objectContaining({ model: 'old-model' }) }));
  });

  it('still errors for an unknown subagent id', async () => {
    const tool = await getRunTaskTool();

    const result = await tool.execute({ subagentId: 'nope', prompt: 'x' }, { toolCallId: 'call-1' });

    expect(typeof result).toBe('string');
    expect(result).toContain('not found or not enabled');
    expect(mockRunSubagentTask).not.toHaveBeenCalled();
  });
});
