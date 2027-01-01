import type { CustomTypesConfig, PoolClient, PoolConfig, QueryArrayResult } from "pg";
import type { ReadOnlyExecOptions, ReadOnlyExecResult, SqlExecutor, SqlRunResult } from "../types";
import type { StudioRow } from "../../core/types";
import { StudioError } from "../../core/errors";
import { parseExactJson } from "../../core/exact-json";
import { mapDriverError, mapReadOnlyError, readOnlyTimeoutError } from "./errors";
import { optionalImport } from "../../core/optional-import";

// Native node-postgres executor — the reference SqlExecutor for the postgres
// dialect when there's no host ORM to borrow a client from (see
// ../../integrations/prisma.ts for the ORM-backed alternative). Same shape:
// query/execute/transaction, nothing else.
//
// `pg` is loaded lazily (optionalImport, a bare specifier) rather than
// imported at the top of this file, so importing this module never requires
// `pg` to be installed until a caller actually tries to build a postgres
// executor — see ../../connections/executors.ts, which may need any of
// postgres/mysql/sqlite/ssh2 depending on which connection a user picks.
// Everything imported above is `import type` — erased at compile time, so
// it never needs `pg` resolved at runtime either.

export interface PostgresExecutorOptions extends PoolConfig {}

export interface PostgresExecutorHandle {
  executor: SqlExecutor;
  /** Closes the pool. Races against a timeout so a stuck in-flight query can't hang shutdown. */
  close: (timeoutMs?: number) => Promise<void>;
}

// pg turns date and timestamp values into JS Dates by default. A Date has no
// "no time zone" form, so a stored 10:00 came back shifted by this machine's
// offset and was written back shifted on save; it also drops microseconds.
// Values without a zone are kept as the stored text, and timestamptz becomes a
// UTC ISO string with all its digits. Set per pool, so pg's global parsers and
// any other pg user in the host app are left alone.
const DATE = 1082, TIMESTAMP = 1114, TIMESTAMPTZ = 1184;
const DATE_ARRAY = 1182, TIMESTAMP_ARRAY = 1115, TIMESTAMPTZ_ARRAY = 1185;
const TEXT_ARRAY: number = 1009;
// pg makes objects of these ({ days: 3 }, { x: 1, y: 2 }), which can't be saved
// back, and rounds the items of the two number arrays.
const AS_TEXT = [1186 /* interval */, 600 /* point */, 718 /* circle */];
const AS_TEXT_ARRAY = [1187 /* interval[] */, 1017 /* point[] */, 719 /* circle[] */, 1231 /* numeric[] */, 1016 /* bigint[] */];
const JSON_TYPES = [114 /* json */, 3802 /* jsonb */];

function exactTypes(types: typeof import("pg").types): CustomTypesConfig {
  const parseInstant = types.getTypeParser(TIMESTAMPTZ) as (text: string) => unknown;
  const parseTextArray = types.getTypeParser(TEXT_ARRAY, "text") as (text: string) => (string | null)[];
  const instant = (text: string): string => {
    const date = parseInstant(text);
    const iso = date instanceof Date && !Number.isNaN(date.getTime()) ? date.toISOString() : "";
    // infinity, BC and years past 9999 have no ISO form Postgres accepts back.
    if (!/^\d{4}-/.test(iso)) return text;
    const micros = /\.(\d{4,6})/.exec(text)?.[1];
    return micros ? iso.replace(/\.\d{3}Z$/, `.${micros}Z`) : iso;
  };
  const parsers: Record<number, (text: string) => unknown> = {
    ...Object.fromEntries(AS_TEXT.map((oid) => [oid, (text: string) => text])),
    ...Object.fromEntries(AS_TEXT_ARRAY.map((oid) => [oid, parseTextArray])),
    ...Object.fromEntries(JSON_TYPES.map((oid) => [oid, parseExactJson])),
    [DATE]: (text) => text,
    [TIMESTAMP]: (text) => text,
    [TIMESTAMPTZ]: instant,
    [DATE_ARRAY]: parseTextArray,
    [TIMESTAMP_ARRAY]: parseTextArray,
    [TIMESTAMPTZ_ARRAY]: (text) => parseTextArray(text).map((v) => (v === null ? null : instant(v))),
  };
  return {
    getTypeParser: ((oid: number, format?: "text" | "binary") =>
      (format !== "binary" && parsers[oid]) || types.getTypeParser(oid, format as "text")) as CustomTypesConfig["getTypeParser"],
  };
}

export async function createPostgresExecutor(options: PostgresExecutorOptions): Promise<PostgresExecutorHandle> {
  const { Pool, types } = await optionalImport<typeof import("pg")>("pg");
  const target = `${options.host ?? "localhost"}:${options.port ?? 5432}/${options.database ?? ""}`;
  const pool = new Pool({ types: exactTypes(types), ...options });
  // Idle-client errors (e.g. the network dropping) would otherwise crash the
  // process as an unhandled 'error' event — surface them nowhere but here.
  pool.on("error", () => {});

  const executor: SqlExecutor = {
    async query(sql: string): Promise<StudioRow[]> {
      try {
        return (await pool.query(sql)).rows as StudioRow[];
      } catch (err) {
        throw mapDriverError("postgres", err, target);
      }
    },
    async execute(sql: string): Promise<number> {
      try {
        return (await pool.query(sql)).rowCount ?? 0;
      } catch (err) {
        throw mapDriverError("postgres", err, target);
      }
    },
    async run(sql: string): Promise<SqlRunResult> {
      try {
        const result = await pool.query({ text: sql, rowMode: "array" });
        const fields = result.fields ?? [];
        return { columns: fields.length ? fields.map((f) => f.name) : null, rows: result.rows ?? [], rowsAffected: result.rowCount ?? 0 };
      } catch (err) {
        throw mapDriverError("postgres", err, target);
      }
    },
    async transaction(statements: string[]): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const sql of statements) await client.query(sql);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw mapDriverError("postgres", err, target);
      } finally {
        client.release();
      }
    },

    // Read-only path (see SqlExecutor.readOnlyQuery). One pinned client:
    //   BEGIN READ ONLY
    //   SELECT set_config(...)   - SET LOCAL statement_timeout etc. Being a
    //                              query, it also takes the snapshot, after
    //                              which SET TRANSACTION READ WRITE is refused.
    //   DECLARE cursor FOR <sql>; FETCH maxRows+1   (SELECT/WITH/VALUES/TABLE)
    //   or <sql> as-is, sliced by the driver         (SHOW/EXPLAIN, small output)
    //   ROLLBACK; pg_advisory_unlock_all()           - always
    // Statements go over the extended protocol, which refuses more than one
    // statement per call. standard_conforming_strings is pinned on so the
    // server reads backslashes in '...' the way core/readonly-gate.ts does.
    // A client that misbehaves (backstop timer, failed ROLLBACK) is destroyed
    // instead of going back to the pool.
    async readOnlyQuery(sql: string, { maxRows, timeoutMs, isQuery }: ReadOnlyExecOptions): Promise<ReadOnlyExecResult> {
      const secrets = [options.password as string | undefined];
      let client: PoolClient;
      try {
        // A busy pool must not make the caller wait past its own time limit.
        const connecting = pool.connect();
        let waited: ReturnType<typeof setTimeout> | undefined;
        client = await Promise.race([
          connecting,
          new Promise<never>((_, reject) => {
            waited = setTimeout(() => {
              connecting.then((c) => c.release(), () => {});
              reject(new StudioError(503, "No database connection became free in time", "SQL_TIMEOUT"));
            }, timeoutMs);
          }),
        ]).finally(() => clearTimeout(waited));
      } catch (err) {
        throw err instanceof StudioError ? err : mapReadOnlyError("postgres", err, secrets, timeoutMs);
      }
      let destroy = false;
      let backstop: ReturnType<typeof setTimeout> | undefined;
      const run = async (): Promise<ReadOnlyExecResult> => {
        await client.query("BEGIN READ ONLY");
        await client.query({
          text: "SELECT set_config('statement_timeout', $1, true), set_config('idle_in_transaction_session_timeout', $2, true), set_config('standard_conforming_strings', 'on', true)",
          values: [String(timeoutMs), String(timeoutMs + 5_000)],
        });
        const extended = { queryMode: "extended" } as object;
        let result: QueryArrayResult;
        if (isQuery) {
          await client.query({ text: `DECLARE quipu_readonly NO SCROLL CURSOR FOR ${sql}`, ...extended });
          result = await client.query({ text: `FETCH FORWARD ${maxRows + 1} FROM quipu_readonly`, rowMode: "array" });
        } else {
          result = await client.query({ text: sql, rowMode: "array", ...extended });
        }
        const rows = result.rows ?? [];
        return { columns: (result.fields ?? []).map((f) => f.name), rows: rows.slice(0, maxRows), truncated: rows.length > maxRows };
      };
      try {
        const work = run();
        work.catch(() => {}); // the backstop may win the race; don't leave this rejection unhandled
        return await Promise.race([
          work,
          new Promise<never>((_, reject) => {
            backstop = setTimeout(() => {
              destroy = true;
              reject(readOnlyTimeoutError(timeoutMs));
            }, timeoutMs + 3_000);
          }),
        ]);
      } catch (err) {
        throw err instanceof StudioError ? err : mapReadOnlyError("postgres", err, secrets, timeoutMs);
      } finally {
        clearTimeout(backstop);
        if (!destroy) {
          try {
            await client.query("ROLLBACK");
            await client.query("SELECT pg_advisory_unlock_all()");
          } catch {
            destroy = true;
          }
        }
        client.release(destroy ? true : undefined);
      }
    },
  };

  return {
    executor,
    close: (timeoutMs = 5_000) =>
      Promise.race([
        pool.end(),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]),
  };
}
