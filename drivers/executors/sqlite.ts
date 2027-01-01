import type Database from "better-sqlite3";
import type { ReadOnlyExecOptions, ReadOnlyExecResult, SqlExecutor, SqlRunResult } from "../types";
import type { StudioRow } from "../../core/types";
import { StudioError } from "../../core/errors";
import { mapDriverError, mapReadOnlyError, readOnlyTimeoutError } from "./errors";
import { optionalImport } from "../../core/optional-import";

// Native better-sqlite3 executor. better-sqlite3 itself is synchronous —
// every call is wrapped in a resolved/rejected Promise to satisfy the async
// SqlExecutor contract shared by every other engine. No network involved,
// so error mapping only covers file-open/lock failures. `better-sqlite3` is
// loaded lazily (see ../../core/optional-import.ts) so importing this file
// never requires it to be installed until actually opening a sqlite file —
// it's also the one native module most likely to be absent (it needs a
// working native build toolchain), so this matters most here.

export interface SqliteExecutorOptions {
  filePath: string;
  sqliteOptions?: Database.Options;
}

export interface SqliteExecutorHandle {
  executor: SqlExecutor;
  close: () => Promise<void>;
}

// Integers are read as BigInt, because better-sqlite3 rounds the ones past 2^53
// otherwise. Those that fit a JS number are turned back into one.
function exactIntegers<T extends unknown[] | StudioRow>(row: T): T {
  const cells = row as Record<string, unknown>;
  for (const key of Object.keys(cells)) {
    const v = cells[key];
    if (typeof v === "bigint" && Number.isSafeInteger(Number(v))) cells[key] = Number(v);
  }
  return row;
}

export async function createSqliteExecutor(options: SqliteExecutorOptions): Promise<SqliteExecutorHandle> {
  // better-sqlite3 is a CJS `export =` module — its module-namespace type has
  // no `.default`, but Node's real ESM/CJS interop at runtime does add one;
  // typed by hand against the `Database` class import above instead of
  // `typeof import(...)` to match what's actually there at runtime.
  const { default: DatabaseCtor } = (await optionalImport<{ default: typeof Database }>("better-sqlite3"));

  let db: Database.Database;
  try {
    db = new DatabaseCtor(options.filePath, options.sqliteOptions);
  } catch (err) {
    throw mapDriverError("sqlite", err, options.filePath);
  }

  const executor: SqlExecutor = {
    async query(sql: string): Promise<StudioRow[]> {
      try {
        return (db.prepare(sql).safeIntegers(true).all() as StudioRow[]).map(exactIntegers);
      } catch (err) {
        throw mapDriverError("sqlite", err, options.filePath);
      }
    },
    async execute(sql: string): Promise<number> {
      try {
        return db.prepare(sql).run().changes;
      } catch (err) {
        throw mapDriverError("sqlite", err, options.filePath);
      }
    },
    async run(sql: string): Promise<SqlRunResult> {
      try {
        const stmt = db.prepare(sql);
        if (!stmt.reader) return { columns: null, rows: [], rowsAffected: stmt.run().changes };
        const columns = stmt.columns().map((c) => c.name);
        const rows = (stmt.raw(true).safeIntegers(true).all() as unknown[][]).map(exactIntegers);
        return { columns, rows, rowsAffected: stmt.readonly ? 0 : rows.length };
      } catch (err) {
        throw mapDriverError("sqlite", err, options.filePath);
      }
    },
    async transaction(statements: string[]): Promise<void> {
      try {
        db.transaction((stmts: string[]) => {
          for (const sql of stmts) db.exec(sql);
        })(statements);
      } catch (err) {
        throw mapDriverError("sqlite", err, options.filePath);
      }
    },

    // Read-only path (see SqlExecutor.readOnlyQuery). better-sqlite3 is
    // synchronous, so nothing else can run on this handle between the
    // PRAGMA and its restore. PRAGMA query_only = ON makes SQLite refuse
    // every write (temp tables included); BEGIN ... ROLLBACK wraps it anyway;
    // statements that return no rows (ATTACH, VACUUM INTO - which query_only
    // does NOT stop) are refused before they run. Rows are read one at a
    // time and reading stops after maxRows+1.
    // LIMITATION: better-sqlite3 has no way to interrupt a running statement
    // (no sqlite3_interrupt / progress handler), so the time limit is only
    // checked between rows. A single slow step - a big aggregate, an endless
    // recursive CTE feeding COUNT(*) - blocks this process until it finishes.
    async readOnlyQuery(sql: string, { maxRows, timeoutMs }: ReadOnlyExecOptions): Promise<ReadOnlyExecResult> {
      if (db.inTransaction) throw new StudioError(409, "The SQLite connection is busy with another transaction", "READ_ONLY_BUSY");
      const deadline = Date.now() + timeoutMs;
      const previous = db.pragma("query_only", { simple: true });
      db.pragma("query_only = ON");
      try {
        db.exec("BEGIN");
        const stmt = db.prepare(sql);
        if (!stmt.reader) throw new StudioError(422, "Only statements that return rows are allowed in read-only mode", "READ_ONLY_VIOLATION");
        stmt.raw(true).safeIntegers(true);
        const columns = stmt.columns().map((c) => c.name);
        const rows: unknown[][] = [];
        let truncated = false;
        for (const row of stmt.iterate() as IterableIterator<unknown[]>) {
          if (rows.length === maxRows) {
            truncated = true;
            break; // ends the iterator, which resets the statement
          }
          rows.push(exactIntegers(row));
          if (Date.now() > deadline) throw readOnlyTimeoutError(timeoutMs);
        }
        return { columns, rows, truncated };
      } catch (err) {
        throw err instanceof StudioError ? err : mapReadOnlyError("sqlite", err, [], timeoutMs);
      } finally {
        try {
          if (db.inTransaction) db.exec("ROLLBACK");
        } finally {
          db.pragma(`query_only = ${previous ? "ON" : "OFF"}`);
        }
      }
    },
  };

  return {
    executor,
    close: async () => {
      db.close();
    },
  };
}
