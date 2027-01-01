import { StudioError } from "../../core/errors";
import type { FieldKind, StructureMutation } from "../../core/types";
import type { Dialect, DialectColumn, DialectTable, SqlExecutor } from "../types";
import {
  assertSqlIdentifier,
  booleanNumber,
  bufferToHex,
  existingName,
  LIKE_ESCAPE_CLAUSE,
  likePattern,
  normalizeColumnType,
  normalizeDefaultExpression,
  numericLiteral,
  sqlStringLiteral,
} from "./shared";

// SQLite dialect: PRAGMA-based introspection. Column-definition changes
// beyond rename/add/drop aren't expressible in SQLite DDL and are rejected
// with a clear 501 instead of a lossy table rebuild.

const SQLITE_TYPE_ALIASES: Record<string, string> = {
  text: "TEXT",
  varchar: "TEXT",
  char: "TEXT",
  smallint: "INTEGER",
  integer: "INTEGER",
  bigint: "INTEGER",
  numeric: "NUMERIC",
  real: "REAL",
  "double precision": "REAL",
  money: "NUMERIC",
  boolean: "INTEGER",
  date: "TEXT",
  time: "TEXT",
  timestamp: "TEXT",
  timestamptz: "TEXT",
  interval: "TEXT",
  json: "TEXT",
  jsonb: "TEXT",
  uuid: "TEXT",
  inet: "TEXT",
  bytea: "BLOB",
};

function quoteIdent(name: string): string {
  return `"${existingName(name, "Identifier").replace(/"/g, '""')}"`;
}

// SQLite has no real type system — a column's declared type is free text,
// and SQLite itself only ever derives a *storage affinity* from it via the
// substring rules at https://www.sqlite.org/datatype3.html
// #determination_of_column_affinity (rule 1: contains "INT" → INTEGER
// affinity; rule 2: contains "CHAR"/"CLOB"/"TEXT" → TEXT; rule 3: contains
// "BLOB" or is empty → BLOB; rule 4: contains "REAL"/"FLOA"/"DOUB" → REAL;
// rule 5: anything else → NUMERIC). Rule 1 below really is a plain
// substring check on purpose — unlike the equivalent-looking bug this
// session fixed in the Postgres and MySQL dialects (where "integer[]" and
// "point" got wrongly swept up by a loose .includes("int")), a SQLite
// column declared e.g. "POINT" genuinely does get INTEGER affinity from
// SQLite itself, so matching that here is spec-correct, not a shortcut.
//
// Two deliberate departures from the spec: DATE/TIME-flavored TEXT columns
// (what every ORM actually declares for a timestamp, since SQLite has no
// date type) are read as DateTime rather than plain TEXT — SQLite doesn't
// make this distinction, but the edit form is more useful for it. And the
// final fallback here is String, not the spec's NUMERIC — an unrecognized
// declared type is far more likely to hold free text a user typed (SQLite
// puts no constraint on what "anything else" can contain) than a number,
// and a wrongly numeric-locked field is exactly the silent-failure shape
// this session was called in to fix, not something to reintroduce for the
// sake of matching the letter of the affinity spec. The same goes for a
// column with no declared type at all: it can hold anything, and in practice
// that is text and numbers rather than binary.
function kindForDbType(dbType: string): FieldKind {
  const t = dbType.toLowerCase();
  if (t.includes("bool")) return "Boolean";
  if (t.includes("json")) return "Json";
  if (t.includes("int")) return "Int";
  if (t.includes("char") || t.includes("clob") || t.includes("text")) {
    return t.includes("date") || t.includes("time") ? "DateTime" : "String";
  }
  if (t.includes("blob")) return "Bytes";
  if (t.includes("real") || t.includes("floa") || t.includes("doub")) return "Float";
  if (t.includes("dec") || t.includes("numeric")) return "Decimal";
  if (t.includes("date") || t.includes("time")) return "DateTime";
  return "String";
}

// What a column with no declared type is called here ("" says nothing).
const UNTYPED = "any";
// A number written the way SQLite prints it back, so storing it as a number loses nothing.
const PLAIN_NUMBER = /^(?:0|-?[1-9]\d{0,14}|-?(?:0|[1-9]\d{0,8})\.\d{0,5}[1-9])$/;

function columnDef(input: { name: string; type: string; nullable?: boolean; primaryKey?: boolean; unique?: boolean; defaultValue?: string | null }, inlinePk: boolean): string {
  const parts = [quoteIdent(assertSqlIdentifier(input.name, "Column name")), normalizeColumnType(input.type, SQLITE_TYPE_ALIASES)];
  const primaryKey = Boolean(input.primaryKey);
  if (inlinePk && primaryKey) parts.push("PRIMARY KEY");
  if (primaryKey || input.nullable === false) parts.push("NOT NULL");
  const def = normalizeDefaultExpression(input.defaultValue);
  if (def) parts.push(`DEFAULT ${def}`);
  if (input.unique && !primaryKey) parts.push("UNIQUE");
  return parts.join(" ");
}

export const sqliteDialect: Dialect = {
  engine: "sqlite",
  quoteIdent,
  quoteTable: quoteIdent,
  literal: sqlStringLiteral,
  kindForDbType,

  valueLiteral(value, kind, dbType) {
    if (value === null || value === undefined) return "NULL";
    if (kind === "Boolean") return booleanNumber(value);
    if (kind === "Int" || kind === "BigInt" || kind === "Float" || kind === "Decimal") return numericLiteral(value);
    if (kind === "Json") return sqlStringLiteral(typeof value === "string" ? value : JSON.stringify(value));
    if (kind === "Bytes") {
      if (value instanceof Uint8Array) return `X'${bufferToHex(value)}'`;
      throw new StudioError(422, "Binary values must be supplied as bytes", "VALIDATION_ERROR");
    }
    // Only a column with a type turns '5' back into a number by itself.
    if (dbType.toLowerCase() === UNTYPED && PLAIN_NUMBER.test(String(value))) return String(value);
    return sqlStringLiteral(String(value));
  },

  matchCondition(quotedColumn, value, field) {
    // Any column can hold any kind of value, so this goes by the value itself.
    if (typeof value === "number" || typeof value === "boolean") return `${quotedColumn} = ${Number(value)}`;
    if (field.kind === "Bytes" && value instanceof Uint8Array) return `${quotedColumn} = X'${bufferToHex(value)}'`;
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return `${quotedColumn} = ${sqlStringLiteral(text)} COLLATE BINARY`;
  },

  textMatchCondition(quotedColumn, text, mode) {
    // SQLite LIKE is case-insensitive for ASCII only (a documented engine limit).
    return `CAST(${quotedColumn} AS TEXT) LIKE ${sqlStringLiteral(likePattern(text, mode))} ${LIKE_ESCAPE_CLAUSE}`;
  },

  textExpr(quotedColumn) {
    return quotedColumn; // SQLite compares across storage classes; no cast needed.
  },

  comparableExpr(expr, field) {
    if (field.kind !== "DateTime") return expr;
    // Dates are kept as text ("2026-03-05T10:00:00Z", "2026-03-05 10:00:00") or
    // as seconds or milliseconds since 1970. One form makes them comparable.
    const format = "'%Y-%m-%d %H:%M:%f'";
    return (
      `CASE WHEN typeof(${expr}) IN ('integer', 'real') ` +
      `THEN strftime(${format}, CASE WHEN abs(${expr}) > 100000000000 THEN ${expr} / 1000.0 ELSE ${expr} END, 'unixepoch') ` +
      `ELSE COALESCE(strftime(${format}, ${expr}), ${expr}) END`
    );
  },

  booleanCondition(quotedColumn, value) {
    return value ? `${quotedColumn} <> 0` : `${quotedColumn} = 0`;
  },

  now() {
    return "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
  },

  supportsReturning: true,
  insertDefaults: "DEFAULT VALUES",

  async listTables(exec: SqlExecutor): Promise<string[]> {
    const rows = (await exec.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`,
    )) as { name: string }[];
    return rows.map((r) => r.name);
  },

  async introspectTable(exec: SqlExecutor, table: string): Promise<DialectTable> {
    const name = existingName(table, "Table name");
    const quoted = quoteIdent(name);

    const [columns, fks, indexList, indexSql] = await Promise.all([
      // table_info leaves computed columns out; table_xinfo marks them with hidden = 2 or 3.
      exec.query(`PRAGMA table_xinfo(${quoted})`) as Promise<
        { cid: number; name: string; type: string; notnull: number; dflt_value: string | null; pk: number; hidden: number }[]
      >,
      exec.query(`PRAGMA foreign_key_list(${quoted})`) as Promise<{ table: string; from: string }[]>,
      exec.query(`PRAGMA index_list(${quoted})`) as Promise<{ name: string; unique: number; origin: string }[]>,
      exec.query(
        `SELECT name AS indexname, COALESCE(sql, '(auto)') AS indexdef FROM sqlite_master WHERE type = 'index' AND tbl_name = ${sqlStringLiteral(name)}`,
      ) as Promise<{ indexname: string; indexdef: string }[]>,
    ]);

    const fkByColumn = new Map(fks.map((f) => [f.from, f.table]));
    const uniqueColumns = new Set<string>();
    for (const idx of indexList) {
      if (!idx.unique) continue;
      // An index name comes from the database and can hold any character, so it is escaped rather than checked.
      const cols = (await exec.query(`PRAGMA index_info("${idx.name.replace(/"/g, '""')}")`)) as { name: string }[];
      if (cols.length === 1) uniqueColumns.add(cols[0].name);
    }

    // A lone key declared exactly INTEGER is the row's own number, which SQLite
    // fills in. A key with its own index (WITHOUT ROWID, INTEGER ... DESC) is not.
    const keys = columns.filter((c) => c.pk > 0);
    const rowNumber = keys.length === 1 && keys[0].type.toUpperCase() === "INTEGER" && !indexList.some((i) => i.origin === "pk") ? keys[0].name : null;

    return {
      columns: columns.filter((c) => c.hidden !== 1).map(
        (c): DialectColumn => ({
          name: c.name,
          dbType: c.type || UNTYPED,
          notNull: Boolean(c.notnull) || c.pk > 0,
          defaultValue: c.dflt_value,
          isPrimary: c.pk > 0,
          isUnique: uniqueColumns.has(c.name),
          relationTo: fkByColumn.get(c.name) ?? null,
          ordinal: c.cid + 1,
          isGenerated: c.hidden === 2 || c.hidden === 3,
          isIdentity: c.name === rowNumber,
          enumValues: null,
        }),
      ),
      pkColumns: keys
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name),
      indexes: indexSql,
    };
  },

  async serverVersion(exec: SqlExecutor): Promise<string | null> {
    try {
      const rows = (await exec.query("SELECT sqlite_version() AS v")) as { v?: string }[];
      return rows[0]?.v ?? null;
    } catch {
      return null;
    }
  },

  structureSql(mutation: StructureMutation): string[] {
    if (mutation.action === "createTable") {
      const tableName = assertSqlIdentifier(mutation.tableName, "Table name");
      if (mutation.columns.length === 0) throw new StudioError(422, "At least one column is required", "VALIDATION_ERROR");
      const pkColumns = mutation.columns.filter((c) => c.primaryKey).map((c) => assertSqlIdentifier(c.name, "Column name"));
      const inlinePk = pkColumns.length === 1;
      const columns = mutation.columns.map((c) => columnDef(c, inlinePk));
      if (pkColumns.length > 1) columns.push(`PRIMARY KEY (${pkColumns.map(quoteIdent).join(", ")})`);
      return [`CREATE TABLE ${quoteIdent(tableName)} (${columns.join(", ")})`];
    }

    const tableName = existingName(mutation.tableName, "Table name");

    if (mutation.action === "renameTable") {
      return [`ALTER TABLE ${quoteIdent(tableName)} RENAME TO ${quoteIdent(assertSqlIdentifier(mutation.newTableName, "New table name"))}`];
    }
    if (mutation.action === "dropTable") {
      return [`DROP TABLE ${quoteIdent(tableName)}`];
    }
    if (mutation.action === "addColumn") {
      return [`ALTER TABLE ${quoteIdent(tableName)} ADD COLUMN ${columnDef(mutation.column, false)}`];
    }
    if (mutation.action === "dropColumn") {
      return [`ALTER TABLE ${quoteIdent(tableName)} DROP COLUMN ${quoteIdent(existingName(mutation.columnName, "Column name"))}`];
    }

    if (mutation.newName?.trim() && mutation.newName !== mutation.columnName && mutation.newName.trim() !== mutation.columnName) {
      if (mutation.type?.trim() || mutation.nullable !== undefined || mutation.defaultValue !== undefined) {
        throw new StudioError(501, "SQLite can only rename a column — type/nullability/default changes require a table rebuild", "UNSUPPORTED_OPERATION");
      }
      return [
        `ALTER TABLE ${quoteIdent(tableName)} RENAME COLUMN ${quoteIdent(existingName(mutation.columnName, "Column name"))} TO ${quoteIdent(assertSqlIdentifier(mutation.newName, "New column name"))}`,
      ];
    }
    throw new StudioError(501, "SQLite cannot alter column definitions in place — recreate the table instead", "UNSUPPORTED_OPERATION");
  },
};
