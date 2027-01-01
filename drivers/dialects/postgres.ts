import { StudioError } from "../../core/errors";
import type { FieldKind, StructureMutation } from "../../core/types";
import type { Dialect, DialectColumn, DialectTable, SqlExecutor } from "../types";
import {
  assertSqlIdentifier,
  baseTypeToken,
  bufferToHex,
  columnDefinition,
  existingName,
  LIKE_ESCAPE_CLAUSE,
  likePattern,
  TEXT_LIKE_TYPES,
  normalizeColumnType,
  normalizeDefaultExpression,
  numericLiteral,
  sqlStringLiteral,
  toBoolean,
} from "./shared";

// PostgreSQL dialect: pg_catalog introspection (columns, PKs, uniques, FKs,
// enum labels, indexes), Postgres literal/cast rules, and full DDL support.

const SCHEMA = "public";

function quoteIdent(name: string): string {
  return `"${existingName(name, "Identifier").replace(/"/g, '""')}"`;
}

// With the schema, so a search_path that starts elsewhere can't lead to
// another schema's table of the same name.
function quoteTable(name: string): string {
  return `"${SCHEMA}".${quoteIdent(name)}`;
}

// Types Postgres can't ORDER BY.
const UNSORTABLE_TYPES = new Set(["json", "xml", "point", "line", "lseg", "box", "path", "polygon", "circle", "xid", "cid"]);

// Every builtin type format_type() can report, keyed by baseTypeToken (so
// "numeric(12,2)" and "numeric" both hit the same "numeric" entry). A type
// this table has no entry for — a future Postgres release's new builtin,
// a niche one we haven't met yet, or a domain whose base type didn't resolve
// (see resolveDomainBase below) — falls through to the safe default at
// the bottom: String. That always round-trips as plain text; it just won't
// get a dedicated widget (a checkbox, a number box) until someone adds it
// here. Extend this table, don't loosen the match back to .includes().
const PG_TYPE_KIND: Record<string, FieldKind> = {
  // Integers
  smallint: "Int",
  integer: "Int",
  bigint: "BigInt",
  smallserial: "Int",
  serial: "Int",
  bigserial: "BigInt",
  // Fixed/floating point
  numeric: "Decimal",
  decimal: "Decimal",
  money: "Decimal",
  real: "Float",
  "double precision": "Float",
  // Boolean
  boolean: "Boolean",
  // Date/time
  date: "DateTime",
  "time without time zone": "DateTime",
  "time with time zone": "DateTime",
  "timestamp without time zone": "DateTime",
  "timestamp with time zone": "DateTime",
  // interval has no fixed point on a calendar (e.g. "3 mons 2 days") —
  // there's no DateTime value it maps onto, so it's edited as its own literal text.
  interval: "String",
  // Structured
  json: "Json",
  jsonb: "Json",
  bytea: "Bytes",
  // Identifier / text-shaped types — all correct to edit as plain text;
  // Postgres implicit-casts a text literal to each of these on write.
  uuid: "String",
  xml: "String",
  inet: "String",
  cidr: "String",
  macaddr: "String",
  macaddr8: "String",
  bit: "String",
  "bit varying": "String",
  pg_lsn: "String",
  // Full text search — not meaningfully hand-editable as plain text (a
  // tsvector's own literal syntax is lexeme:position pairs), but keeping
  // this explicit (rather than an accidental default) documents that it's
  // a deliberate "at least don't break" choice, not an oversight.
  tsvector: "String",
  tsquery: "String",
  // Geometric — no dedicated widget; edited as their own literal syntax
  // ("(1,2)", "((0,0),(1,1))", ...), same reasoning as full text search above.
  point: "String",
  line: "String",
  lseg: "String",
  box: "String",
  path: "String",
  polygon: "String",
  circle: "String",
  // Range / multirange (multirange is PG14+) — edited as their own
  // literal syntax ("[1,10)", "{[1,10),[20,30)}").
  int4range: "String",
  int8range: "String",
  numrange: "String",
  tsrange: "String",
  tstzrange: "String",
  daterange: "String",
  int4multirange: "String",
  int8multirange: "String",
  nummultirange: "String",
  tsmultirange: "String",
  tstzmultirange: "String",
  datemultirange: "String",
};

function kindForDbType(dbType: string): FieldKind {
  const t = baseTypeToken(dbType);
  if (t in PG_TYPE_KIND) return PG_TYPE_KIND[t];
  if (t.startsWith("character varying") || t.startsWith("character") || t === "text" || t === "name" || t === '"char"') return "String";
  return "String";
}

// pg "char" columns come back as "\x00" (NUL) for the empty flag through
// some drivers — only the documented flag letters count as set.
function charFlag(value: string | null | undefined, letters: string[]): boolean {
  const t = (value ?? "").replace(/\x00/g, "").trim();
  return letters.includes(t);
}

type ArrayItem = string | null | ArrayItem[];

function arrayItems(values: unknown[], json: boolean): ArrayItem[] {
  return values.map((el) => {
    if (el === null || el === undefined) return null;
    if (json) return JSON.stringify(el);
    if (Array.isArray(el)) return arrayItems(el, json);
    return typeof el === "object" ? JSON.stringify(el) : String(el);
  });
}

/** Reads Postgres's own array text, {a,"b, c",NULL,{...}}. null when it isn't well formed. */
function parseArrayText(text: string): ArrayItem[] | null {
  let i = 0;
  const skipSpace = (): void => {
    while (/\s/.test(text[i] ?? "")) i++;
  };
  const readList = (): ArrayItem[] | null => {
    const items: ArrayItem[] = [];
    i++; // the opening brace
    skipSpace();
    if (text[i] === "}") {
      i++;
      return items;
    }
    for (;;) {
      skipSpace();
      if (text[i] === "{") {
        const nested = readList();
        if (!nested) return null;
        items.push(nested);
      } else if (text[i] === '"') {
        let value = "";
        i++;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === "\\") i++;
          value += text[i++] ?? "";
        }
        if (i >= text.length) return null;
        i++;
        items.push(value);
      } else {
        let value = "";
        while (i < text.length && !/[,{}"]/.test(text[i])) {
          if (text[i] === "\\") i++;
          value += text[i++] ?? "";
        }
        value = value.trim();
        items.push(value === "" || value.toUpperCase() === "NULL" ? null : value);
      }
      skipSpace();
      if (text[i] === "}") {
        i++;
        return items;
      }
      if (text[i] !== ",") return null;
      i++;
    }
  };
  const list = readList();
  skipSpace();
  return i === text.length ? list : null;
}

// Native array columns (e.g. "integer[]") arrive here as whatever the UI's
// text input held — JSON ("[23,33]"), Postgres's own form ("{23,33}") or a
// comma list ("23, 33") — or as a real JS array from a non-UI caller.
function parseArrayInput(value: unknown, json: boolean): ArrayItem[] {
  if (Array.isArray(value)) return arrayItems(value, json);
  const raw = String(value).trim();
  if (raw === "") return [];
  if (raw.startsWith("[") && raw.endsWith("]")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return arrayItems(parsed, json);
    } catch {
      // Not valid JSON — fall through and treat it as a plain comma list.
    }
  }
  if (raw.startsWith("{") && raw.endsWith("}")) {
    const items = parseArrayText(raw);
    if (items) return items;
    throw new StudioError(422, `Invalid array value: ${raw}`, "VALIDATION_ERROR");
  }
  const quoted = raw.includes('"') ? parseArrayText(`{${raw}}`) : null;
  return quoted ?? raw.split(",").map((s) => s.trim() || null);
}

function pgArrayLiteral(items: ArrayItem[], elementKind: FieldKind | string, dbType: string): string {
  const numeric = !dbType.startsWith("money") && (elementKind === "Int" || elementKind === "BigInt" || elementKind === "Float" || elementKind === "Decimal");
  const render = (item: ArrayItem): string => {
    if (item === null) return "NULL";
    if (Array.isArray(item)) return `{${item.map(render).join(",")}}`;
    if (numeric) {
      if (item === "") return "NULL";
      if (NOT_FINITE.test(item)) return item;
      if (!Number.isFinite(Number(item))) throw new StudioError(422, `Invalid numeric array element: ${item}`, "VALIDATION_ERROR");
      return item.trim();
    }
    if (elementKind === "Boolean") return item === "" ? "NULL" : String(toBoolean(item));
    // text/uuid/enum/etc element — Postgres array-literal element quoting.
    return `"${item.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  };
  return sqlStringLiteral(`{${items.map(render).join(",")}}`);
}

const NOT_FINITE = /^(?:NaN|[+-]?Infinity)$/i;

interface PgColumnRow {
  name: string;
  db_type: string;
  is_not_null: boolean;
  default_value: string | null;
  is_primary: boolean;
  is_unique: boolean;
  relation_to: string | null;
  ordinal: number;
  attidentity: string;
  attgenerated: string;
  /** JSON array of the labels, as text. */
  enum_values: string | null;
  // Populated only when the column's type is a CREATE DOMAIN over some
  // builtin type — that builtin's own format_type() name, resolved one
  // level down (domains aren't stacked in practice; this table has never
  // needed to walk more than one typbasetype hop).
  domain_base_type: string | null;
}

export const postgresDialect: Dialect = {
  engine: "postgres",
  quoteIdent,
  quoteTable,
  literal: sqlStringLiteral,
  kindForDbType,

  valueLiteral(value, kind, dbType, isArray) {
    if (value === null || value === undefined) return "NULL";
    // A native array column ("integer[]", "text[]", ...) needs its own
    // element-by-element literal, not the scalar path below — that path
    // is what threw "Invalid numeric value: [23,33]" for an Int[] column,
    // since the array value never parses as a single number. isArray is the
    // schema's own resolved flag (see drivers/sql-driver/introspection.ts) rather than a
    // dbType string check here, so a domain over an array type still hits
    // this branch even though the domain's own name doesn't end in "[]".
    if (isArray) return pgArrayLiteral(parseArrayInput(value, kind === "Json"), kind, dbType);
    if (kind === "Boolean") return toBoolean(value) ? "TRUE" : "FALSE";
    if (kind === "Int" || kind === "BigInt" || kind === "Float" || kind === "Decimal") {
      // Shown with its currency sign ($1,234.50), and only Postgres knows the format.
      if (baseTypeToken(dbType) === "money") return `${sqlStringLiteral(String(value))}::money`;
      if (NOT_FINITE.test(String(value))) return sqlStringLiteral(String(value));
      return numericLiteral(value);
    }
    if (kind === "Json") {
      const json = typeof value === "string" ? value : JSON.stringify(value);
      return `${sqlStringLiteral(json)}::${dbType.toLowerCase().includes("jsonb") ? "jsonb" : "json"}`;
    }
    if (kind === "Bytes") {
      if (value instanceof Uint8Array) return `'\\x${bufferToHex(value)}'::bytea`;
      throw new StudioError(422, "Binary values must be supplied as bytes", "VALIDATION_ERROR");
    }
    return sqlStringLiteral(String(value));
  },

  matchCondition(quotedColumn, value, field) {
    const dbType = field.dbType ?? "";
    // json and types like point have no "=", so those are compared as text or jsonb.
    if (field.kind === "Json") {
      if (field.isArray) return `to_jsonb(${quotedColumn}) = ${sqlStringLiteral(JSON.stringify(value))}::jsonb`;
      if (typeof value !== "string") return `${quotedColumn}::jsonb = ${sqlStringLiteral(JSON.stringify(value))}::jsonb`;
      // A JSON string, or a document kept as text because of a very big number in it.
      const text = sqlStringLiteral(value);
      return `(${quotedColumn}::text = ${text} OR ${quotedColumn}::jsonb #>> '{}' = ${text})`;
    }
    const literal = this.valueLiteral(value, field.kind, dbType, field.isArray);
    if (field.isArray) return `${quotedColumn} = ${literal}`;
    if (field.kind === "String") return `${this.textExpr(quotedColumn, dbType)} = ${literal}`;
    return `${this.comparableExpr(quotedColumn, field)} = ${literal}`;
  },

  textMatchCondition(quotedColumn, text, mode) {
    return `${quotedColumn}::text ILIKE ${sqlStringLiteral(likePattern(text, mode))} ${LIKE_ESCAPE_CLAUSE}`;
  },

  textExpr(quotedColumn, dbType) {
    return TEXT_LIKE_TYPES.has(baseTypeToken(dbType)) ? quotedColumn : `${quotedColumn}::text`;
  },

  comparableExpr(expr, field) {
    // real, or a domain over it, whose name says nothing about the type.
    return field.kind === "Float" && baseTypeToken(field.dbType ?? "") !== "double precision" ? `(${expr})::text::double precision` : expr;
  },

  unsortable(dbType) {
    return UNSORTABLE_TYPES.has(baseTypeToken(dbType));
  },

  booleanCondition(quotedColumn, value) {
    return `${quotedColumn} IS ${value ? "TRUE" : "FALSE"}`;
  },

  now() {
    return "NOW()";
  },

  supportsReturning: true,
  insertDefaults: "DEFAULT VALUES",

  async listIdentifiers(exec: SqlExecutor): Promise<string[]> {
    const rows = (await exec.query(
      `SELECT DISTINCT unnest(ARRAY[c.relname, a.attname]) AS name
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = '${SCHEMA}' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped`,
    )) as { name: string }[];
    return rows.map((r) => r.name);
  },

  async listTables(exec: SqlExecutor): Promise<string[]> {
    const rows = (await exec.query(
      `SELECT c.relname AS table_name
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = '${SCHEMA}'
         AND c.relkind IN ('r', 'p')
         AND c.relname <> '_prisma_migrations'
       ORDER BY c.relname ASC`,
    )) as { table_name: string }[];
    return rows.map((r) => r.table_name);
  },

  async introspectTable(exec: SqlExecutor, table: string): Promise<DialectTable> {
    const name = existingName(table, "Table name");
    const lit = sqlStringLiteral(name);

    const [columns, pkRows, indexes] = await Promise.all([
      exec.query(
        `SELECT
           a.attname AS name,
           pg_catalog.format_type(a.atttypid, a.atttypmod) AS db_type,
           a.attnotnull AS is_not_null,
           pg_get_expr(ad.adbin, ad.adrelid) AS default_value,
           EXISTS (
             SELECT 1 FROM pg_constraint con
             WHERE con.conrelid = c.oid AND con.contype = 'p' AND a.attnum = ANY(con.conkey)
           ) AS is_primary,
           EXISTS (
             SELECT 1 FROM pg_constraint con
             WHERE con.conrelid = c.oid AND con.contype = 'u' AND array_length(con.conkey, 1) = 1 AND a.attnum = ANY(con.conkey)
           ) AS is_unique,
           (
             SELECT conf.relname
             FROM pg_constraint con
             JOIN pg_class conf ON conf.oid = con.confrelid
             WHERE con.conrelid = c.oid AND con.contype = 'f' AND a.attnum = ANY(con.conkey)
             LIMIT 1
           ) AS relation_to,
           a.attnum::int AS ordinal,
           a.attidentity,
           a.attgenerated,
           (
             SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder)::text
             FROM pg_enum e WHERE e.enumtypid = a.atttypid
           ) AS enum_values,
           (
             SELECT pg_catalog.format_type(dt.typbasetype, dt.typtypmod)
             FROM pg_type dt
             WHERE dt.oid = a.atttypid AND dt.typtype = 'd'
           ) AS domain_base_type
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
         WHERE n.nspname = '${SCHEMA}'
           AND c.relname = ${lit}
           AND a.attnum > 0
           AND NOT a.attisdropped
         ORDER BY a.attnum ASC`,
      ) as unknown as Promise<PgColumnRow[]>,
      exec.query(
        `SELECT a.attname AS column_name
         FROM pg_constraint con
         JOIN pg_class c ON c.oid = con.conrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(con.conkey)
         WHERE n.nspname = '${SCHEMA}'
           AND c.relname = ${lit}
           AND con.contype = 'p'
         ORDER BY array_position(con.conkey, a.attnum)`,
      ) as Promise<{ column_name: string }[]>,
      exec.query(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = '${SCHEMA}' AND tablename = ${lit}`,
      ) as Promise<{ indexname: string; indexdef: string }[]>,
    ]);

    return {
      columns: columns.map(
        (c): DialectColumn => ({
          name: c.name,
          dbType: c.db_type,
          notNull: Boolean(c.is_not_null),
          defaultValue: c.default_value,
          isPrimary: Boolean(c.is_primary),
          isUnique: Boolean(c.is_unique),
          relationTo: c.relation_to,
          ordinal: c.ordinal,
          // Only a truly computed column (GENERATED ALWAYS AS (expr), stored or
          // virtual) can never be written, in any statement — the database rejects an
          // explicit value regardless of privileges. An identity column
          // (GENERATED [ALWAYS|BY DEFAULT] AS IDENTITY) is different: Postgres
          // only restricts explicit values on INSERT (and even then only for
          // ALWAYS, via OVERRIDING SYSTEM VALUE) — a plain UPDATE of an
          // identity column has always been allowed. So identity is tracked
          // separately and only locks the field in the UI's insert form, not
          // its editability for updates (see ui/table/Inspector.tsx).
          isGenerated: charFlag(c.attgenerated, ["s", "v"]),
          isIdentity: charFlag(c.attidentity, ["a", "d"]),
          enumValues: c.enum_values ? (JSON.parse(c.enum_values) as string[]) : null,
          resolvedType: c.domain_base_type ?? undefined,
        }),
      ),
      pkColumns: pkRows.map((r) => r.column_name),
      indexes,
    };
  },

  async serverVersion(exec: SqlExecutor): Promise<string | null> {
    try {
      const rows = (await exec.query("SELECT current_setting('server_version') AS v")) as { v?: string }[];
      return rows[0]?.v ?? null;
    } catch {
      return null;
    }
  },

  structureSql(mutation: StructureMutation): string[] {
    const statements: string[] = [];

    if (mutation.action === "createTable") {
      const tableName = assertSqlIdentifier(mutation.tableName, "Table name");
      if (mutation.columns.length === 0) throw new StudioError(422, "At least one column is required", "VALIDATION_ERROR");
      const pkColumns = mutation.columns.filter((c) => c.primaryKey).map((c) => assertSqlIdentifier(c.name, "Column name"));
      const inlinePk = pkColumns.length === 1;
      const columns = mutation.columns.map((c) => columnDefinition(c, inlinePk, quoteIdent));
      if (pkColumns.length > 1) columns.push(`PRIMARY KEY (${pkColumns.map(quoteIdent).join(", ")})`);
      return [`CREATE TABLE ${quoteTable(tableName)} (${columns.join(", ")})`];
    }

    const tableName = existingName(mutation.tableName, "Table name");

    if (mutation.action === "renameTable") {
      const newName = assertSqlIdentifier(mutation.newTableName, "New table name");
      return [`ALTER TABLE ${quoteTable(tableName)} RENAME TO ${quoteIdent(newName)}`];
    }
    if (mutation.action === "dropTable") {
      return [`DROP TABLE ${quoteTable(tableName)} ${mutation.cascade ? "CASCADE" : "RESTRICT"}`];
    }
    if (mutation.action === "addColumn") {
      return [`ALTER TABLE ${quoteTable(tableName)} ADD COLUMN ${columnDefinition(mutation.column, false, quoteIdent)}`];
    }
    if (mutation.action === "dropColumn") {
      const columnName = existingName(mutation.columnName, "Column name");
      return [`ALTER TABLE ${quoteTable(tableName)} DROP COLUMN ${quoteIdent(columnName)} ${mutation.cascade ? "CASCADE" : "RESTRICT"}`];
    }

    const columnName = existingName(mutation.columnName, "Column name");
    let activeColumnName = columnName;
    if (mutation.newName?.trim() && mutation.newName !== columnName && mutation.newName.trim() !== columnName) {
      const newName = assertSqlIdentifier(mutation.newName, "New column name");
      statements.push(`ALTER TABLE ${quoteTable(tableName)} RENAME COLUMN ${quoteIdent(columnName)} TO ${quoteIdent(newName)}`);
      activeColumnName = newName;
    }
    if (mutation.type?.trim()) {
      statements.push(`ALTER TABLE ${quoteTable(tableName)} ALTER COLUMN ${quoteIdent(activeColumnName)} TYPE ${normalizeColumnType(mutation.type)}`);
    }
    if (mutation.nullable !== undefined) {
      statements.push(`ALTER TABLE ${quoteTable(tableName)} ALTER COLUMN ${quoteIdent(activeColumnName)} ${mutation.nullable ? "DROP" : "SET"} NOT NULL`);
    }
    if (mutation.defaultValue !== undefined) {
      const defaultExpression = normalizeDefaultExpression(mutation.defaultValue);
      statements.push(
        defaultExpression
          ? `ALTER TABLE ${quoteTable(tableName)} ALTER COLUMN ${quoteIdent(activeColumnName)} SET DEFAULT ${defaultExpression}`
          : `ALTER TABLE ${quoteTable(tableName)} ALTER COLUMN ${quoteIdent(activeColumnName)} DROP DEFAULT`,
      );
    }
    if (statements.length === 0) throw new StudioError(422, "No column changes supplied", "VALIDATION_ERROR");
    return statements;
  },
};
