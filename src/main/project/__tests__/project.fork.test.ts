import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DefaultTaskState, type ContextMessage, type TaskData } from '@common/types';

import { Project } from '../project';

vi.mock('@/task', () => ({
  INTERNAL_TASK_ID: 'internal',
  Task: class {
    task;
    constructor(project: { baseDir: string }, id: string) {
      this.task = { id, baseDir: project.baseDir };
    }
    async waitForTaskDataLoad() {}
    async resetContext() {}
  },
}));
vi.mock('@/logger', () => ({ default: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/custom-commands', () => ({ CustomCommandManager: vi.fn() }));
vi.mock('@/file-watcher-manager', () => ({ FileWatcherManager: vi.fn() }));
vi.mock('@/project/migrations', () => ({ migrateSessionsToTasks: vi.fn(async () => {}) }));
vi.mock('@common/node-utils', () => ({ fileExists: vi.fn(async () => false) }));

const message = (role: 'user' | 'assistant', id: string): ContextMessage => ({ id, role, content: `${role}-${id}` });

const setup = async () => {
  const log: string[] = [];
  const sendTaskCreated = vi.fn(() => {
    log.push('event');
  });
  const project = new Project(
    '/test/project',
    { getSettings: () => ({ taskSettings: {} }) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { sendTaskCreated } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    { dispatchEvent: vi.fn(async () => ({})) } as any,
    {} as any,
  );
  await (project as any).tasksLoadingPromise;
  const source = { task: { id: 'source', state: DefaultTaskState.InProgress } as TaskData };
  (project as any).tasks.set('source', source);
  const forked = [message('user', 'forked-user'), message('assistant', 'forked-assistant')];
  let conversation: ContextMessage[] = [];
  let saved: ContextMessage[] = [];
  const newTask = {
    task: { id: 'fork' } as TaskData,
    init: vi.fn(async () => {
      log.push('init');
    }),
    forkFrom: vi.fn(async () => {
      log.push('fork');
      conversation = [...forked];
    }),
    addContextMessage: vi.fn(async (item: ContextMessage, _update: boolean) => {
      expect(typeof _update).toBe('boolean');
      log.push(item.role === 'user' ? 'add1' : 'add2');
      conversation.push(item);
    }),
    flushContext: vi.fn<() => Promise<void>>(async () => {
      log.push('flush');
      saved = [...conversation];
    }),
  };
  const prepareTask = vi.spyOn(project as any, 'prepareTask').mockResolvedValue(newTask);
  return { project, source, forked, newTask, prepareTask, sendTaskCreated, log, getConversation: () => conversation, getSaved: () => saved };
};

describe('Project.forkTask', () => {
  beforeEach(() => vi.clearAllMocks());

  it('appends messages in order and saves them before announcing the fork', async () => {
    const h = await setup();
    const append = [message('user', 'one'), message('assistant', 'two')];
    const expected = [...h.forked, ...append];
    h.sendTaskCreated.mockImplementationOnce(() => {
      h.log.push('event');
      expect(h.getConversation()).toEqual(expected);
      expect(h.getSaved()).toEqual(expected);
    });
    const result = await h.project.forkTask('source', 'reply', append);
    expect(result).toBe(h.newTask.task);
    expect(h.newTask.forkFrom).toHaveBeenCalledWith(h.source, 'reply', undefined);
    expect(h.newTask.addContextMessage).toHaveBeenNthCalledWith(1, append[0], false);
    expect(h.newTask.addContextMessage).toHaveBeenNthCalledWith(2, append[1], true);
    expect(h.getConversation()).toEqual(expected);
    expect(h.log).toEqual(['init', 'fork', 'add1', 'add2', 'flush', 'event']);
    expect(h.sendTaskCreated).toHaveBeenCalledExactlyOnceWith(h.newTask.task, true);
    expect(h.prepareTask).toHaveBeenCalledWith(undefined, expect.objectContaining({ parentId: 'source', state: DefaultTaskState.Todo }));
  });

  it('keeps the existing two-argument behavior', async () => {
    const h = await setup();
    expect(await h.project.forkTask('source', 'reply')).toBe(h.newTask.task);
    expect(h.newTask.forkFrom).toHaveBeenCalledWith(h.source, 'reply', undefined);
    expect(h.newTask.addContextMessage).not.toHaveBeenCalled();
    expect(h.newTask.flushContext).not.toHaveBeenCalled();
    expect(h.getConversation()).toEqual(h.forked);
    expect(h.log).toEqual(['init', 'fork', 'event']);
    expect(h.sendTaskCreated).toHaveBeenCalledWith(h.newTask.task, true);
  });

  it('waits for the flush to finish before announcing the fork', async () => {
    const h = await setup();
    let release!: () => void;
    h.newTask.flushContext.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = h.project.forkTask('source', 'reply', [message('user', 'one')]);
    await vi.waitFor(() => expect(h.newTask.flushContext).toHaveBeenCalled());
    expect(h.sendTaskCreated).not.toHaveBeenCalled();
    release();
    await pending;
    expect(h.sendTaskCreated).toHaveBeenCalledWith(h.newTask.task, true);
  });

  it('does not announce the fork when saving fails', async () => {
    const h = await setup();
    const error = new Error('flush failed');
    h.newTask.flushContext.mockRejectedValueOnce(error);
    await expect(h.project.forkTask('source', 'reply', [message('user', 'one')])).rejects.toBe(error);
    expect(h.sendTaskCreated).not.toHaveBeenCalled();
  });
});
