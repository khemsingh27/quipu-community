import { StudioError } from "../../core/errors";
import { analyzeReadOnlySql, type ReadOnlyEngine } from "../../core/readonly-gate";
import type { ReadOnlyQueryResult } from "../types";
import type { SqlDriverContext } from "./context";
import { namedRows } from "./result-rows";

const READ_ONLY_ENGINES: ReadOnlyEngine[] = ["postgres", "mysql", "sqlite"];
const READ_ONLY_DEFAULT_ROWS = 200;
const READ_ONLY_MAX_ROWS = 1000;
const READ_ONLY_DEFAULT_TIMEOUT_MS = 15_000;
const READ_ONLY_MAX_TIMEOUT_MS = 60_000;

export type ReadOnlyMethods = ReturnType<typeof createReadOnlyMethods>;

export function createReadOnlyMethods(ctx: SqlDriverContext) {
  const { exec, dialect } = ctx;

  return {
    // Untrusted read-only SQL (MCP bridge). Two layers: the code gate here,
    // then the executor's read-only, always-rolled-back transaction. The
    // engine specifics (pinning, timeouts, row cap) live in the executor.
    async queryReadOnly(sql: string, opts?: { maxRows?: number; timeoutMs?: number }): Promise<ReadOnlyQueryResult> {
      const engine = dialect.engine as ReadOnlyEngine;
      if (!READ_ONLY_ENGINES.includes(engine) || !exec.readOnlyQuery) {
        throw new StudioError(501, `Read-only queries are not supported for this ${dialect.engine} connection`, "READ_ONLY_UNSUPPORTED");
      }
      const checked = analyzeReadOnlySql(sql, engine);
      if (!checked.ok) throw new StudioError(422, checked.reason, "READ_ONLY_VIOLATION");

      const clamp = (value: number | undefined, fallback: number, cap: number): number =>
        typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.min(Math.floor(value), cap) : fallback;
      const maxRows = clamp(opts?.maxRows, READ_ONLY_DEFAULT_ROWS, READ_ONLY_MAX_ROWS);
      const timeoutMs = clamp(opts?.timeoutMs, READ_ONLY_DEFAULT_TIMEOUT_MS, READ_ONLY_MAX_TIMEOUT_MS);

      const started = Date.now();
      const result = await exec.readOnlyQuery(checked.statement, { maxRows, timeoutMs, isQuery: checked.isQuery });
      const { columns, rows } = namedRows(result.columns, result.rows.slice(0, maxRows));
      return {
        columns,
        rows,
        rowCount: rows.length,
        truncated: result.truncated || result.rows.length > maxRows,
        elapsedMs: Date.now() - started,
      };
    },
  };
}
