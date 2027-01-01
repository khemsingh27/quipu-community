// Identifier-normalizing pass for the SQL console: rewrites unquoted
// identifiers to their canonical (case-correct, quoted) form using a map the
// driver builds from live introspection — so `select issuedate from bill`
// works against a schema whose real names are "issueDate" / "Bill".
// Only for engines that fold unquoted names to lower case (Postgres): MySQL
// and SQLite find the column in any case, and MySQL reads "issueDate" as text.
// String literals, quoted identifiers, comments and dollar-quoted bodies are
// passed through untouched.

export interface NormalizedSql {
  sql: string;
  changed: boolean;
}

const IDENT_START = /[A-Za-z_]/;
const IDENT_PART = /[A-Za-z0-9_$]/;

// The identifier map is built from every real table/column name in the
// schema (identifierMap() in drivers/sql-driver/identifiers.ts) — nothing stops a schema
// from having, say, a column literally named `limit` or `order`. Bare SQL
// keywords are never meant to go through that lookup regardless: a
// standalone `LIMIT` in `... LIMIT 20` is syntax, not a reference to some
// column named limit, and rewriting it to `"limit" 20` breaks the query
// outright. This is a fixed denylist, not schema-derived, so it can't be
// fooled by what any particular database happens to contain — every one of
// these words is skipped by the identifier lookup below, always. A genuine
// column named e.g. `limit` still works fine when referenced anywhere the
// grammar doesn't already treat that position as a keyword (and always
// works if the user quotes it, same as any other reserved word).
const RESERVED_KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "GROUP", "BY", "ORDER", "HAVING", "LIMIT", "OFFSET", "FETCH", "FIRST", "NEXT", "ROW", "ROWS", "ONLY",
  "JOIN", "INNER", "LEFT", "RIGHT", "FULL", "OUTER", "CROSS", "NATURAL", "ON", "USING", "LATERAL",
  "AS", "AND", "OR", "NOT", "IN", "IS", "NULL", "LIKE", "ILIKE", "BETWEEN", "EXISTS", "ANY", "SOME", "ALL", "DISTINCT",
  "UNION", "INTERSECT", "EXCEPT",
  "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "MERGE", "RETURNING",
  "CREATE", "ALTER", "DROP", "TRUNCATE", "TABLE", "INDEX", "VIEW", "SCHEMA", "DATABASE", "COLUMN", "ADD", "RENAME", "TO", "IF",
  "PRIMARY", "FOREIGN", "KEY", "REFERENCES", "CONSTRAINT", "UNIQUE", "CHECK", "DEFAULT", "CASCADE", "RESTRICT",
  "CASE", "WHEN", "THEN", "ELSE", "END",
  "ASC", "DESC", "WITH", "RECURSIVE", "TRUE", "FALSE", "UNKNOWN",
  "BEGIN", "COMMIT", "ROLLBACK", "TRANSACTION", "GRANT", "REVOKE", "EXPLAIN", "ANALYZE", "VACUUM",
  "FOR", "LOCK", "SHARE", "OF", "WINDOW", "OVER", "PARTITION",
]);

/** Name as typed, or its lowercase form → canonical identifier. */
export type IdentifierMap = Map<string, string>;

export function buildIdentifierMap(entries: Iterable<string>): IdentifierMap {
  const map: IdentifierMap = new Map();
  for (const name of entries) {
    const lower = name.toLowerCase();
    map.set(name, name);
    // With both userId and userid in the schema, a typed userid means userid.
    if (map.get(lower) !== lower) map.set(lower, name);
  }
  return map;
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

// An all-lowercase name needs no quotes in any case it is typed in, and
// quoting it would turn a keyword into a name (ALTER COLUMN x TYPE bigint).
function shouldQuote(canonical: string): boolean {
  return canonical !== canonical.toLowerCase();
}

function readSingleQuoted(sql: string, start: number): number {
  let i = start + 1;
  while (i < sql.length) {
    if (sql[i] === "'") {
      if (sql[i + 1] === "'") {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return sql.length;
}

function readDoubleQuoted(sql: string, start: number): number {
  let i = start + 1;
  while (i < sql.length) {
    if (sql[i] === '"') {
      if (sql[i + 1] === '"') {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  return sql.length;
}

function readLineComment(sql: string, start: number): number {
  const end = sql.indexOf("\n", start + 2);
  return end === -1 ? sql.length : end;
}

function readBlockComment(sql: string, start: number): number {
  const end = sql.indexOf("*/", start + 2);
  return end === -1 ? sql.length : end + 2;
}

function readDollarQuoted(sql: string, start: number): number | null {
  const tag = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(sql.slice(start))?.[0];
  if (!tag) return null;
  const end = sql.indexOf(tag, start + tag.length);
  return end === -1 ? sql.length : end + tag.length;
}

export function normalizeSqlIdentifiers(sql: string, identifiers: IdentifierMap): NormalizedSql {
  let out = "";
  let changed = false;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === "'") {
      const end = readSingleQuoted(sql, i);
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '"') {
      const end = readDoubleQuoted(sql, i);
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "-" && next === "-") {
      const end = readLineComment(sql, i);
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = readBlockComment(sql, i);
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "$") {
      const end = readDollarQuoted(sql, i);
      if (end !== null) {
        out += sql.slice(i, end);
        i = end;
        continue;
      }
    }

    if (IDENT_START.test(ch)) {
      let end = i + 1;
      while (end < sql.length && IDENT_PART.test(sql[end])) end += 1;

      const raw = sql.slice(i, end);
      const canonical = RESERVED_KEYWORDS.has(raw.toUpperCase()) ? undefined : (identifiers.get(raw) ?? identifiers.get(raw.toLowerCase()));
      if (canonical && shouldQuote(canonical)) {
        out += quoteIdentifier(canonical);
        changed = true;
      } else {
        out += raw;
      }
      i = end;
      continue;
    }

    out += ch;
    i += 1;
  }

  return { sql: out, changed };
}
