import { StudioError } from "../../core/errors";
import { serializeRow } from "../../core/serialize";
import { classifyStatement, hasMultipleStatements, isTransactionCommand, TRANSACTION_COMMAND_MESSAGE } from "../../core/sql-classify";
import { normalizeSqlIdentifiers } from "../../core/sql-normalize";
import type { SqlResult, StructureMutation } from "../../core/types";
import { assertSqlIdentifier, existingName } from "../dialects/shared";
import type { SqlDriverContext } from "./context";
import type { ReadOnlyMethods } from "./readonly";
import type { Introspection } from "./introspection";
import { namedRows } from "./result-rows";
import type { IdentifierLookup } from "./identifiers";

// The most queryReadOnly allows.
const CONSOLE_READ_ONLY_ROWS = 1000;
const CONSOLE_READ_ONLY_MS = 60_000;

/** The SQL console (one statement) and structured DDL changes. Both clear the identifier cache after a change. */
export function createSqlConsoleMethods(ctx: SqlDriverContext, introspection: Introspection, identifiers: IdentifierLookup, readOnly: ReadOnlyMethods) {
  const { exec, dialect } = ctx;
  const { tableExists } = introspection;
  const { identifierMap, clearIdentifierCache } = identifiers;

  return {
    async executeSql(sql: string, opts?: { readOnly?: boolean }): Promise<SqlResult> {
      const trimmed = sql.trim();
      if (!trimmed) throw new StudioError(422, "sql is required", "VALIDATION_ERROR");
      if (isTransactionCommand(trimmed, dialect.engine)) throw new StudioError(422, TRANSACTION_COMMAND_MESSAGE, "TRANSACTION_COMMAND");
      if (hasMultipleStatements(trimmed, dialect.engine)) {
        throw new StudioError(422, "Only one statement at a time is supported", "MULTI_STATEMENT");
      }
      const { kind } = classifyStatement(trimmed);
      const normalized = normalizeSqlIdentifiers(trimmed, await identifierMap());
      const normalizedSql = normalized.changed ? normalized.sql : undefined;

      if (opts?.readOnly) {
        const { columns, rows, truncated } = await readOnly.queryReadOnly(normalized.sql, { maxRows: CONSOLE_READ_ONLY_ROWS, timeoutMs: CONSOLE_READ_ONLY_MS });
        return { statementKind: "READ", columns, rows, truncated, normalizedSql };
      }

      if (exec.run) {
        const result = await exec.run(normalized.sql);
        if (kind === "MUTATING") clearIdentifierCache(); // DDL may have changed names
        const table = result.columns && namedRows(result.columns, result.rows);
        if (kind === "READ") return { statementKind: "READ", columns: table?.columns ?? [], rows: table?.rows ?? [], normalizedSql };
        return { statementKind: "MUTATING", rowsAffected: result.rowsAffected, ...table, normalizedSql };
      }

      if (kind === "READ") {
        const rows = await exec.query(normalized.sql);
        return {
          statementKind: "READ",
          columns: rows.length > 0 ? Object.keys(rows[0]) : [],
          rows: rows.map(serializeRow),
          normalizedSql,
        };
      }
      const rowsAffected = await exec.execute(normalized.sql);
      clearIdentifierCache();
      return { statementKind: "MUTATING", rowsAffected, normalizedSql };
    },

    async mutateStructure(mutation: StructureMutation): Promise<{ sql: string[]; targetName: string }> {
      if (mutation.action !== "createTable" && !(await tableExists(existingName(mutation.tableName, "Table name")))) {
        throw new StudioError(404, `Unknown table: ${mutation.tableName}`, "TABLE_NOT_FOUND");
      }
      const current =
        mutation.action === "alterColumn"
          ? await dialect.columnDefinition?.(exec, existingName(mutation.tableName, "Table name"), existingName(mutation.columnName, "Column name"))
          : undefined;
      const statements = dialect.structureSql(mutation, current);
      if (statements.length === 1) {
        await exec.execute(statements[0]);
      } else if (exec.transaction) {
        await exec.transaction(statements);
      } else {
        for (const s of statements) await exec.execute(s);
      }
      clearIdentifierCache();
      const targetName =
        mutation.action === "renameTable"
          ? assertSqlIdentifier(mutation.newTableName, "New table name")
          : mutation.action === "createTable"
            ? assertSqlIdentifier(mutation.tableName, "Table name")
            : mutation.tableName;
      return { sql: statements, targetName };
    },
  };
}
