import { StudioError } from "../../core/errors";
import type { StructureColumnInput } from "../../core/types";

// Validation + DDL fragments shared by every SQL dialect. A name that Quipu
// creates has to be a plain one (assertSqlIdentifier). A name that is already
// in the database can be anything ("order-items", "First Name"), so it is
// taken as it is (existingName) and each dialect's quoteIdent escapes it.

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

export function assertSqlIdentifier(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new StudioError(422, `${label} is required`, "VALIDATION_ERROR");
  }
  const name = value.trim();
  if (!IDENTIFIER_RE.test(name)) {
    throw new StudioError(
      422,
      `${label} must start with a letter or underscore and contain only letters, numbers, and underscores`,
      "VALIDATION_ERROR",
    );
  }
  return name;
}

/** A table or column that is already there. Never trimmed: a space can be part of the name. No engine allows a NUL in one. */
export function existingName(value: unknown, label: string): string {
  if (typeof value !== "string" || value === "" || value.includes("\0")) {
    throw new StudioError(422, `${label} is required`, "VALIDATION_ERROR");
  }
  return value;
}

export function sqlStringLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

const TRUE_WORDS = new Set(["true", "t", "yes", "y", "on", "1"]);
const FALSE_WORDS = new Set(["false", "f", "no", "n", "off", "0"]);

/** Reads the usual spellings of true and false (a CSV has TRUE, yes, 1...) and refuses anything else. */
export function toBoolean(value: unknown): boolean {
  const word = String(value).trim().toLowerCase();
  if (TRUE_WORDS.has(word)) return true;
  if (FALSE_WORDS.has(word)) return false;
  throw new StudioError(422, `Invalid true/false value: ${String(value)}`, "VALIDATION_ERROR");
}

/** For engines that keep a boolean as a number: 1 or 0, and any other number (a tinyint(1) can hold 2) as it is. */
export function booleanNumber(value: unknown): string {
  const text = String(value).trim();
  if (/^-?\d+$/.test(text)) return text;
  return toBoolean(value) ? "1" : "0";
}

export function numericLiteral(value: unknown): string {
  const text = String(value).trim();
  if (text !== "" && Number.isFinite(Number(text))) return text;
  const message = text.startsWith("[")
    ? `Column expects a single number, but data contains an array: ${text}. This is a data integrity issue — check the database for malformed records.`
    : `Invalid numeric value: ${text}`;
  throw new StudioError(422, message, "VALIDATION_ERROR");
}

/**
 * Escapes user text for a LIKE pattern that is used with `ESCAPE '!'`.
 * "!" is the escape character in every dialect (instead of backslash, whose
 * meaning inside string literals differs per engine), so a typed 50% or a_b
 * matches itself rather than acting as a wildcard.
 */
export function escapeLike(text: string): string {
  return text.replace(/[!%_]/g, (c) => `!${c}`);
}

export const LIKE_ESCAPE_CLAUSE = "ESCAPE '!'";

export function likePattern(text: string, mode: "contains" | "starts_with" | "ends_with"): string {
  const body = escapeLike(text);
  return mode === "contains" ? `%${body}%` : mode === "starts_with" ? `${body}%` : `%${body}`;
}

/** True for column types that are plain text in every engine's own terms. */
export const TEXT_LIKE_TYPES = new Set([
  "text", "character varying", "varchar", "character", "char", "bpchar", "citext",
  "tinytext", "mediumtext", "longtext",
]);

/**
 * The bare type name a raw dbType string reports, with any (length,
 * precision) modifier dropped and whitespace collapsed — "character
 * varying(255)" → "character varying", "int(11) unsigned" → "int unsigned",
 * "timestamp(3) with time zone" → "timestamp with time zone".
 *
 * Every kindForDbType below matches on THIS, by exact equality against a
 * lookup table — never dbType.includes(substring). That loose-match style
 * is exactly what turned a Postgres "integer[]" array column into a scalar
 * Int (it still contains "integer") and a MySQL spatial "point" column into
 * an Int too (it contains "int" — po-int). A new type the underlying engine
 * adds tomorrow just falls through to the safe default (String, still
 * round-trips as free text) instead of silently colliding with an existing
 * substring.
 */
export function baseTypeToken(dbType: string): string {
  return dbType
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Aliases for the structure designer's type dropdown → concrete SQL types. */
export const TYPE_ALIASES: Record<string, string> = {
  text: "text",
  varchar: "varchar(255)",
  char: "char(1)",
  smallint: "smallint",
  integer: "integer",
  bigint: "bigint",
  numeric: "numeric(12,2)",
  real: "real",
  "double precision": "double precision",
  money: "money",
  boolean: "boolean",
  date: "date",
  time: "time",
  timestamp: "timestamp(3)",
  timestamptz: "timestamptz",
  interval: "interval",
  json: "json",
  jsonb: "jsonb",
  uuid: "uuid",
  inet: "inet",
  bytea: "bytea",
};

export function normalizeColumnType(value: string, aliases: Record<string, string> = TYPE_ALIASES): string {
  const raw = value.trim();
  const aliased = aliases[raw.toLowerCase()] ?? raw;
  if (/[;]|--|\/\*|\*\//.test(aliased)) {
    throw new StudioError(422, "Column type contains unsupported SQL syntax", "VALIDATION_ERROR");
  }
  if (!/^[A-Za-z][A-Za-z0-9_]*(?:\s+[A-Za-z][A-Za-z0-9_]*){0,3}(?:\(\d+(?:\s*,\s*\d+)?\))?$/.test(aliased)) {
    throw new StudioError(422, `Unsupported column type: ${value}`, "VALIDATION_ERROR");
  }
  return aliased;
}

export function normalizeDefaultExpression(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const raw = value.trim();
  if (!raw) return null;
  if (/[;]|--|\/\*|\*\//.test(raw)) {
    throw new StudioError(422, "Default value contains unsupported SQL syntax", "VALIDATION_ERROR");
  }
  return raw;
}

export function columnDefinition(
  input: StructureColumnInput,
  inlinePrimaryKey: boolean,
  quoteIdent: (name: string) => string,
  aliases?: Record<string, string>,
): string {
  const name = quoteIdent(assertSqlIdentifier(input.name, "Column name"));
  const type = normalizeColumnType(input.type, aliases);
  const primaryKey = Boolean(input.primaryKey);
  const nullable = primaryKey ? false : input.nullable !== false;
  const defaultExpression = normalizeDefaultExpression(input.defaultValue);
  const parts = [name, type];
  if (!nullable) parts.push("NOT NULL");
  if (defaultExpression) parts.push(`DEFAULT ${defaultExpression}`);
  if (inlinePrimaryKey && primaryKey) parts.push("PRIMARY KEY");
  if (input.unique && !primaryKey) parts.push("UNIQUE");
  return parts.join(" ");
}

export function bufferToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}
