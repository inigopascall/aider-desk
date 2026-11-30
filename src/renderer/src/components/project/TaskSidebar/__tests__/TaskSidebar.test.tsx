import { ReactNode } from 'react';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TaskData } from '@common/types';

import { TaskSidebar } from '../TaskSidebar';

import { render } from '@/__tests__/render';
import { useTask } from '@/contexts/TasksContext';
import { useOptimizedTaskState, EMPTY_TASK_STATE } from '@/stores/taskStore';
import { createMockTaskContext } from '@/__tests__/mocks/contexts';
import { useTaskNavigationStore } from '@/stores/taskNavigationStore';
import { globalMockApi } from '@/__tests__/mocks/api';

vi.mock('@/contexts/ApiContext', () => ({ useApi: () => globalMockApi }));

// Mock @tanstack/react-virtual
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: vi.fn(({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({
        index: i,
        start: i * 28,
        size: 28,
        key: i,
      })),
    getTotalSize: () => count * 28,
    scrollToOffset: vi.fn(),
    scrollToIndex: vi.fn(),
    measureElement: vi.fn(),
    isScrolling: false,
  })),
}));

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

// Mock useTask context
vi.mock('@/contexts/TasksContext', () => ({
  useTask: vi.fn(),
}));

// Mock useExtensions hook
vi.mock('@/contexts/ExtensionsContext', () => ({
  useExtensions: vi.fn(() => ({
    componentProps: {
      projectDir: '/test/project',
      task: null,
      agentProfile: null,
    },
  })),
}));

// Mock ExtensionComponentWrapper to avoid API context requirement
vi.mock('@/components/extensions/ExtensionComponentWrapper', () => ({
  ExtensionComponentWrapper: () => null,
}));

// Mock useTaskState from taskStore
vi.mock('@/stores/taskStore', () => ({
  useOptimizedTaskState: vi.fn(() => EMPTY_TASK_STATE),
  useTaskState: vi.fn(),
  useTaskQuestion: vi.fn(() => null),
  EMPTY_TASK_STATE: {
    loading: false,
    loaded: false,
    tokensInfo: null,
    question: null,
    todoItems: [],
    aiderTotalCost: 0,
    contextFiles: [],
    aiderModelsData: null,
  },
}));

interface IconButtonProps {
  onClick?: () => void;
  icon: ReactNode;
  tooltip?: string;
}

// Mock IconButton and other components if needed
vi.mock('@/components/common/IconButton', () => ({
  IconButton: ({ onClick, icon, tooltip }: IconButtonProps) => (
    <button onClick={onClick} title={tooltip}>
      {icon}
    </button>
  ),
}));

describe('TaskSidebar', () => {
  const mockTasks = [
    { id: 'task-1', name: 'Task 1', createdAt: '2023-01-01T00:00:00Z', updatedAt: '2023-01-01T00:00:00Z' },
    { id: 'task-2', name: 'Task 2', createdAt: '2023-01-02T00:00:00Z', updatedAt: '2023-01-02T00:00:00Z' },
  ] as TaskData[];

  beforeEach(() => {
    vi.mocked(useTask).mockReturnValue(createMockTaskContext());
    vi.mocked(useOptimizedTaskState).mockReturnValue(EMPTY_TASK_STATE);
  });

  it('renders a list of tasks', () => {
    render(<TaskSidebar loading={false} tasks={mockTasks} activeTaskId="task-1" onTaskSelect={vi.fn()} isCollapsed={false} onToggleCollapse={vi.fn()} />);

    expect(screen.getByText('Task 1')).toBeInTheDocument();
    expect(screen.getByText('Task 2')).toBeInTheDocument();
  });

  it('calls onTaskSelect when a task is clicked', () => {
    const onTaskSelect = vi.fn();
    render(<TaskSidebar loading={false} tasks={mockTasks} activeTaskId="task-1" onTaskSelect={onTaskSelect} isCollapsed={false} onToggleCollapse={vi.fn()} />);

    fireEvent.click(screen.getByText('Task 2'));
    expect(onTaskSelect).toHaveBeenCalledWith('task-2');
  });

  it('calls createNewTask when plus button is clicked', () => {
    const createNewTask = vi.fn();
    render(
      <TaskSidebar
        loading={false}
        tasks={mockTasks}
        activeTaskId="task-1"
        onTaskSelect={vi.fn()}
        createNewTask={createNewTask}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('create-task-button'));
    expect(createNewTask).toHaveBeenCalled();
  });

  it('uses read-only single selection and hides task creation controls', () => {
    const onTaskSelect = vi.fn();
    render(
      <TaskSidebar
        loading={false}
        tasks={mockTasks}
        readonly={true}
        activeTaskId="task-1"
        onTaskSelect={onTaskSelect}
        createNewTask={vi.fn()}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('create-task-button')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Task 2'), { ctrlKey: true });
    expect(onTaskSelect).toHaveBeenCalledWith('task-2');
  });

  it('opens the quick switcher and global search from the header buttons', () => {
    useTaskNavigationStore.setState({ quickSwitcherOpen: false, globalSearchOpen: false });
    render(<TaskSidebar loading={false} tasks={mockTasks} activeTaskId="task-1" onTaskSelect={vi.fn()} isCollapsed={false} onToggleCollapse={vi.fn()} />);

    fireEvent.click(screen.getByTestId('search-toggle-button'));
    expect(useTaskNavigationStore.getState().quickSwitcherOpen).toBe(true);

    fireEvent.click(screen.getByTestId('global-search-button'));
    expect(useTaskNavigationStore.getState().globalSearchOpen).toBe(true);
    expect(useTaskNavigationStore.getState().quickSwitcherOpen).toBe(false);

    useTaskNavigationStore.setState({ quickSwitcherOpen: false, globalSearchOpen: false });
  });

  it('sorts tasks by updatedAt descending', () => {
    const tasks = [
      { id: 'task-1', name: 'Task 1', createdAt: '2023-01-01T00:00:00Z', updatedAt: '2023-01-01T00:00:00Z' },
      { id: 'task-2', name: 'Task 2', createdAt: '2023-01-02T00:00:00Z', updatedAt: '2023-01-02T00:00:00Z' },
    ] as TaskData[];

    const { container } = render(
      <TaskSidebar loading={false} tasks={tasks} activeTaskId="task-2" onTaskSelect={vi.fn()} isCollapsed={false} onToggleCollapse={vi.fn()} />,
    );

    const taskItems = container.querySelectorAll('[data-task-id]');
    expect(taskItems[0]).toHaveAttribute('data-task-id', 'task-2');
    expect(taskItems[1]).toHaveAttribute('data-task-id', 'task-1');
  });

  it('hides archived tasks by default', () => {
    const tasks = [
      { id: 'task-1', name: 'Task 1', archived: false },
      { id: 'task-2', name: 'Task 2', archived: true },
    ] as TaskData[];

    render(<TaskSidebar loading={false} tasks={tasks} activeTaskId="task-1" onTaskSelect={vi.fn()} isCollapsed={false} onToggleCollapse={vi.fn()} />);

    expect(screen.getByText('Task 1')).toBeInTheDocument();
    expect(screen.queryByText('Task 2')).not.toBeInTheDocument();
  });

  it('renders grouped persistent task menu actions', async () => {
    const updateTask = vi.fn().mockResolvedValue(undefined);
    const task = {
      id: 'task-1',
      name: 'Task 1',
      baseDir: '/test/project',
      aiderTotalCost: 0,
      agentTotalCost: 0,
      mainModel: 'test-provider/test-model',
      createdAt: '2023-01-01T00:00:00Z',
      updatedAt: '2023-01-01T00:00:00Z',
      state: 'TODO',
      metadata: { existing: 'value' },
    } as TaskData;

    render(
      <TaskSidebar
        loading={false}
        tasks={[task]}
        activeTaskId={task.id}
        onTaskSelect={vi.fn()}
        updateTask={updateTask}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('task-menu-trigger-task-1'));

    expect(screen.getByText('taskSidebar.changeState')).toBeInTheDocument();
    expect(screen.getByText('taskSidebar.highlightTask')).toBeInTheDocument();
    const getMenuStateText = (state: string) => {
      const matches = screen.getAllByText(`taskState.${state}`);
      return matches[matches.length - 1];
    };

    expect(getMenuStateText('TODO')).toBeInTheDocument();
    expect(getMenuStateText('READY_FOR_IMPLEMENTATION')).toBeInTheDocument();
    expect(getMenuStateText('READY_FOR_REVIEW')).toBeInTheDocument();
    expect(getMenuStateText('MORE_INFO_NEEDED')).toBeInTheDocument();
    expect(getMenuStateText('COME_BACK_LATER')).toBeInTheDocument();
    expect(getMenuStateText('DONE')).toBeInTheDocument();
    expect(screen.queryByText('#E74C3C')).not.toBeInTheDocument();
    expect(getMenuStateText('READY_FOR_REVIEW')).toHaveClass('text-success-light');
    expect(getMenuStateText('MORE_INFO_NEEDED')).toHaveClass('text-error');
    expect(getMenuStateText('COME_BACK_LATER')).toHaveClass('text-pink-400');
    expect(getMenuStateText('READY_FOR_REVIEW')).toHaveClass('border-border-dark-light', 'bg-bg-tertiary-emphasis');

    fireEvent.click(getMenuStateText('DONE'));
    await waitFor(() => {
      expect(updateTask).toHaveBeenCalledWith(task.id, { state: 'DONE' });
    });
    expect(screen.getByText('taskSidebar.changeState')).toBeInTheDocument();
    expect(screen.getByText('taskSidebar.highlightTask')).toBeInTheDocument();

    const colorCell = screen.getByTestId('task-highlight-color-#E74C3C');
    fireEvent.click(colorCell);
    await waitFor(() => {
      expect(updateTask).toHaveBeenCalledWith(task.id, {
        metadata: { existing: 'value', highlightColor: '#E74C3C' },
      });
    });
    expect(screen.getByText('taskSidebar.changeState')).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    await waitFor(() => {
      expect(screen.queryByText('taskSidebar.changeState')).not.toBeInTheDocument();
    });
  });

  it('closes the task menu when Rename is clicked', async () => {
    const task = {
      id: 'task-1',
      name: 'Task 1',
      createdAt: '2023-01-01T00:00:00Z',
      updatedAt: '2023-01-01T00:00:00Z',
      state: 'todo',
    } as TaskData;

    render(
      <TaskSidebar
        loading={false}
        tasks={[task]}
        activeTaskId={task.id}
        onTaskSelect={vi.fn()}
        updateTask={vi.fn().mockResolvedValue(undefined)}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('task-menu-trigger-task-1'));

    expect(screen.getByText('taskSidebar.rename')).toBeInTheDocument();

    fireEvent.click(screen.getByText('taskSidebar.rename'));

    await waitFor(() => {
      expect(screen.queryByText('taskSidebar.rename')).not.toBeInTheDocument();
    });
  });

  it('closes the task menu when Delete task is clicked', async () => {
    const task = {
      id: 'task-1',
      name: 'Task 1',
      createdAt: '2023-01-01T00:00:00Z',
      updatedAt: '2023-01-01T00:00:00Z',
      state: 'todo',
    } as TaskData;

    render(
      <TaskSidebar
        loading={false}
        tasks={[task]}
        activeTaskId={task.id}
        onTaskSelect={vi.fn()}
        updateTask={vi.fn().mockResolvedValue(undefined)}
        deleteTask={vi.fn().mockResolvedValue(undefined)}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('task-menu-trigger-task-1'));

    expect(screen.getByText('taskSidebar.deleteTask')).toBeInTheDocument();

    fireEvent.click(screen.getByText('taskSidebar.deleteTask'));

    await waitFor(() => {
      expect(screen.queryByText('taskSidebar.deleteTask')).not.toBeInTheDocument();
    });
  });
});
