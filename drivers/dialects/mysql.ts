import { StudioError } from "../../core/errors";
import type { FieldKind, StructureMutation } from "../../core/types";
import type { Dialect, DialectColumn, DialectTable, SqlExecutor } from "../types";
import {
  assertSqlIdentifier,
  baseTypeToken,
  booleanNumber,
  bufferToHex,
  existingName,
  LIKE_ESCAPE_CLAUSE,
  likePattern,
  normalizeColumnType,
  normalizeDefaultExpression,
  numericLiteral,
  TEXT_LIKE_TYPES,
} from "./shared";

// MySQL treats backslash as an escape character inside string literals (unless
// NO_BACKSLASH_ESCAPES is on), so doubling quotes alone is not enough: a value
// ending in \' would close the literal early. Escape both.
function mysqlStringLiteral(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
}

// MySQL (8+) dialect: information_schema introspection, backtick quoting,
// MySQL literal rules. Column-definition changes go through MODIFY, which
// replaces the whole definition: whatever it doesn't repeat (AUTO_INCREMENT,
// the default, the comment) is lost. So the current definition is read first
// and only the changed part of it is replaced.

const MYSQL_TYPE_ALIASES: Record<string, string> = {
  text: "text",
  varchar: "varchar(255)",
  char: "char(1)",
  smallint: "smallint",
  integer: "int",
  bigint: "bigint",
  numeric: "decimal(12,2)",
  real: "float",
  "double precision": "double",
  // MySQL has no dedicated currency type — decimal(19,4) is the standard
  // stand-in (matches what money's own PG storage resolves to: 4 decimal
  // digits), rather than passing "money" through raw and having MySQL
  // reject the DDL outright with a confusing syntax error.
  money: "decimal(19,4)",
  boolean: "tinyint(1)",
  date: "date",
  time: "time",
  timestamp: "datetime(3)",
  timestamptz: "timestamp(3)",
  // No interval type either — stored as its own literal text (e.g. "3 days").
  interval: "varchar(64)",
  json: "json",
  jsonb: "json",
  uuid: "char(36)",
  // No inet type — varchar(45) fits the longest textual IPv6 form.
  inet: "varchar(45)",
  bytea: "blob",
};

function quoteIdent(name: string): string {
  return `\`${existingName(name, "Identifier").replace(/`/g, "``")}\``;
}

// Keyed by the column_type with any (length) modifier stripped and any
// "unsigned"/"zerofill" trailer dropped too (mySqlCoreToken below) — so
// "int(11)", "int unsigned" and "int unsigned zerofill" all hit the same
// "int" entry. Matched by exact equality only: dbType.includes("int") used
// to double as this table and silently mapped MySQL's spatial POINT type to
// Int too (it contains "int" — po-INT), the same bug class that mapped a
// Postgres array column to a scalar number. A type not in this table (a
// future MySQL release's new builtin, or one we haven't met yet) falls
// through to the safe default: String, which always round-trips as text.
const MYSQL_TYPE_KIND: Record<string, FieldKind> = {
  // Integers (tinyint(1) is special-cased separately below, MySQL's own
  // boolean convention — a plain "tinyint" with any other width is a number)
  tinyint: "Int",
  smallint: "Int",
  mediumint: "Int",
  int: "Int",
  integer: "Int",
  bigint: "BigInt",
  year: "Int",
  // Fixed/floating point
  decimal: "Decimal",
  numeric: "Decimal",
  float: "Float",
  double: "Float",
  "double precision": "Float",
  real: "Float",
  // Date/time — a bare TIME (time-of-day, no date part) isn't modeled by
  // our DateTime kind, so it's edited as its own "HH:MM:SS" text.
  date: "DateTime",
  datetime: "DateTime",
  timestamp: "DateTime",
  time: "String",
  // Structured
  json: "Json",
  // Text
  char: "String",
  varchar: "String",
  tinytext: "String",
  text: "String",
  mediumtext: "String",
  longtext: "String",
  // Binary — bit is commonly a single-flag or bitmask column; mysql2
  // returns it as a Buffer either way, same shape as the blob family.
  bit: "Bytes",
  binary: "Bytes",
  varbinary: "Bytes",
  tinyblob: "Bytes",
  blob: "Bytes",
  mediumblob: "Bytes",
  longblob: "Bytes",
  // Spatial — no dedicated widget; edited as their own WKT-ish text, same
  // "at least don't misclassify it" reasoning as Postgres's geometric types.
  geometry: "String",
  point: "String",
  linestring: "String",
  polygon: "String",
  multipoint: "String",
  multilinestring: "String",
  multipolygon: "String",
  geometrycollection: "String",
  geomcollection: "String",
};

// SET/ENUM report their full literal ("enum('a','b')"/"set('a','b')") as
// column_type, which baseTypeToken reduces to bare "enum"/"set" — real enum
// classification happens via the enumMatch regex in introspectTable below
// (which overrides kind to "Enum" outright), so these two entries are only
// ever consulted as a documented fallback, never the primary path.
MYSQL_TYPE_KIND.enum = "String";
MYSQL_TYPE_KIND.set = "String";

function kindForDbType(dbType: string): FieldKind {
  const raw = dbType.toLowerCase();
  if (raw.startsWith("tinyint(1)") || raw.startsWith("boolean") || raw.startsWith("bool")) return "Boolean";
  const t = baseTypeToken(dbType).replace(/\s+(unsigned|zerofill)\b/g, "").trim();
  return MYSQL_TYPE_KIND[t] ?? "String";
}

// A date with a zone is an exact moment, kept in UTC. Anything else is already
// the value the user means and goes to MySQL as typed: Date() would read it as
// local time and shift it by this machine's offset.
const ZONED_DATETIME = /^\d{4}-\d{1,2}-\d{1,2}[T ].*(?:Z|[+-]\d{2}:?\d{2})$/i;

function mysqlDateTime(value: unknown): string {
  const text = value instanceof Date ? value.toISOString() : String(value).trim();
  const d = ZONED_DATETIME.test(text) ? new Date(text) : null;
  if (d && !Number.isNaN(d.getTime())) return mysqlStringLiteral(d.toISOString().replace("T", " ").replace("Z", ""));
  return mysqlStringLiteral(text.replace(/^(\d{4}-\d{1,2}-\d{1,2})T/, "$1 "));
}

/** The labels of enum('a','b, c','it''s'). */
function enumLabels(columnType: string): string[] | null {
  if (!/^enum\(/i.test(columnType)) return null;
  return [...columnType.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'"));
}

/** Splits a column definition at its spaces, keeping strings, (...) and comments whole. */
function definitionParts(definition: string): string[] {
  const parts: string[] = [];
  let part = "";
  let depth = 0;
  let i = 0;
  while (i < definition.length) {
    const rest = definition.slice(i);
    const whole = /^'(?:[^'\\]|\\[\s\S]|'')*'/.exec(rest)?.[0] ?? /^`(?:[^`]|``)*`/.exec(rest)?.[0] ?? /^\/\*[\s\S]*?\*\//.exec(rest)?.[0];
    if (whole) {
      part += whole;
      i += whole.length;
      continue;
    }
    const c = definition[i++];
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === " " && depth === 0) {
      if (part) parts.push(part);
      part = "";
    } else part += c;
  }
  if (part) parts.push(part);
  return parts;
}

/** Removes `words` (one after another) plus the `extra` parts that follow, and returns what was removed. */
function takeParts(parts: string[], words: string[], extra = 0): string[] {
  const at = parts.findIndex((_, i) => words.every((w, k) => parts[i + k]?.toUpperCase() === w));
  return at === -1 ? [] : parts.splice(at, words.length + extra);
}

const TEXT_TYPE = /^(?:char|varchar|tinytext|text|mediumtext|longtext|enum|set)\b/i;
const DATE_TIME_TYPE = /^(?:datetime|timestamp)(\(\d\))?$/i;

/** The column's current definition with only the requested parts replaced. */
function changedDefinition(current: string, change: { type?: string; nullable?: boolean; defaultValue?: string | null }): string {
  const parts = definitionParts(current);
  let type = [parts.shift() ?? ""];
  for (const word of ["UNSIGNED", "ZEROFILL"]) type.push(...takeParts(parts, [word]));
  const charset = [...takeParts(parts, ["CHARACTER", "SET"], 1), ...takeParts(parts, ["COLLATE"], 1)];
  const wasNotNull = takeParts(parts, ["NOT", "NULL"]).length > 0;
  let def = takeParts(parts, ["DEFAULT"], 1);
  const saidNull = !wasNotNull && takeParts(parts, ["NULL"]).length > 0;

  if (change.type?.trim()) type = [normalizeColumnType(change.type, MYSQL_TYPE_ALIASES)];
  if (TEXT_TYPE.test(type[0])) type.push(...charset);
  if (change.defaultValue !== undefined) {
    const expression = normalizeDefaultExpression(change.defaultValue);
    def = expression ? ["DEFAULT", expression] : [];
  }
  const notNull = change.nullable === undefined ? wasNotNull : !change.nullable;
  if (notNull && def[1]?.toUpperCase() === "NULL") def = [];
  const nullability = notNull ? ["NOT NULL"] : saidNull || change.nullable ? ["NULL"] : [];

  // A computed column takes NOT NULL after its expression, any other right after the type.
  const computed = parts.some((p) => p.toUpperCase() === "GENERATED");
  const result = [...type, ...(computed ? [] : nullability), ...def, ...parts, ...(computed ? nullability : [])];

  // CURRENT_TIMESTAMP has to have as many decimals as the column.
  const decimals = DATE_TIME_TYPE.exec(type[0]);
  return (decimals ? result.map((p) => (/^(?:current_timestamp|now)(?:\(\d*\))?$/i.test(p) ? `CURRENT_TIMESTAMP${decimals[1] ?? ""}` : p)) : result).join(" ");
}

function columnDef(input: { name: string; type: string; nullable?: boolean; primaryKey?: boolean; unique?: boolean; defaultValue?: string | null }, inlinePk: boolean): string {
  const parts = [quoteIdent(assertSqlIdentifier(input.name, "Column name")), normalizeColumnType(input.type, MYSQL_TYPE_ALIASES)];
  const primaryKey = Boolean(input.primaryKey);
  if (primaryKey || input.nullable === false) parts.push("NOT NULL");
  const def = normalizeDefaultExpression(input.defaultValue);
  if (def) parts.push(`DEFAULT ${def}`);
  if (inlinePk && primaryKey) parts.push("PRIMARY KEY");
  if (input.unique && !primaryKey) parts.push("UNIQUE");
  return parts.join(" ");
}

export const mysqlDialect: Dialect = {
  engine: "mysql",
  quoteIdent,
  quoteTable: quoteIdent,
  literal: mysqlStringLiteral,
  kindForDbType,

  valueLiteral(value, kind, _dbType) {
    if (value === null || value === undefined) return "NULL";
    if (kind === "Boolean") return booleanNumber(value);
    if (kind === "Int" || kind === "BigInt" || kind === "Float" || kind === "Decimal") return numericLiteral(value);
    if (kind === "DateTime") return mysqlDateTime(value);
    if (kind === "Json") return mysqlStringLiteral(typeof value === "string" ? value : JSON.stringify(value));
    if (kind === "Bytes") {
      if (value instanceof Uint8Array) return `X'${bufferToHex(value)}'`;
      throw new StudioError(422, "Binary values must be supplied as bytes", "VALIDATION_ERROR");
    }
    return mysqlStringLiteral(String(value));
  },

  matchCondition(quotedColumn, value, field) {
    if (field.kind === "Json") {
      const document = `${quotedColumn} = CAST(${mysqlStringLiteral(JSON.stringify(value))} AS JSON)`;
      return typeof value === "string" ? `(${document} OR CAST(${quotedColumn} AS CHAR) = ${mysqlStringLiteral(value)})` : document;
    }
    const literal = this.valueLiteral(value, field.kind, field.dbType ?? "", field.isArray);
    // Byte for byte: the usual collations say Bob = bob, which are two different rows.
    if (field.kind === "String" || field.kind === "Enum") {
      const bytes = (expr: string): string => `CAST(CONVERT(${expr} USING utf8mb4) AS BINARY)`;
      return `${bytes(quotedColumn)} = ${bytes(literal)}`;
    }
    return `${this.comparableExpr(quotedColumn, field)} = ${literal}`;
  },

  textMatchCondition(quotedColumn, text, mode) {
    // LIKE follows the column's collation (case-insensitive for the default *_ci ones).
    return `CAST(${quotedColumn} AS CHAR) LIKE ${mysqlStringLiteral(likePattern(text, mode))} ${LIKE_ESCAPE_CLAUSE}`;
  },

  textExpr(quotedColumn, dbType) {
    return TEXT_LIKE_TYPES.has(baseTypeToken(dbType)) ? quotedColumn : `CAST(${quotedColumn} AS CHAR)`;
  },

  comparableExpr(expr, field) {
    return /^float\b/i.test(field.dbType ?? "") ? `(CAST(${expr} AS CHAR) + 0)` : expr;
  },

  booleanCondition(quotedColumn, value) {
    return `${quotedColumn} IS ${value ? "TRUE" : "FALSE"}`;
  },

  now() {
    return "NOW(3)";
  },

  supportsReturning: false,
  insertDefaults: "() VALUES ()",

  async listTables(exec: SqlExecutor): Promise<string[]> {
    const rows = (await exec.query(
      `SELECT table_name AS table_name
       FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'
       ORDER BY table_name ASC`,
    )) as { table_name: string }[];
    return rows.map((r) => r.table_name);
  },

  async introspectTable(exec: SqlExecutor, table: string): Promise<DialectTable> {
    const name = existingName(table, "Table name");
    const lit = mysqlStringLiteral(name);

    const [columns, fks, uniques, indexes] = await Promise.all([
      exec.query(
        `SELECT column_name AS name, column_type AS db_type, is_nullable AS is_nullable,
                column_default AS default_value, column_key AS column_key, extra AS extra,
                ordinal_position AS ordinal
         FROM information_schema.columns
         WHERE table_schema = DATABASE() AND table_name = ${lit}
         ORDER BY ordinal_position ASC`,
      ) as Promise<{ name: string; db_type: string; is_nullable: string; default_value: string | null; column_key: string; extra: string; ordinal: number }[]>,
      exec.query(
        `SELECT column_name AS column_name, referenced_table_name AS referenced_table_name
         FROM information_schema.key_column_usage
         WHERE table_schema = DATABASE() AND table_name = ${lit} AND referenced_table_name IS NOT NULL`,
      ) as Promise<{ column_name: string; referenced_table_name: string }[]>,
      exec.query(
        `SELECT MAX(s.column_name) AS column_name
         FROM information_schema.statistics s
         WHERE s.table_schema = DATABASE() AND s.table_name = ${lit} AND s.non_unique = 0 AND s.index_name <> 'PRIMARY'
         GROUP BY s.index_name
         HAVING COUNT(*) = 1`,
      ) as Promise<{ column_name: string }[]>,
      exec.query(
        `SELECT index_name AS indexname,
                CONCAT(IF(non_unique = 0, 'UNIQUE INDEX ', 'INDEX '), index_name, ' (', GROUP_CONCAT(column_name ORDER BY seq_in_index), ')') AS indexdef
         FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = ${lit}
         GROUP BY index_name, non_unique`,
      ) as Promise<{ indexname: string; indexdef: string }[]>,
    ]);

    const fkByColumn = new Map(fks.map((f) => [f.column_name, f.referenced_table_name]));
    const uniqueColumns = new Set(uniques.map((u) => u.column_name));

    return {
      columns: columns.map((c): DialectColumn => {
        return {
          name: c.name,
          dbType: c.db_type,
          notNull: c.is_nullable === "NO",
          defaultValue: c.default_value,
          isPrimary: c.column_key === "PRI",
          isUnique: c.column_key === "UNI" || uniqueColumns.has(c.name),
          relationTo: fkByColumn.get(c.name) ?? null,
          ordinal: Number(c.ordinal),
          // Same split as postgres.ts: a STORED/VIRTUAL GENERATED column can
          // never be written, but AUTO_INCREMENT only auto-fills a value
          // that's left out of an INSERT — MySQL has always allowed a plain
          // UPDATE (or an INSERT that supplies its own value) for it.
          // (DEFAULT_GENERATED is something else: a default like CURRENT_TIMESTAMP.)
          isGenerated: /\b(?:STORED|VIRTUAL|PERSISTENT) GENERATED\b/i.test(c.extra),
          isIdentity: /auto_increment/i.test(c.extra),
          enumValues: enumLabels(c.db_type),
        };
      }),
      pkColumns: columns.filter((c) => c.column_key === "PRI").map((c) => c.name),
      indexes,
    };
  },

  async serverVersion(exec: SqlExecutor): Promise<string | null> {
    try {
      const rows = (await exec.query("SELECT VERSION() AS v")) as { v?: string }[];
      return rows[0]?.v ?? null;
    } catch {
      return null;
    }
  },

  async columnDefinition(exec: SqlExecutor, table: string, column: string): Promise<string> {
    const [row] = await exec.query(`SHOW CREATE TABLE ${quoteIdent(table)}`);
    const lines = String(row?.["Create Table"] ?? "").split("\n").map((line) => line.trim());
    // Quoted with " instead of ` when the server runs in ANSI_QUOTES mode.
    for (const quote of ["`", '"']) {
      const start = `${quote}${column.replaceAll(quote, quote + quote)}${quote} `;
      const line = lines.find((l) => l.slice(0, start.length).toLowerCase() === start.toLowerCase());
      if (line) return line.slice(start.length).replace(/,$/, "");
    }
    throw new StudioError(404, `Unknown column: ${column}`, "COLUMN_NOT_FOUND");
  },

  structureSql(mutation: StructureMutation, current?: string): string[] {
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
      return [`RENAME TABLE ${quoteIdent(tableName)} TO ${quoteIdent(assertSqlIdentifier(mutation.newTableName, "New table name"))}`];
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

    const statements: string[] = [];
    const columnName = existingName(mutation.columnName, "Column name");
    let active = columnName;
    if (current !== undefined && (mutation.type?.trim() || mutation.nullable !== undefined || mutation.defaultValue !== undefined)) {
      // One statement for everything: MySQL can't undo the first of two when the second fails.
      const newName = mutation.newName?.trim() && mutation.newName !== columnName ? assertSqlIdentifier(mutation.newName, "New column name") : columnName;
      return [`ALTER TABLE ${quoteIdent(tableName)} CHANGE COLUMN ${quoteIdent(columnName)} ${quoteIdent(newName)} ${changedDefinition(current, mutation)}`];
    }
    if (mutation.newName?.trim() && mutation.newName !== columnName && mutation.newName.trim() !== columnName) {
      const newName = assertSqlIdentifier(mutation.newName, "New column name");
      statements.push(`ALTER TABLE ${quoteIdent(tableName)} RENAME COLUMN ${quoteIdent(columnName)} TO ${quoteIdent(newName)}`);
      active = newName;
    }
    if (mutation.type?.trim()) {
      const nullSuffix = mutation.nullable === false ? " NOT NULL" : mutation.nullable === true ? " NULL" : "";
      statements.push(`ALTER TABLE ${quoteIdent(tableName)} MODIFY COLUMN ${quoteIdent(active)} ${normalizeColumnType(mutation.type, MYSQL_TYPE_ALIASES)}${nullSuffix}`);
    } else if (mutation.nullable !== undefined) {
      throw new StudioError(501, "MySQL requires the column type to change nullability — include the type in the edit", "UNSUPPORTED_OPERATION");
    }
    if (mutation.defaultValue !== undefined) {
      const def = normalizeDefaultExpression(mutation.defaultValue);
      statements.push(
        def
          ? `ALTER TABLE ${quoteIdent(tableName)} ALTER COLUMN ${quoteIdent(active)} SET DEFAULT ${def}`
          : `ALTER TABLE ${quoteIdent(tableName)} ALTER COLUMN ${quoteIdent(active)} DROP DEFAULT`,
      );
    }
    if (statements.length === 0) throw new StudioError(422, "No column changes supplied", "VALIDATION_ERROR");
    return statements;
  },
};
