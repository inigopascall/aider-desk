import { beforeEach, describe, expect, it } from 'vitest';

import { useFileEditorStore } from '../fileEditorStore';

const PROJECT_DIR = '/project';

describe('fileEditorStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useFileEditorStore.setState({ projectsMap: new Map() });
  });

  it('opens and closes the editor with no files', () => {
    useFileEditorStore.getState().openEditor(PROJECT_DIR);
    expect(useFileEditorStore.getState().projectsMap.get(PROJECT_DIR)).toEqual({
      openFiles: [],
      activeTabKey: null,
      isEditorOpen: true,
    });

    useFileEditorStore.getState().closeEditor(PROJECT_DIR);
    expect(useFileEditorStore.getState().projectsMap.get(PROJECT_DIR)?.isEditorOpen).toBe(false);
  });

  it.each(['closeTab', 'closeTabs'] as const)('keeps the editor open when %s removes the last file', (action) => {
    const store = useFileEditorStore.getState();
    store.openFile(PROJECT_DIR, 'file.ts', 'task-1');
    if (action === 'closeTab') {
      store.closeTab(PROJECT_DIR, 'task-1::file.ts');
    } else {
      store.closeTabs(PROJECT_DIR, ['task-1::file.ts']);
    }
    expect(useFileEditorStore.getState().projectsMap.get(PROJECT_DIR)).toEqual({
      openFiles: [],
      activeTabKey: null,
      isEditorOpen: true,
    });
  });

  it('adds a separate tab when the same file is opened from another task', () => {
    const { openFile, closeEditor } = useFileEditorStore.getState();
    openFile(PROJECT_DIR, 'first.ts', 'task-1');
    openFile(PROJECT_DIR, 'second.ts', 'task-1');
    closeEditor(PROJECT_DIR);

    openFile(PROJECT_DIR, 'first.ts', 'task-2');

    const projectState = useFileEditorStore.getState().projectsMap.get(PROJECT_DIR);
    expect(projectState?.openFiles).toEqual([
      { path: 'first.ts', taskId: 'task-1' },
      { path: 'second.ts', taskId: 'task-1' },
      { path: 'first.ts', taskId: 'task-2' },
    ]);
    expect(projectState?.activeTabKey).toBe('task-2::first.ts');
    expect(projectState?.isEditorOpen).toBe(true);
  });

  it('appends and selects a file that is not already open', () => {
    const { openFile } = useFileEditorStore.getState();
    openFile(PROJECT_DIR, 'first.ts', 'task-1');
    openFile(PROJECT_DIR, 'second.ts', 'task-2');

    const projectState = useFileEditorStore.getState().projectsMap.get(PROJECT_DIR);
    expect(projectState?.openFiles).toEqual([
      { path: 'first.ts', taskId: 'task-1' },
      { path: 'second.ts', taskId: 'task-2' },
    ]);
    expect(projectState?.activeTabKey).toBe('task-2::second.ts');
    expect(projectState?.isEditorOpen).toBe(true);
  });

  it('keeps the active tab selection stable when reopening the same file', () => {
    const { openFile } = useFileEditorStore.getState();
    openFile(PROJECT_DIR, 'first.ts', 'task-1');
    openFile(PROJECT_DIR, 'second.ts', 'task-1');
    useFileEditorStore.getState().setActiveFile(PROJECT_DIR, 'task-1::first.ts');

    openFile(PROJECT_DIR, 'first.ts', 'task-1');

    const projectState = useFileEditorStore.getState().projectsMap.get(PROJECT_DIR);
    expect(projectState?.openFiles).toEqual([
      { path: 'first.ts', taskId: 'task-1' },
      { path: 'second.ts', taskId: 'task-1' },
    ]);
    expect(projectState?.activeTabKey).toBe('task-1::first.ts');
  });

  it('falls back to the last tab after closing the active tab', () => {
    const { openFile, closeTab } = useFileEditorStore.getState();
    openFile(PROJECT_DIR, 'first.ts', 'task-1');
    openFile(PROJECT_DIR, 'second.ts', 'task-1');

    closeTab(PROJECT_DIR, 'task-1::first.ts');

    const projectState = useFileEditorStore.getState().projectsMap.get(PROJECT_DIR);
    expect(projectState?.activeTabKey).toBe('task-1::second.ts');
  });
});
