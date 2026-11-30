import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';

import { UsageReportData, UsageDataRow } from '@common/types';

import logger from '@/logger';
import { DB_FILE_PATH, DB_JOURNAL_MODE, DB_SYNCHRONOUS } from '@/constants';
import { isDiagnosticsEnabled, recordDbWrite } from '@/diagnostics';

/**
 * messages.timestamp stores UTC text in SQLite's CURRENT_TIMESTAMP format
 * ('YYYY-MM-DD HH:MM:SS'). ISO strings ('…THH:MM:SS.sssZ') compare incorrectly
 * against that as plain text — every row of the from-date sorts below the
 * lower bound — so query bounds are converted to the stored format.
 */
const toSqliteUtcTimestamp = (date: Date): string => date.toISOString().slice(0, 19).replace('T', ' ');

/**
 * Manages the application's database connection and structure.
 * This class is responsible for initializing the database, creating necessary tables,
 * and providing a method to close the connection.
 */
export class DataManager {
  private readonly db: DatabaseSync;

  /**
   * Constructs a new DataManager instance, opening a database connection
   * and ensuring the necessary 'messages' table exists.
   */
  constructor() {
    // Initialize the database connection.
    // The verbose option logs all SQL statements to the console, which is useful for debugging.
    this.db = new DatabaseSync(DB_FILE_PATH);

    // WAL mode keeps readers from blocking the single synchronous writer and avoids the
    // per-commit rollback-journal create/fsync/delete cycle. synchronous=NORMAL drops the
    // per-commit fsync (checkpoints still fsync), which is safe in WAL: committed
    // transactions survive application crashes and the database cannot corrupt; only the
    // last few transactions may be lost on OS crash/power loss, which the agent-execution
    // journal's checkpoint/replay recovery already tolerates.
    //
    // Both pragmas are overridable (AIDER_DESK_DB_JOURNAL_MODE / AIDER_DESK_DB_SYNCHRONOUS)
    // for diagnostics only, e.g. reverting to DELETE/FULL to approximate slow-I/O platforms.
    // The values are validated against an allowlist in constants before reaching here.
    this.db.exec(`PRAGMA journal_mode = ${DB_JOURNAL_MODE}`);
    this.db.exec(`PRAGMA synchronous = ${DB_SYNCHRONOUS}`);
    this.db.exec('PRAGMA busy_timeout = 5000');
    logger.info('Database pragmas applied', { journalMode: DB_JOURNAL_MODE, synchronous: DB_SYNCHRONOUS });
  }

  public init() {
    try {
      logger.info('Initializing database...');
      const initSql = `
        CREATE TABLE IF NOT EXISTS messages
        (
          id                   TEXT PRIMARY KEY,
          timestamp            DATETIME DEFAULT CURRENT_TIMESTAMP,
          type                 TEXT NOT NULL,
          project              TEXT NOT NULL,
          task_id              TEXT,
          model                TEXT NOT NULL,
          input_tokens         INTEGER,
          output_tokens        INTEGER,
          cache_write_tokens   INTEGER,
          cache_read_tokens    INTEGER,
          cost                 REAL,
          message_content_json TEXT
        );

        CREATE TABLE IF NOT EXISTS agent_execution_journal
        (
          project TEXT NOT NULL,
          task_id TEXT NOT NULL,
          prompt_context_id TEXT NOT NULL,
          state_json TEXT NOT NULL,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          heartbeat_at DATETIME,
          PRIMARY KEY (project, task_id, prompt_context_id)
        );

        CREATE TABLE IF NOT EXISTS extension_state
        (
          extension_id TEXT NOT NULL,
          key          TEXT NOT NULL,
          value        TEXT NOT NULL,
          updated_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (extension_id, key)
        );
      `;

      this.db.exec(initSql);

      this.runMigrations();

      logger.info('Database initialized successfully');
    } catch (error) {
      logger.error('Failed to initialize database:', error);
    }
  }

  /**
   * Applies pending schema migrations for existing databases.
   * Each migration must be idempotent, as this runs on every startup.
   */
  private runMigrations(): void {
    const columns = this.db.prepare('PRAGMA table_info(messages)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'task_id')) {
      this.db.exec('ALTER TABLE messages ADD COLUMN task_id TEXT');
      logger.info("Added 'task_id' column to 'messages' table");
    }

    const journalColumns = this.db.prepare('PRAGMA table_info(agent_execution_journal)').all() as { name: string }[];
    if (!journalColumns.some((column) => column.name === 'heartbeat_at')) {
      this.db.exec('ALTER TABLE agent_execution_journal ADD COLUMN heartbeat_at DATETIME');
      logger.info("Added 'heartbeat_at' column to 'agent_execution_journal' table");
    }
  }

  public getAgentExecutions(project: string, taskId: string): string[] {
    const rows = this.db.prepare('SELECT state_json FROM agent_execution_journal WHERE project = ? AND task_id = ?').all(project, taskId) as {
      state_json: string;
    }[];
    return rows.map((row) => row.state_json);
  }

  public saveAgentExecution(project: string, taskId: string, promptContextId: string, state: string): void {
    const start = isDiagnosticsEnabled() ? performance.now() : 0;
    this.db
      .prepare(
        `INSERT INTO agent_execution_journal (project, task_id, prompt_context_id, state_json)
      VALUES (?, ?, ?, ?) ON CONFLICT(project, task_id, prompt_context_id)
      DO UPDATE SET state_json = excluded.state_json, updated_at = CURRENT_TIMESTAMP`,
      )
      .run(project, taskId, promptContextId, state);
    if (start) {
      recordDbWrite('agent_execution', state.length, performance.now() - start);
    }
  }

  public touchAgentExecutions(project: string, taskId: string): void {
    this.db.prepare('UPDATE agent_execution_journal SET heartbeat_at = CURRENT_TIMESTAMP WHERE project = ? AND task_id = ?').run(project, taskId);
  }

  public getAgentHeartbeatAt(project: string, taskId: string): Map<string, number> {
    const rows = this.db
      .prepare('SELECT prompt_context_id, heartbeat_at FROM agent_execution_journal WHERE project = ? AND task_id = ?')
      .all(project, taskId) as { prompt_context_id: string; heartbeat_at: string | null }[];
    return new Map(
      rows.filter((row) => row.heartbeat_at !== null).map((row) => [row.prompt_context_id, new Date(row.heartbeat_at!.replace(' ', 'T') + 'Z').getTime()]),
    );
  }

  public deleteAgentExecution(project: string, taskId: string, promptContextId: string): void {
    this.db.prepare('DELETE FROM agent_execution_journal WHERE project = ? AND task_id = ? AND prompt_context_id = ?').run(project, taskId, promptContextId);
  }

  public cleanupAgentExecutions(project: string, retainedTaskIds: string[]): number {
    const retainedTasks = new Set(retainedTaskIds);
    const journalTasks = this.db.prepare('SELECT DISTINCT task_id FROM agent_execution_journal WHERE project = ?').all(project) as { task_id: string }[];
    const deleteTaskExecutions = this.db.prepare('DELETE FROM agent_execution_journal WHERE project = ? AND task_id = ?');
    let deleted = 0;
    for (const { task_id: taskId } of journalTasks) {
      if (!retainedTasks.has(taskId)) {
        deleted += Number(deleteTaskExecutions.run(project, taskId).changes);
      }
    }
    return deleted;
  }

  /**
   * Saves a message to the database.
   * @param id The unique identifier for the message.
   * @param type The type of the message ('tool' or 'assistant').
   * @param project The project's base directory.
   * @param taskId The task's identifier.
   * @param model The model used for the message.
   * @param usageReport The usage report data.
   * @param content The content of the message.
   */
  public saveMessage(
    id: string,
    type: 'tool' | 'assistant',
    project: string,
    taskId: string,
    model: string,
    usageReport: UsageReportData | undefined,
    content: unknown,
  ): void {
    try {
      const sql = `
      INSERT INTO messages (id, type, project, task_id, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, cost, message_content_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `;

      logger.debug('Saving message to database:', {
        id,
        type,
        project,
        taskId,
        model,
        input_tokens: usageReport?.sentTokens,
        output_tokens: usageReport?.receivedTokens,
        cache_write_tokens: usageReport?.cacheWriteTokens,
        cache_read_tokens: usageReport?.cacheReadTokens,
        cost: usageReport?.messageCost,
        message_content_json: content,
      });

      const contentJson = JSON.stringify(content);
      const start = isDiagnosticsEnabled() ? performance.now() : 0;
      this.db
        .prepare(sql)
        .run(
          id,
          type,
          project,
          taskId,
          model,
          usageReport?.sentTokens ?? null,
          usageReport?.receivedTokens ?? null,
          usageReport?.cacheWriteTokens ?? null,
          usageReport?.cacheReadTokens ?? null,
          usageReport?.messageCost ?? null,
          contentJson,
        );
      if (start) {
        recordDbWrite('message', contentJson.length, performance.now() - start);
      }
    } catch (error) {
      logger.error('Failed to save message:', error);
    }
  }

  /**
   * Closes the database connection.
   * It's important to call this method when the application is shutting down
   * to ensure that all data is saved correctly and resources are released.
   */
  public close(): void {
    if (this.db) {
      this.db.close();
    }
  }

  public queryUsageData(from: Date, to: Date): UsageDataRow[] {
    logger.info(`Querying usage data from ${from.toISOString()} to ${to.toISOString()}`);
    try {
      const sql = `
        SELECT
          timestamp,
          project,
          model,
          input_tokens,
          output_tokens,
          cache_read_tokens,
          cache_write_tokens,
          cost
        FROM messages
        WHERE timestamp >= ? AND timestamp <= ?
        ORDER BY timestamp DESC;
      `;

      const stmt = this.db.prepare(sql);
      const rows = stmt.all(toSqliteUtcTimestamp(from), toSqliteUtcTimestamp(to));
      return rows as unknown as UsageDataRow[];
    } catch (error) {
      logger.error('Failed to query usage data:', error);
      return [];
    }
  }

  public getExtensionState(extensionId: string, key: string): unknown {
    try {
      const sql = 'SELECT value FROM extension_state WHERE extension_id = ? AND key = ?';
      const row = this.db.prepare(sql).get(extensionId, key) as { value: string } | undefined;
      return row ? JSON.parse(row.value) : undefined;
    } catch (error) {
      logger.error(`Failed to get extension state for ${extensionId}/${key}:`, error);
      return undefined;
    }
  }

  public setExtensionState(extensionId: string, key: string, value: unknown): void {
    try {
      const sql = `
        INSERT INTO extension_state (extension_id, key, value, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(extension_id, key) DO UPDATE SET
          value = excluded.value,
          updated_at = CURRENT_TIMESTAMP
      `;
      this.db.prepare(sql).run(extensionId, key, JSON.stringify(value));
    } catch (error) {
      logger.error(`Failed to set extension state for ${extensionId}/${key}:`, error);
      throw error;
    }
  }
}
