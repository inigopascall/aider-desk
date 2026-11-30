import { devtools } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

import type { OpenEditorFile } from '@/components/Workspace/FileEditorTabs';

import { getTabKey } from '@/components/Workspace/FileEditorTabs';

type ProjectEditorState = {
  openFiles: OpenEditorFile[];
  activeTabKey: string | null;
  isEditorOpen: boolean;
};

type FileEditorStore = {
  projectsMap: Map<string, ProjectEditorState>;

  openFile: (projectDir: string, path: string, taskId: string) => void;
  openEditor: (projectDir: string) => void;
  closeTab: (projectDir: string, tabKey: string) => void;
  closeTabs: (projectDir: string, tabKeys: string[]) => void;
  setActiveFile: (projectDir: string, tabKey: string) => void;
  closeEditor: (projectDir: string) => void;
  cleanupProject: (projectDir: string) => void;
};

const PERSIST_KEY = 'file-editor-open-files';

type PersistedState = Record<string, Pick<ProjectEditorState, 'openFiles' | 'activeTabKey'>>;

type LegacyPersistedEntry = {
  openFiles?: OpenEditorFile[];
  activeTabKey?: string | null;
  activeFilePath?: string | null;
};

const loadPersistedState = (): Record<string, LegacyPersistedEntry> => {
  try {
    const stored = localStorage.getItem(PERSIST_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
};

const savePersistedState = (state: PersistedState) => {
  try {
    localStorage.setItem(PERSIST_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors.
  }
};

const normalizeState = (state: ProjectEditorState): ProjectEditorState => {
  if (state.openFiles.length === 0) {
    return { ...state, activeTabKey: null };
  }
  if (!state.activeTabKey || !state.openFiles.some((file) => getTabKey(file) === state.activeTabKey)) {
    return { ...state, activeTabKey: getTabKey(state.openFiles[state.openFiles.length - 1]) };
  }
  return state;
};

const getProjectState = (projectsMap: Map<string, ProjectEditorState>, projectDir: string): ProjectEditorState =>
  projectsMap.get(projectDir) ?? { openFiles: [], activeTabKey: null, isEditorOpen: false };

const withProjectState = (projectsMap: Map<string, ProjectEditorState>, projectDir: string, projectState: ProjectEditorState) => {
  const nextMap = new Map(projectsMap);
  nextMap.set(projectDir, projectState);
  const persisted: PersistedState = {};
  for (const [dir, state] of nextMap) {
    persisted[dir] = { openFiles: state.openFiles, activeTabKey: state.activeTabKey };
  }
  savePersistedState(persisted);
  return nextMap;
};

const initialProjectsMap = new Map<string, ProjectEditorState>(
  Object.entries(loadPersistedState()).map(([projectDir, persisted]) => [
    projectDir,
    normalizeState({
      openFiles: persisted.openFiles ?? [],
      activeTabKey: persisted.activeTabKey ?? persisted.activeFilePath ?? null,
      isEditorOpen: false,
    }),
  ]),
);

const DEVTOOLS_OPTIONS = {
  name: 'FileEditorStore',
  enabled: import.meta.env.DEV,
  serialize: {
    options: {
      map: true,
      set: true,
    },
  },
};

export const useFileEditorStore = createWithEqualityFn<FileEditorStore>()(
  devtools(
    (set) => ({
      projectsMap: initialProjectsMap,

      openFile: (projectDir, path, taskId) =>
        set((state) => {
          const projectState = getProjectState(state.projectsMap, projectDir);
          const tabKey = getTabKey({ path, taskId });
          const openFiles = projectState.openFiles.some((file) => getTabKey(file) === tabKey)
            ? projectState.openFiles
            : [...projectState.openFiles, { path, taskId }];
          return {
            projectsMap: withProjectState(
              state.projectsMap,
              projectDir,
              normalizeState({ ...projectState, openFiles, activeTabKey: tabKey, isEditorOpen: true }),
            ),
          };
        }),

      openEditor: (projectDir) =>
        set((state) => {
          const projectState = getProjectState(state.projectsMap, projectDir);
          return {
            projectsMap: withProjectState(state.projectsMap, projectDir, { ...projectState, isEditorOpen: true }),
          };
        }),

      closeTab: (projectDir, tabKey) =>
        set((state) => {
          const projectState = getProjectState(state.projectsMap, projectDir);
          if (!projectState.openFiles.some((file) => getTabKey(file) === tabKey)) {
            return state;
          }
          const openFiles = projectState.openFiles.filter((file) => getTabKey(file) !== tabKey);
          return {
            projectsMap: withProjectState(state.projectsMap, projectDir, normalizeState({ ...projectState, openFiles })),
          };
        }),

      closeTabs: (projectDir, tabKeys) =>
        set((state) => {
          if (tabKeys.length === 0) {
            return state;
          }
          const projectState = getProjectState(state.projectsMap, projectDir);
          const keysSet = new Set(tabKeys);
          const openFiles = projectState.openFiles.filter((file) => !keysSet.has(getTabKey(file)));
          if (openFiles.length === projectState.openFiles.length) {
            return state;
          }
          return {
            projectsMap: withProjectState(state.projectsMap, projectDir, normalizeState({ ...projectState, openFiles })),
          };
        }),

      setActiveFile: (projectDir, tabKey) =>
        set((state) => {
          const projectState = getProjectState(state.projectsMap, projectDir);
          return {
            projectsMap: withProjectState(state.projectsMap, projectDir, { ...projectState, activeTabKey: tabKey, isEditorOpen: true }),
          };
        }),

      closeEditor: (projectDir) =>
        set((state) => {
          const projectState = getProjectState(state.projectsMap, projectDir);
          if (!projectState.isEditorOpen) {
            return state;
          }
          return {
            projectsMap: withProjectState(state.projectsMap, projectDir, { ...projectState, isEditorOpen: false }),
          };
        }),

      cleanupProject: (projectDir) =>
        set((state) => {
          if (!state.projectsMap.has(projectDir)) {
            return state;
          }
          const nextMap = new Map(state.projectsMap);
          nextMap.delete(projectDir);
          const persisted: PersistedState = {};
          for (const [dir, projectState] of nextMap) {
            persisted[dir] = { openFiles: projectState.openFiles, activeTabKey: projectState.activeTabKey };
          }
          savePersistedState(persisted);
          return { projectsMap: nextMap };
        }),
    }),
    DEVTOOLS_OPTIONS,
  ),
);

export const useProjectEditorState = (projectDir: string): ProjectEditorState => useFileEditorStore((state) => getProjectState(state.projectsMap, projectDir));

export const useFileEditorActions = () => useFileEditorStore.getState();
