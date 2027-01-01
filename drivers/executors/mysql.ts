import type { FieldPacket, PoolConnection, PoolOptions } from "mysql2/promise";
import type { ReadOnlyExecOptions, ReadOnlyExecResult, SqlExecutor, SqlRunResult } from "../types";
import type { StudioRow } from "../../core/types";
import { StudioError } from "../../core/errors";
import { parseExactJson } from "../../core/exact-json";
import { mapDriverError, mapReadOnlyError, readOnlyTimeoutError } from "./errors";
import { optionalImport } from "../../core/optional-import";

const POOL_ONLY_OPTIONS = ["connectionLimit", "waitForConnections", "queueLimit", "maxIdle", "idleTimeout"];

// Streams one statement's rows (as arrays) off the pinned connection and
// stops reading after maxRows+1, so a huge result is never held in memory.
// After a cut-off the connection is mid-result; the caller destroys it.
// The promise wrapper's `.connection` is the callback-style core connection
// at runtime (its typings say otherwise); only its streaming query is used.
interface CoreQuery {
  on(event: string, listener: (...args: never[]) => void): CoreQuery;
}
interface CoreConnection {
  query(options: { sql: string; rowsAsArray: boolean; supportBigNumbers: boolean; bigNumberStrings: boolean; dateStrings: boolean }): CoreQuery;
  pause(): void;
}

const JSON_COLUMN = 245;

/** Reads JSON columns, which arrive as text (jsonStrings below), in place. */
function readJson(rows: unknown, fields: unknown): void {
  if (!Array.isArray(rows) || !Array.isArray(fields)) return;
  (fields as FieldPacket[]).forEach((field, at) => {
    if (field?.columnType !== JSON_COLUMN) return;
    for (const row of rows as Record<string | number, unknown>[]) {
      const key = Array.isArray(row) ? at : field.name;
      if (typeof row[key] === "string") row[key] = parseExactJson(row[key]);
    }
  });
}

function streamRows(conn: PoolConnection, sql: string, maxRows: number): Promise<ReadOnlyExecResult> {
  return new Promise((resolve, reject) => {
    const core = conn.connection as unknown as CoreConnection;
    let columns: string[] = [];
    let columnFields: FieldPacket[] = [];
    const rows: unknown[][] = [];
    let done = false;
    // BIGINT as exact strings and DATE/DATETIME as the stored text: no
    // precision loss past 2^53 and no timezone shift for the AI reading it.
    const query = core.query({ sql, rowsAsArray: true, supportBigNumbers: true, bigNumberStrings: true, dateStrings: true });
    query.on("fields", (fields: FieldPacket[] | undefined) => {
      // A statement without a result set (OK packet) emits "fields" with nothing.
      if (!Array.isArray(fields) || columns.length > 0) return;
      columns = fields.map((f) => f.name);
      columnFields = fields;
    });
    query.on("result", (row: unknown) => {
      if (done || !Array.isArray(row)) return; // a non-row result (OK packet) carries no data
      if (rows.length === maxRows) {
        done = true;
        core.pause();
        readJson(rows, columnFields);
        resolve({ columns, rows, truncated: true });
        return;
      }
      rows.push(row);
    });
    query.on("error", (err: unknown) => {
      if (!done) {
        done = true;
        reject(err);
      }
    });
    query.on("end", () => {
      if (!done) {
        done = true;
        readJson(rows, columnFields);
        resolve({ columns, rows, truncated: false });
      }
    });
  });
}

// Native mysql2 executor — the reference SqlExecutor for the mysql dialect
// when there's no host ORM to borrow a client from. Same shape as every
// other executor: query/execute/transaction. `mysql2` is loaded lazily (see
// ../../core/optional-import.ts) so importing this file never requires it
// to be installed until actually building a mysql executor.

export interface MysqlExecutorOptions extends PoolOptions {}

export interface MysqlExecutorHandle {
  executor: SqlExecutor;
  close: (timeoutMs?: number) => Promise<void>;
}

export async function createMysqlExecutor(options: MysqlExecutorOptions): Promise<MysqlExecutorHandle> {
  const mysql = await optionalImport<typeof import("mysql2/promise")>("mysql2/promise");
  const target = `${options.host ?? "localhost"}:${options.port ?? 3306}/${options.database ?? ""}`;
  // Dates as the stored text and whole numbers past 2^53 as exact strings.
  // mysql2's defaults (JS Date, JS number) shift the first by this machine's
  // zone and round the second, and a save then wrote the wrong value back.
  // JSON comes as text too, see readJson.
  const pool = mysql.createPool({ dateStrings: true, supportBigNumbers: true, jsonStrings: true, ...options });

  const executor: SqlExecutor = {
    async query(sql: string): Promise<StudioRow[]> {
      try {
        const [rows, fields] = await pool.query(sql);
        readJson(rows, fields);
        return rows as StudioRow[];
      } catch (err) {
        throw mapDriverError("mysql", err, target);
      }
    },
    async execute(sql: string): Promise<number> {
      try {
        const [result] = await pool.query(sql);
        return (result as { affectedRows?: number }).affectedRows ?? 0;
      } catch (err) {
        throw mapDriverError("mysql", err, target);
      }
    },
    async run(sql: string): Promise<SqlRunResult> {
      try {
        const [result, fields] = (await pool.query({ sql, rowsAsArray: true })) as unknown as [unknown, unknown];
        // CALL gives a list: each result set of the procedure, then an OK packet. The first set is the one shown.
        const several = Array.isArray(fields) && fields.some((f) => f === undefined || Array.isArray(f));
        const results = several ? (result as unknown[]) : [result];
        const fieldLists = several ? (fields as unknown[]) : [fields];
        const at = fieldLists.findIndex((f) => Array.isArray(f));
        results.forEach((rows, i) => readJson(rows, fieldLists[i]));
        const ok = results.find((r) => !Array.isArray(r)) as { affectedRows?: number } | undefined;
        return {
          columns: at === -1 ? null : (fieldLists[at] as FieldPacket[]).map((f) => f.name),
          rows: at === -1 ? [] : (results[at] as unknown[][]),
          rowsAffected: ok?.affectedRows ?? 0,
        };
      } catch (err) {
        throw mapDriverError("mysql", err, target);
      }
    },
    async transaction(statements: string[]): Promise<void> {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        for (const sql of statements) await conn.query(sql);
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw mapDriverError("mysql", err, target);
      } finally {
        conn.release();
      }
    },

    // Read-only path (see SqlExecutor.readOnlyQuery). One pinned connection:
    //   SET SESSION transaction_read_only = ON   - a READ ONLY transaction
    //       alone lets DDL through (MySQL commits implicitly, then runs the
    //       DDL); the session flag makes the server refuse it.
    //   sql_mode without ANSI_QUOTES / NO_BACKSLASH_ESCAPES, so the server
    //       lexes quotes the way core/readonly-gate.ts does.
    //   MAX_EXECUTION_TIME = timeout + 1 s       - server-side backstop (SELECT only)
    //   START TRANSACTION READ ONLY
    //   <sql> streamed; stop reading after maxRows+1 rows
    // A client-side timer at timeoutMs sends KILL QUERY from a separate
    // connection (it also stops SLEEP, which MAX_EXECUTION_TIME would just
    // cut short with a normal result). The connection is always DESTROYED
    // afterwards rather than returned: that drops the transaction, session
    // variables, user variables and named locks in one go, so the pool only
    // ever hands out fresh, clean connections.
    async readOnlyQuery(sql: string, { maxRows, timeoutMs }: ReadOnlyExecOptions): Promise<ReadOnlyExecResult> {
      const secrets = [options.password];
      if (options.multipleStatements) {
        throw new StudioError(501, "Read-only queries need a MySQL connection without multipleStatements", "READ_ONLY_UNSUPPORTED");
      }
      let conn: PoolConnection;
      try {
        const connecting = pool.getConnection();
        let waited: ReturnType<typeof setTimeout> | undefined;
        conn = await Promise.race([
          connecting,
          new Promise<never>((_, reject) => {
            waited = setTimeout(() => {
              connecting.then((c) => c.release(), () => {});
              reject(new StudioError(503, "No database connection became free in time", "SQL_TIMEOUT"));
            }, timeoutMs);
          }),
        ]).finally(() => clearTimeout(waited));
      } catch (err) {
        throw err instanceof StudioError ? err : mapReadOnlyError("mysql", err, secrets, timeoutMs);
      }

      // Mutated from timer callbacks, so kept in an object rather than narrowed locals.
      const state: { timedOut: boolean; killing: Promise<void> | null; finished: boolean } = { timedOut: false, killing: null, finished: false };
      let timer: ReturnType<typeof setTimeout> | undefined;
      let backstop: ReturnType<typeof setTimeout> | undefined;
      try {
        try {
          await conn.query("SET SESSION transaction_read_only = ON");
        } catch {
          await conn.query("SET SESSION tx_read_only = ON"); // MariaDB / MySQL < 5.7.20; if this fails too, fail closed
        }
        await conn.query(
          "SET SESSION sql_mode = TRIM(BOTH ',' FROM REPLACE(REPLACE(REPLACE(CONCAT(',', @@SESSION.sql_mode, ','), ',ANSI_QUOTES,', ','), ',NO_BACKSLASH_ESCAPES,', ','), ',ANSI,', ','))",
        );
        try {
          await conn.query(`SET SESSION MAX_EXECUTION_TIME = ${timeoutMs + 1_000}`);
        } catch {
          /* not on MariaDB; the client-side KILL below still applies */
        }
        await conn.query("START TRANSACTION READ ONLY");

        const threadId = conn.threadId;
        timer = setTimeout(() => {
          state.timedOut = true;
          state.killing = killQuery(threadId);
        }, timeoutMs);
        const work = streamRows(conn, sql, maxRows);
        work.catch(() => {});
        const result = await Promise.race([
          work,
          new Promise<never>((_, reject) => {
            backstop = setTimeout(() => reject(readOnlyTimeoutError(timeoutMs)), timeoutMs + 3_000);
          }),
        ]);
        if (state.timedOut) throw readOnlyTimeoutError(timeoutMs);
        state.finished = !result.truncated;
        return result;
      } catch (err) {
        if (state.timedOut) throw readOnlyTimeoutError(timeoutMs);
        throw err instanceof StudioError ? err : mapReadOnlyError("mysql", err, secrets, timeoutMs);
      } finally {
        clearTimeout(timer);
        clearTimeout(backstop);
        if (state.finished) await conn.query("ROLLBACK").catch(() => {});
        if (state.killing) await state.killing;
        conn.destroy();
      }
    },
  };

  // KILL QUERY must come from another connection. A dedicated one (not the
  // pool) so a full pool can't delay it; best effort, bounded to 3 s.
  async function killQuery(threadId: number | null): Promise<void> {
    if (!threadId) return;
    const connectionOptions: Record<string, unknown> = { ...options };
    for (const key of POOL_ONLY_OPTIONS) delete connectionOptions[key];
    const attempt = (async () => {
      const killer = await mysql.createConnection(connectionOptions);
      try {
        await killer.query(`KILL QUERY ${Number(threadId)}`);
      } finally {
        killer.destroy();
      }
    })();
    await Promise.race([attempt.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3_000))]);
  }

  return {
    executor,
    close: (timeoutMs = 5_000) =>
      Promise.race([
        pool.end(),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]),
  };
}
