import { DatabaseSync } from 'node:sqlite';

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

import { DataManager } from '../data-manager';

vi.mock('@/logger', () => ({
  default: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('@/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/constants')>()),
  DB_FILE_PATH: ':memory:',
}));

const getDb = (manager: DataManager): DatabaseSync => (manager as unknown as { db: DatabaseSync }).db;

/** Inserts a message row with an explicit CURRENT_TIMESTAMP-format ('YYYY-MM-DD HH:MM:SS') UTC timestamp. */
const insertMessage = (manager: DataManager, id: string, timestamp: string): void => {
  getDb(manager)
    .prepare('INSERT INTO messages (id, timestamp, type, project, model, message_content_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, timestamp, 'assistant', '/project', 'gpt-x', '{}');
};

describe('DataManager - queryUsageData date bounds', () => {
  let dataManager: DataManager;

  beforeEach(() => {
    vi.clearAllMocks();
    dataManager = new DataManager();
    dataManager.init();
  });

  afterEach(() => {
    dataManager.close();
  });

  it('returns every row in the range, including the whole from-date and to-date rows up to the bound', () => {
    insertMessage(dataManager, 'before-range', '2026-10-31 23:00:00');
    insertMessage(dataManager, 'from-date-morning', '2026-11-01 08:30:00');
    insertMessage(dataManager, 'mid-range', '2026-11-03 10:15:00');
    insertMessage(dataManager, 'to-date-before-bound', '2026-11-05 11:59:59');
    insertMessage(dataManager, 'to-date-at-bound', '2026-11-05 12:00:00');
    insertMessage(dataManager, 'to-date-after-bound', '2026-11-05 13:30:00');

    const rows = dataManager.queryUsageData(new Date('2026-11-01T00:00:00.000Z'), new Date('2026-11-05T12:00:00.000Z'));

    expect(rows.map((row) => row.timestamp)).toEqual(['2026-11-05 12:00:00', '2026-11-05 11:59:59', '2026-11-03 10:15:00', '2026-11-01 08:30:00']);
  });

  it('returns exactly the rows of a single-day range with times', () => {
    insertMessage(dataManager, 'day-start-before', '2026-11-05 08:00:00');
    insertMessage(dataManager, 'at-from', '2026-11-05 09:00:00');
    insertMessage(dataManager, 'mid-day', '2026-11-05 12:30:00');
    insertMessage(dataManager, 'at-to', '2026-11-05 17:00:00');
    insertMessage(dataManager, 'day-end-after', '2026-11-05 18:00:00');

    const rows = dataManager.queryUsageData(new Date('2026-11-05T09:00:00.000Z'), new Date('2026-11-05T17:00:00.000Z'));

    expect(rows.map((row) => row.timestamp)).toEqual(['2026-11-05 17:00:00', '2026-11-05 12:30:00', '2026-11-05 09:00:00']);
  });
});
