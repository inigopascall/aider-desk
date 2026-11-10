import { describe, expect, it } from 'vitest';
import { TaskData } from '@common/types';

import { compositeTaskKey, getMostRecentlySelectedTask } from '../utils';

const makeTask = (id: string, baseDir: string, lastSelectedAt?: string): TaskData => ({ id, baseDir, name: id, lastSelectedAt }) as TaskData;

describe('task-navigation selection helpers', () => {
  it('builds a composite key from baseDir and task id', () => {
    expect(compositeTaskKey('/project', 'abc')).toBe('/project:abc');
  });

  it('returns the newest lastSelectedAt across open projects', () => {
    const map = new Map<string, TaskData[]>([
      ['/p1', [makeTask('a', '/p1', '2026-01-01T00:00:00.000Z'), makeTask('b', '/p1', '2026-01-03T00:00:00.000Z')]],
      ['/p2', [makeTask('c', '/p2', '2026-01-02T00:00:00.000Z')]],
    ]);
    expect(getMostRecentlySelectedTask(map, null)?.id).toBe('b');
  });

  it('excludes the currently active task so repeated toggles alternate', () => {
    const map = new Map<string, TaskData[]>([['/p1', [makeTask('a', '/p1', '2026-01-03T00:00:00.000Z'), makeTask('b', '/p1', '2026-01-02T00:00:00.000Z')]]]);
    expect(getMostRecentlySelectedTask(map, '/p1:a')?.id).toBe('b');
    expect(getMostRecentlySelectedTask(map, '/p1:b')?.id).toBe('a');
  });

  it('ignores tasks without lastSelectedAt and returns null when no candidate remains', () => {
    const map = new Map<string, TaskData[]>([
      ['/p1', [makeTask('a', '/p1'), makeTask('b', '/p1', '2026-01-02T00:00:00.000Z')]],
      ['/p2', [makeTask('c', '/p2')]],
    ]);
    expect(getMostRecentlySelectedTask(map, '/p1:b')).toBeNull();
  });
});
