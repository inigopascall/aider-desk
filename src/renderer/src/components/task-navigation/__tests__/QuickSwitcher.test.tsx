import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DefaultTaskState, TASK_NAVIGATION_METADATA_KEYS, TaskData } from '@common/types';

import { QuickSwitcher } from '../QuickSwitcher';
import { GENERATING_TASK_NAME } from '../utils';

import { render } from '@/__tests__/render';
import { useProjectStore } from '@/stores/projectStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useTaskNavigationStore } from '@/stores/taskNavigationStore';

vi.mock('@/hooks/useOverlayFocusRestore', () => ({
  useOverlayRegistration: vi.fn(),
}));

vi.mock('@/components/project/TaskSidebar/TaskStatusIcon', () => ({
  TaskStatusIcon: () => null,
}));

const ALPHA_DIR = '/projects/alpha';
const BETA_DIR = '/projects/beta';
const SUMMARY_DATE = '2026-10-24T10:00:00.000Z';

type TaskMetadata = Record<string, unknown>;

const makeTask = (overrides: Partial<TaskData> = {}, taskNumber: number | null = 1): TaskData => {
  const name = overrides.name ?? 'Task';
  const metadata: TaskMetadata = {
    [TASK_NAVIGATION_METADATA_KEYS.taskSummary]: {
      title: `${name} summary`,
      topics: [],
      generatedAt: SUMMARY_DATE,
    },
    [TASK_NAVIGATION_METADATA_KEYS.lastMessagePreview]: {
      role: 'assistant',
      text: `${name} preview`,
    },
    ...(overrides.metadata ?? {}),
  };
  if (taskNumber !== null) {
    metadata[TASK_NAVIGATION_METADATA_KEYS.taskNumber] = taskNumber;
  } else {
    delete metadata[TASK_NAVIGATION_METADATA_KEYS.taskNumber];
  }

  return {
    id: 'task',
    baseDir: ALPHA_DIR,
    name,
    state: DefaultTaskState.Todo,
    createdAt: '2026-10-24T08:00:00.000Z',
    updatedAt: '2026-10-24T09:00:00.000Z',
    aiderTotalCost: 0,
    agentTotalCost: 0,
    mainModel: 'test/model',
    ...overrides,
    metadata,
  } as TaskData;
};

const summaryMetadata = (title: string, topics: string[], preview: string): TaskMetadata => ({
  [TASK_NAVIGATION_METADATA_KEYS.taskSummary]: {
    title,
    topics: topics.map((summary, index) => ({ summary, messageIds: [`${title}-${index}`] })),
    generatedAt: SUMMARY_DATE,
  },
  [TASK_NAVIGATION_METADATA_KEYS.lastMessagePreview]: { role: 'assistant', text: preview },
});

const resetStores = () => {
  useProjectStore.setState({ projectTasksMap: new Map() });
  useSettingsStore.setState({ settings: null, theme: null, font: null, fontSize: null, readonlyExtensionUi: null });
  useTaskNavigationStore.setState({
    quickSwitcherOpen: false,
    globalSearchOpen: false,
    globalSearchInitialQuery: '',
    searchOrder: 'relevance',
    topicMapOpen: false,
    topicMapHost: null,
    topicMapViews: {},
    pendingActivation: null,
    pendingScroll: null,
    pendingCompactions: {},
  });
};

const openSwitcher = () => {
  useTaskNavigationStore.setState({ quickSwitcherOpen: true });
  render(<QuickSwitcher />);
};

const rows = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[data-index]'));

const rowFor = (text: string): HTMLElement => {
  const row = screen.getByText(text).closest<HTMLElement>('[data-index]');
  if (!row) {
    throw new Error(`No quick switcher row contains ${text}`);
  }
  return row;
};

describe('QuickSwitcher parent context', () => {
  beforeEach(() => {
    resetStores();
  });

  it('keeps an archived parent as context, but selects the child when its title is clicked', () => {
    const parent = makeTask(
      {
        id: 'archived-parent',
        name: 'Archived Parent',
        archived: true,
        updatedAt: '2026-10-24T07:00:00.000Z',
        metadata: summaryMetadata('Parent-only title', ['parent-only-topic'], 'parent-only-preview'),
      },
      1,
    );
    const child = makeTask(
      {
        id: 'child',
        name: 'Visible Child',
        parentId: parent.id,
        updatedAt: '2026-10-24T09:00:00.000Z',
        metadata: summaryMetadata('Child-only title', ['child-only-topic'], 'child-only-preview'),
      },
      2,
    );
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, [parent, child]]]) });
    openSwitcher();

    expect(rows()).toHaveLength(1);
    const row = rows()[0];
    const rowView = within(row);
    expect(rowView.getByText('ALP-001')).toBeInTheDocument();
    expect(rowView.getByText('Archived Parent')).toBeInTheDocument();
    expect(rowView.getByText('ALP-002')).toBeInTheDocument();
    expect(rowView.getByText('Visible Child')).toBeInTheDocument();
    expect(rowView.getByText('child-only-topic')).toBeInTheDocument();
    expect(rowView.getByText(/child-only-preview/)).toBeInTheDocument();
    expect(rowView.queryByText('parent-only-topic')).toBeNull();
    expect(rowView.queryByText(/parent-only-preview/)).toBeNull();
    expect(row.querySelector('span[aria-hidden="true"]')).toBeInTheDocument();

    const text = row.textContent ?? '';
    expect(text.indexOf('ALP-001')).toBeLessThan(text.indexOf('Archived Parent'));
    expect(text.indexOf('Archived Parent')).toBeLessThan(text.indexOf('Visible Child'));

    fireEvent.click(rowView.getByText('Archived Parent'));
    expect(useTaskNavigationStore.getState().pendingActivation?.taskId).toBe(child.id);
    expect(useTaskNavigationStore.getState().pendingActivation?.baseDir).toBe(ALPHA_DIR);
  });

  it('keeps parent context out of the result order, so ArrowDown selects the next actual task', () => {
    const parent = makeTask({ id: 'parent', name: 'Archived Parent', archived: true }, 1);
    const child = makeTask(
      {
        id: 'recent-child',
        name: 'Recent Child',
        parentId: parent.id,
        updatedAt: '2026-10-24T09:00:00.000Z',
      },
      2,
    );
    const next = makeTask(
      {
        id: 'next-task',
        name: 'Next Task',
        updatedAt: '2026-10-24T08:30:00.000Z',
      },
      3,
    );
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, [parent, child, next]]]) });
    openSwitcher();

    expect(rows()).toHaveLength(2);
    expect(within(rows()[0]).getByText('Recent Child')).toBeInTheDocument();
    expect(within(rows()[1]).getByText('Next Task')).toBeInTheDocument();

    const input = screen.getByRole('textbox');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(useTaskNavigationStore.getState().pendingActivation?.taskId).toBe(next.id);
    expect(useTaskNavigationStore.getState().pendingActivation?.taskId).not.toBe(parent.id);
  });

  it('resolves the same parent id within each project rather than across projects', () => {
    const sharedParentId = 'shared-parent';
    const firstParent = makeTask({ id: sharedParentId, name: 'Alpha Parent', updatedAt: '2026-10-24T07:00:00.000Z' }, 11);
    const firstChild = makeTask({ id: 'alpha-child', name: 'Alpha Child', parentId: sharedParentId, updatedAt: '2026-10-24T09:00:00.000Z' }, 12);
    const secondParent = makeTask({ id: sharedParentId, baseDir: BETA_DIR, name: 'Beta Parent', updatedAt: '2026-10-24T07:00:00.000Z' }, 21);
    const secondChild = makeTask(
      { id: 'beta-child', baseDir: BETA_DIR, name: 'Beta Child', parentId: sharedParentId, updatedAt: '2026-10-24T08:30:00.000Z' },
      22,
    );
    useProjectStore.setState({
      projectTasksMap: new Map([
        [ALPHA_DIR, [firstParent, firstChild]],
        [BETA_DIR, [secondParent, secondChild]],
      ]),
    });
    openSwitcher();

    const alphaRow = rowFor('Alpha Child');
    const betaRow = rowFor('Beta Child');
    expect(within(alphaRow).getByText('Alpha Parent')).toBeInTheDocument();
    expect(within(alphaRow).queryByText('Beta Parent')).toBeNull();
    expect(within(betaRow).getByText('Beta Parent')).toBeInTheDocument();
    expect(within(betaRow).queryByText('Alpha Parent')).toBeNull();
  });

  it('renders top-level, missing-parent, and self-parent tasks without parent decoration and keeps them clickable', () => {
    const fixtures = [
      makeTask({ id: 'top-level', name: 'Top Level', parentId: null, updatedAt: '2026-10-24T09:00:00.000Z' }, 1),
      makeTask({ id: 'missing-parent', name: 'Missing Parent', parentId: 'does-not-exist', updatedAt: '2026-10-24T08:00:00.000Z' }, 2),
      makeTask({ id: 'self-parent', name: 'Self Parent', parentId: 'self-parent', updatedAt: '2026-10-24T07:00:00.000Z' }, 3),
    ];
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, fixtures]]) });
    openSwitcher();

    for (const fixture of fixtures) {
      const row = rowFor(fixture.name);
      expect(row.querySelector('span[aria-hidden="true"]')).toBeNull();
      expect(row.textContent).not.toContain('Subdirectory');
    }

    const missingRow = rowFor('Missing Parent');
    fireEvent.click(missingRow);
    expect(useTaskNavigationStore.getState().pendingActivation?.taskId).toBe('missing-parent');
  });

  it('retains parent context when filtering by the child key, while a parent title finds only the parent task', () => {
    const parent = makeTask(
      {
        id: 'archived-parent',
        name: 'Unique Archived Parent',
        archived: true,
        updatedAt: '2026-10-24T07:00:00.000Z',
        metadata: summaryMetadata('Unique parent title', ['parent topic'], 'parent preview'),
      },
      1,
    );
    const child = makeTask(
      {
        id: 'child',
        name: 'Unique Child',
        parentId: parent.id,
        updatedAt: '2026-10-24T09:00:00.000Z',
        metadata: summaryMetadata('Unique child title', ['child topic'], 'child preview'),
      },
      2,
    );
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, [parent, child]]]) });
    openSwitcher();

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'ALP-002' } });
    expect(rows()).toHaveLength(1);
    const childRow = rows()[0];
    expect(within(childRow).getByText('Unique Archived Parent')).toBeInTheDocument();
    expect(within(childRow).getByText('Unique Child')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Unique Archived Parent' } });
    expect(rows()).toHaveLength(1);
    const parentRow = rows()[0];
    expect(within(parentRow).getByText('Unique Archived Parent')).toBeInTheDocument();
    expect(within(parentRow).getByText(/parent preview/)).toBeInTheDocument();
    expect(within(parentRow).queryByText('Unique Child')).toBeNull();
    expect(within(parentRow).queryByText(/child preview/)).toBeNull();

    fireEvent.click(parentRow);
    expect(useTaskNavigationStore.getState().pendingActivation?.taskId).toBe(parent.id);
  });

  it('finds a task by part of its id without showing the id', () => {
    const target = makeTask({ id: '9d904984-1111-2222-3333-444455556666', name: 'Target Task', updatedAt: '2026-10-24T09:00:00.000Z' }, 1);
    const other = makeTask({ id: 'other-task', name: 'Other Task', updatedAt: '2026-10-24T08:00:00.000Z' }, 2);
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, [target, other]]]) });
    openSwitcher();

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '9d904984' } });
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByText('Target Task')).toBeInTheDocument();
    expect(rows()[0].textContent).not.toContain('9d904984');
  });

  it("expands the selected child's topics rather than adding a parent's topics", () => {
    const parent = makeTask(
      {
        id: 'parent',
        name: 'Parent',
        archived: true,
        metadata: summaryMetadata('Parent summary', ['parent topic one', 'parent topic two'], 'parent preview'),
      },
      1,
    );
    const child = makeTask(
      {
        id: 'child',
        name: 'Child',
        parentId: parent.id,
        metadata: summaryMetadata('Child summary', ['child topic one', 'child topic two'], 'child preview'),
      },
      2,
    );
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, [parent, child]]]) });
    openSwitcher();

    const input = screen.getByRole('textbox');
    const row = rows()[0];
    expect(within(row).getByText('child topic two')).toBeInTheDocument();
    expect(within(row).queryByText('child topic one')).toBeNull();
    expect(within(row).queryByText('parent topic one')).toBeNull();
    expect(within(row).queryByText('parent topic two')).toBeNull();

    fireEvent.keyDown(input, { key: 'Tab' });
    expect(within(rows()[0]).getByText('child topic one')).toBeInTheDocument();
    expect(within(rows()[0]).queryByText('parent topic one')).toBeNull();
    expect(within(rows()[0]).queryByText('parent topic two')).toBeNull();
  });

  it('shows a parent title even without a task number', () => {
    const parent = makeTask({ id: 'parent', name: 'Parent Without Number', archived: true }, null);
    const child = makeTask({ id: 'child', name: 'Child', parentId: parent.id }, 2);
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, [parent, child]]]) });
    openSwitcher();

    const row = rows()[0];
    expect(within(row).getByText('Parent Without Number')).toBeInTheDocument();
    expect(within(row).getByText('ALP-002')).toBeInTheDocument();
    expect(within(row).queryByText('ALP-001')).toBeNull();
  });

  it.each([
    [GENERATING_TASK_NAME, 'taskNavigation.generatingName'],
    ['', 'taskNavigation.untitled'],
  ])('uses the existing fallback label for a %s task name', (name, fallback) => {
    const task = makeTask({ id: `task-${fallback}`, name, updatedAt: '2026-10-24T09:00:00.000Z' }, 1);
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, [task]]]) });
    openSwitcher();

    expect(screen.getByText(fallback)).toBeInTheDocument();
    fireEvent.click(screen.getByText(fallback));
    expect(useTaskNavigationStore.getState().pendingActivation?.taskId).toBe(task.id);
  });
});

describe('QuickSwitcher', () => {
  beforeEach(() => {
    resetStores();
  });

  it('hides Done tasks by default and toggles them while retaining focus', () => {
    const tasks = [
      makeTask({ id: 'done', name: 'Done Task', state: DefaultTaskState.Done, updatedAt: '2026-10-24T09:00:00.000Z' }),
      makeTask({ id: 'todo', name: 'Todo Task', state: DefaultTaskState.Todo, updatedAt: '2026-10-24T08:00:00.000Z' }),
      makeTask({ id: 'progress', name: 'In Progress Task', state: DefaultTaskState.InProgress, updatedAt: '2026-10-24T07:00:00.000Z' }),
    ];
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, tasks]]) });
    openSwitcher();
    const toggle = screen.getByRole('checkbox', { name: 'taskNavigation.quickSwitcher.hideDone' });
    expect(toggle).toBeChecked();
    expect(screen.queryByText('Done Task')).toBeNull();
    expect(screen.getByText('Todo Task')).toBeInTheDocument();
    expect(screen.getByText('In Progress Task')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByText('Done Task')).toBeInTheDocument();
    expect(screen.getByText('Todo Task')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveFocus();
    fireEvent.click(toggle);
    expect(screen.queryByText('Done Task')).toBeNull();
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  it('filters Done and active tasks without losing the filter when toggled', () => {
    const tasks = [
      makeTask({ id: 'done', name: 'Common Done', state: DefaultTaskState.Done, updatedAt: '2026-10-24T09:00:00.000Z' }),
      makeTask({ id: 'todo', name: 'Common Todo', state: DefaultTaskState.Todo, updatedAt: '2026-10-24T08:00:00.000Z' }),
    ];
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, tasks]]) });
    openSwitcher();
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Common' } });
    expect(screen.queryByText('Common Done')).toBeNull();
    expect(screen.getByText('Common Todo')).toBeInTheDocument();
    const toggle = screen.getByRole('checkbox', { name: 'taskNavigation.quickSwitcher.hideDone' });
    fireEvent.click(toggle);
    expect(screen.getByText('Common Done')).toBeInTheDocument();
    expect(input).toHaveValue('Common');
    fireEvent.click(toggle);
    expect(screen.queryByText('Common Done')).toBeNull();
    expect(input).toHaveValue('Common');
  });

  it('limits filtered results to 30 after filtering eligible tasks', () => {
    const tasks = [
      ...Array.from({ length: 30 }, (_, index) =>
        makeTask({
          id: `done-${index}`,
          name: `Common Done ${index}`,
          state: DefaultTaskState.Done,
          updatedAt: new Date(Date.UTC(2026, 9, 24, 10, index)).toISOString(),
        }),
      ),
      ...Array.from({ length: 31 }, (_, index) =>
        makeTask({
          id: `todo-${index}`,
          name: `Common Todo ${index}`,
          state: DefaultTaskState.Todo,
          updatedAt: new Date(Date.UTC(2026, 9, 24, 9, index)).toISOString(),
        }),
      ),
    ];
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, tasks]]) });
    openSwitcher();
    expect(rows()).toHaveLength(30);
    expect(rows().every((row) => row.textContent?.includes('Common Todo'))).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Common' } });
    expect(rows()).toHaveLength(30);
    expect(rows().every((row) => row.textContent?.includes('Common Todo'))).toBe(true);
  });

  it('wraps selection across 35 tasks and activates the last row', () => {
    const epoch = Date.parse('2026-10-24T10:00:00.000Z');
    const tasks = Array.from({ length: 35 }, (_, index) =>
      makeTask({
        id: `task-${index}`,
        name: `Task ${index}`,
        updatedAt: new Date(epoch - index * 60000).toISOString(),
      }),
    );
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, tasks]]) });
    openSwitcher();
    expect(rows()).toHaveLength(30);
    expect(rows()[0]).toHaveTextContent('Task 0');
    expect(rows()[29]).toHaveTextContent('Task 29');
    expect(screen.queryByText('Task 30')).toBeNull();
    const lastRow = rows()[29];
    const scrollSpy = vi.spyOn(lastRow, 'scrollIntoView');
    const input = screen.getByRole('textbox');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useTaskNavigationStore.getState().pendingActivation?.taskId).toBe('task-29');
    scrollSpy.mockRestore();
  });

  it('resets selection when Done visibility changes', () => {
    const done = makeTask({ id: 'done', name: 'Done', state: DefaultTaskState.Done, updatedAt: '2026-10-24T10:00:00.000Z' });
    const first = makeTask({ id: 'first', name: 'First', updatedAt: '2026-10-24T09:00:00.000Z' });
    const second = makeTask({ id: 'second', name: 'Second', updatedAt: '2026-10-24T08:00:00.000Z' });
    useProjectStore.setState({ projectTasksMap: new Map([[ALPHA_DIR, [done, first, second]]]) });
    openSwitcher();
    const input = screen.getByRole('textbox');
    const toggle = screen.getByRole('checkbox', { name: 'taskNavigation.quickSwitcher.hideDone' });
    fireEvent.click(toggle);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.click(toggle);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useTaskNavigationStore.getState().pendingActivation?.taskId).toBe('first');
  });
});
