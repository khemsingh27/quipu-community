// SELECT-vs-mutating classifier for the Quipu SQL console. This is a
// UX safety net driving the confirmation-dialog gate, NOT a security boundary
// — the developer already has full DB access by design. Biased to
// over-classify as MUTATING: the one failure mode that matters is the dialog
// silently not showing when it should have.

export type StatementKind = "READ" | "MUTATING";

const READ_ONLY_KEYWORDS = new Set(["SELECT", "WITH", "EXPLAIN", "SHOW", "TABLE", "VALUES", "DESCRIBE", "DESC"]);
const MUTATING_KEYWORDS = ["INSERT", "UPDATE", "DELETE", "TRUNCATE", "ALTER", "DROP", "CREATE", "GRANT", "REVOKE", "COPY", "VACUUM", "MERGE"];

export interface ClassifyResult {
  kind: StatementKind;
  firstKeyword: string;
}

function stripLeadingComments(sql: string): string {
  let s = sql;
  for (;;) {
    const trimmed = s.replace(/^\s+/, "");
    if (trimmed.startsWith("--")) {
      const nl = trimmed.indexOf("\n");
      s = nl === -1 ? "" : trimmed.slice(nl + 1);
      continue;
    }
    if (trimmed.startsWith("/*")) {
      const end = trimmed.indexOf("*/");
      s = end === -1 ? "" : trimmed.slice(end + 2);
      continue;
    }
    return trimmed;
  }
}

// One statement at a time. A trailing `;` is fine. With an engine given (the
// SQL console), a `;` inside a string, a quoted name or a comment doesn't
// count. Without one, any other `;` does: MCP uses that stricter form.
export function hasMultipleStatements(sql: string, engine?: string): boolean {
  const text = engine ? withoutLiterals(sql, engine) : sql;
  return text.trim().replace(/[;\s]+$/, "").includes(";");
}

/** The SQL with strings and quoted names emptied and comments removed. */
function withoutLiterals(sql: string, engine: string): string {
  const mysql = engine === "mysql";
  const postgres = engine === "postgres";
  let out = "";
  let i = 0;
  const skipTo = (end: number): void => {
    i = end === -1 ? sql.length : end;
  };
  const skipQuoted = (quote: string, backslash: boolean): void => {
    let j = i + 1;
    while (j < sql.length) {
      if (backslash && sql[j] === "\\") j += 2;
      else if (sql[j] !== quote) j++;
      else if (sql[j + 1] === quote) j += 2;
      else break;
    }
    out += quote + quote;
    i = Math.min(j + 1, sql.length);
  };

  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "'") {
      const escapeString = postgres && /(^|[^A-Za-z0-9_$])e$/i.test(sql.slice(Math.max(0, i - 2), i));
      skipQuoted("'", mysql || escapeString);
    } else if (c === '"') {
      skipQuoted('"', mysql);
    } else if (c === "`" && !postgres) {
      skipQuoted("`", false);
    } else if (c === "[" && engine === "sqlite") {
      const close = sql.indexOf("]", i);
      out += "[]";
      skipTo(close === -1 ? -1 : close + 1);
    } else if ((c === "-" && next === "-" && (!mysql || /^\s?$/.test(sql.slice(i + 2, i + 3)))) || (c === "#" && mysql)) {
      skipTo(sql.indexOf("\n", i));
    } else if (c === "/" && next === "*") {
      // MySQL runs what is inside /*! ... */, so that stays in.
      if (mysql && sql[i + 2] === "!") {
        out += "/*!";
        i += 3;
        continue;
      }
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql.startsWith("*/", i)) {
          depth--;
          i += 2;
        } else if (postgres && sql.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else i++;
      }
      out += " ";
    } else {
      const tag = c === "$" && postgres && !/[A-Za-z0-9_$]/.test(sql[i - 1] ?? "") ? /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 70))?.[0] : undefined;
      if (tag) {
        const close = sql.indexOf(tag, i + tag.length);
        out += "''";
        skipTo(close === -1 ? -1 : close + tag.length);
      } else {
        out += c;
        i++;
      }
    }
  }
  return out;
}

const TRANSACTION_COMMAND = /^(?:BEGIN|END|ABORT|SAVEPOINT|RELEASE|START\s+TRANSACTION|(?:COMMIT|ROLLBACK)(?!\s+PREPARED))\b/i;
const MYSQL_AUTOCOMMIT = /^SET\s+(?:@@)?(?:(?:SESSION|LOCAL)[\s.]+)?`?autocommit\b/i;

export const TRANSACTION_COMMAND_MESSAGE =
  "BEGIN, COMMIT and ROLLBACK can't be used here. Every run may go to a different database connection, so they would not cover the same statements. Each statement is saved as soon as it succeeds.";

/** BEGIN, COMMIT and the like. One sent to a pooled connection leaves it inside a transaction, and later changes on it are lost. */
export function isTransactionCommand(sql: string, engine = ""): boolean {
  const text = withoutLiterals(sql, engine).trim();
  return TRANSACTION_COMMAND.test(text) || (engine === "mysql" && MYSQL_AUTOCOMMIT.test(text));
}

export function classifyStatement(sql: string): ClassifyResult {
  const stripped = stripLeadingComments(sql);
  const firstKeyword = (stripped.match(/^[A-Za-z]+/)?.[0] ?? "").toUpperCase();

  // Unknown/unrecognized statements default to mutating, never to read-only.
  if (!READ_ONLY_KEYWORDS.has(firstKeyword)) {
    return { kind: "MUTATING", firstKeyword: firstKeyword || "UNKNOWN" };
  }

  // `WITH x AS (...) INSERT/UPDATE/DELETE ...` bypass: a CTE-prefixed
  // statement can still end in a real mutation. Word-boundary scan is a
  // heuristic (not a real parser) — good enough for a confirmation-dialog gate.
  if (firstKeyword === "WITH") {
    const re = new RegExp(`\\b(${MUTATING_KEYWORDS.join("|")})\\b`, "i");
    if (re.test(stripped.slice(4))) return { kind: "MUTATING", firstKeyword };
  }

  return { kind: "READ", firstKeyword };
}
