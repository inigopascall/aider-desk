import fs from 'fs/promises';
import path from 'path';

import {
  ContextFile,
  ContextMessage,
  GlobalSearchMessageHit,
  GlobalSearchResponse,
  SEARCH_SNIPPET_MATCH_END,
  SEARCH_SNIPPET_MATCH_START,
  SEARCH_TASK_ROW_MESSAGE_ID,
  SettingsData,
  TaskContext,
  TaskData,
  formatTaskKey,
  getProjectPrefix,
  getTaskNavigationSettings,
} from '@common/types';
import { compareBaseDirs } from '@common/utils';

import { getTaskNavigationManager } from './instance';

import type { Task } from '@/task';

import { AIDER_DESK_TASKS_DIR } from '@/constants';
import { migrateContextV1toV2 } from '@/task/migrations/v1-to-v2';

/*
 * Lets the agent's task tools reach tasks in every project: a search across all of them through the task search index,
 * and finding and reading a task outside the current project. A task of a project that is not open is read from its
 * files and never loaded, because loading a project writes to its folder.
 */

const DEFAULT_SEARCH_LIMIT = 10;
const CHARACTERS_PER_TOKEN = 4;

/** A task the agent asked for: the live task of an open project, or the saved data of a task in a project that is not open. */
export type LocatedTask = { kind: 'open'; baseDir: string; task: Task } | { kind: 'disk'; baseDir: string; data: TaskData };

export type TaskLookup = { found: LocatedTask } | { error: string };

/** Task ids are folder names; an id that could reach outside the tasks folder is refused. */
const isSafeTaskId = (taskId: string): boolean => /^[A-Za-z0-9_-]+$/.test(taskId);

const getTaskDir = (baseDir: string, taskId: string): string => path.join(baseDir, AIDER_DESK_TASKS_DIR, taskId);

export const readTaskDataFromDisk = async (baseDir: string, taskId: string): Promise<TaskData | null> => {
  if (!isSafeTaskId(taskId)) {
    return null;
  }
  try {
    const parsed = JSON.parse(await fs.readFile(path.join(getTaskDir(baseDir, taskId), 'settings.json'), 'utf8')) as TaskData;
    return { ...parsed, id: taskId, baseDir };
  } catch {
    return null;
  }
};

/** The conversation and context files of a saved task, as the task would load them. */
export const readTaskContextFromDisk = async (baseDir: string, taskId: string): Promise<{ messages: ContextMessage[]; files: ContextFile[] }> => {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(getTaskDir(baseDir, taskId), 'context.json'), 'utf8');
  } catch {
    return { messages: [], files: [] };
  }
  if (!raw.trim()) {
    return { messages: [], files: [] };
  }
  let context = JSON.parse(raw) as TaskContext;
  if ((context.version ?? 1) === 1) {
    context = migrateContextV1toV2(taskId, context);
  }
  return { messages: context.contextMessages ?? [], files: context.contextFiles ?? [] };
};

const listSubtaskIdsOnDisk = async (baseDir: string, parentId: string): Promise<string[]> => {
  let names: string[];
  try {
    const entries = await fs.readdir(path.join(baseDir, AIDER_DESK_TASKS_DIR), { withFileTypes: true });
    names = entries.filter((entry) => entry.isDirectory() && entry.name !== parentId).map((entry) => entry.name);
  } catch {
    return [];
  }
  const ids: string[] = [];
  for (const name of names) {
    const data = await readTaskDataFromDisk(baseDir, name);
    if (data?.parentId === parentId) {
      ids.push(name);
    }
  }
  return ids;
};

const openTask = (task: Task): TaskLookup => ({ found: { kind: 'open', baseDir: task.project.baseDir, task } });

const notFound = (taskId: string, where: string): TaskLookup => ({ error: `Task with ID ${taskId} not found ${where}.` });

/**
 * Finds a task in any project. With projectDir, only that project is searched. Without it, the current project comes
 * first, then the open projects and the projects in the task search index.
 */
export const locateTask = async (currentTask: Task, taskId: string, projectDir?: string): Promise<TaskLookup> => {
  if (!isSafeTaskId(taskId)) {
    return notFound(taskId, 'in any project');
  }
  const currentProject = currentTask.getProject();
  const isCurrentProject = (baseDir: string): boolean => !!currentProject.baseDir && compareBaseDirs(baseDir, currentProject.baseDir);
  const manager = getTaskNavigationManager();

  const findInProject = async (baseDir: string): Promise<TaskLookup> => {
    const liveTask = isCurrentProject(baseDir) ? currentProject.getTask(taskId) : manager?.getOpenTask(baseDir, taskId);
    if (liveTask) {
      return openTask(liveTask);
    }
    const data = await readTaskDataFromDisk(baseDir, taskId);
    return data ? { found: { kind: 'disk', baseDir, data } } : notFound(taskId, `in project ${baseDir}`);
  };

  if (projectDir) {
    if (!path.isAbsolute(projectDir)) {
      return { error: `projectDir must be an absolute path, got: ${projectDir}` };
    }
    return findInProject(projectDir);
  }

  const ownTask = currentProject.getTask(taskId);
  if (ownTask) {
    return openTask(ownTask);
  }

  const otherDirs = manager ? (await manager.findTaskProjectDirs(taskId)).filter((baseDir) => !isCurrentProject(baseDir)) : [];
  if (otherDirs.length === 0) {
    return notFound(taskId, 'in the current project or the task search index. If you know its project directory, pass it as projectDir');
  }
  if (otherDirs.length > 1) {
    return { error: `Task ID ${taskId} exists in ${otherDirs.length} projects: ${otherDirs.join(', ')}. Pass one of them as projectDir.` };
  }
  return findInProject(otherDirs[0]);
};

export const getLocatedTaskData = (located: LocatedTask): TaskData => (located.kind === 'open' ? located.task.task : located.data);

export const getLocatedTaskMessages = async (located: LocatedTask): Promise<ContextMessage[]> =>
  located.kind === 'open' ? located.task.getContextMessages() : (await readTaskContextFromDisk(located.baseDir, located.data.id)).messages;

/** Enabled context files only, as for an open task. */
export const getLocatedTaskContextFiles = async (located: LocatedTask): Promise<ContextFile[]> =>
  located.kind === 'open'
    ? located.task.getContextFiles()
    : (await readTaskContextFromDisk(located.baseDir, located.data.id)).files.filter((file) => !file.disabled);

export const getLocatedSubtaskIds = async (located: LocatedTask): Promise<string[]> => {
  if (located.kind === 'open') {
    const taskId = located.task.task.id;
    return (await located.task.project.getTasks()).filter((candidate) => candidate.parentId === taskId).map((candidate) => candidate.id);
  }
  return listSubtaskIdsOnDisk(located.baseDir, located.data.id);
};

const formatSnippet = (snippet: string): string =>
  snippet.split(SEARCH_SNIPPET_MATCH_START).join('**').split(SEARCH_SNIPPET_MATCH_END).join('**').replace(/\s+/g, ' ').trim();

const getHitLabel = (hit: GlobalSearchMessageHit): string => (hit.messageId === SEARCH_TASK_ROW_MESSAGE_ID || hit.role === 'task' ? 'title/topics' : hit.role);

/** The global search response as text for the agent, with the task id and project directory that get_task and get_task_message take. */
export const formatGlobalSearchResponse = (response: GlobalSearchResponse, settings: SettingsData): string => {
  const { status, results } = response;
  if (status.state === 'disabled') {
    return 'The task search index is turned off (Settings → Tasks → Task Navigation), so tasks cannot be searched across projects. To search one task, pass its taskId.';
  }
  if (status.state === 'error') {
    return `The task search index failed: ${status.error ?? 'unknown error'}. To search one task, pass its taskId.`;
  }

  const notes: string[] = [];
  if (status.state === 'indexing') {
    notes.push(`the index is still being built (${status.tasksIndexed} of ${status.tasksTotal} tasks), so some tasks may be missing`);
  }
  if (!status.conceptSearchAvailable) {
    notes.push('keyword matches only');
  }
  const noteText = notes.length > 0 ? ` Note: ${notes.join('; ')}.` : '';

  if (results.length === 0) {
    return `No tasks match "${response.query}".${noteText}`;
  }

  const navigationSettings = getTaskNavigationSettings(settings);
  const lines = [
    `${results.length} task(s) match "${response.query}", best match first.${noteText}`,
    'Read a task with get_task or get_task_message, passing its taskId and projectDir.',
    '',
  ];
  results.forEach((result, index) => {
    const key = result.taskNumber ? `${formatTaskKey(getProjectPrefix(result.baseDir, navigationSettings), result.taskNumber)} ` : '';
    const details = [result.state ? `state ${result.state}` : '', result.archived ? 'archived' : '', result.updatedAt ? `updated ${result.updatedAt}` : '']
      .filter(Boolean)
      .join(', ');
    lines.push(`${index + 1}. ${key}"${result.name || 'Untitled'}"${details ? ` (${details})` : ''}`);
    lines.push(`   taskId: ${result.taskId}`);
    lines.push(`   projectDir: ${result.baseDir}`);
    result.hits.forEach((hit) => lines.push(`   - [${getHitLabel(hit)}] ${formatSnippet(hit.snippet)}`));
    lines.push('');
  });
  return lines.join('\n').trimEnd();
};

/** Searches the conversations of every task in every project through the task search index. */
export const searchAllTasks = async (query: string, limit: number | undefined, settings: SettingsData): Promise<string> => {
  const manager = getTaskNavigationManager();
  if (!manager) {
    return 'The task search index is not available, so tasks cannot be searched across projects. To search one task, pass its taskId.';
  }
  return formatGlobalSearchResponse(await manager.search(query, limit ?? DEFAULT_SEARCH_LIMIT), settings);
};

export const limitToTokens = (text: string, maxTokens: number): string => {
  const maxCharacters = Math.max(0, maxTokens) * CHARACTERS_PER_TOKEN;
  return text.length <= maxCharacters ? text : `${text.slice(0, maxCharacters)}\n… (truncated at about ${maxTokens} tokens)`;
};
