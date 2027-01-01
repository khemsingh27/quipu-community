// Strict read-only gate for SQL that an external AI client sends to Quipu
// (the MCP bridge). Unlike sql-classify.ts (a first-keyword UX check for the
// human console), this one is meant to stand in front of untrusted SQL, so it
// is an ALLOW-list: exactly one statement, starting with a read keyword, with
// no INTO, no row locks, no data-modifying words in a WITH, and no call to a
// function on the deny-list below. Anything it cannot lex is rejected.
//
// It is only half of the protection. The driver also runs the statement in a
// read-only transaction that is always rolled back (see queryReadOnly in
// drivers/sql-driver/readonly.ts), which is what stops anything this list misses -
// for example a user-defined function that writes. This file is pure: no I/O,
// no engine imports.
//
// The tokenizer mirrors each engine's own lexer for the parts that matter
// (comments, string literals, quoted identifiers), so a keyword hidden in a
// literal is not seen and a keyword hidden from us is not run either. Two
// server settings could make the server lex differently from this file, and
// the driver pins both before running anything: Postgres
// standard_conforming_strings = on, and MySQL sql_mode without ANSI_QUOTES /
// NO_BACKSLASH_ESCAPES.

export type ReadOnlyEngine = "postgres" | "mysql" | "sqlite";
export type ReadOnlyCheck = { ok: true } | { ok: false; reason: string };

export const READ_ONLY_MAX_SQL_LENGTH = 20_000;

/** What the driver needs after a statement passed the gate. */
export interface ReadOnlyStatement {
  ok: true;
  /** The statement without its trailing `;` (and anything after it, which can only be comments). */
  statement: string;
  /** Leading keyword, upper case: SELECT, WITH, VALUES, TABLE, SHOW, DESCRIBE, DESC or EXPLAIN. */
  keyword: string;
  /** True for SELECT/WITH/VALUES/TABLE (a plain query that can sit inside a cursor); false for SHOW/EXPLAIN/DESCRIBE. */
  isQuery: boolean;
}

// ── deny-listed functions ───────────────────────────────────────────────────
// Matched case-insensitively on the function name (the last part of a
// schema-qualified name, quoted or not) when it is followed by `(`. Every
// engine's list is applied to every engine: a Postgres name on MySQL would
// only fail anyway, and one table is easier to review.
const DENIED_FUNCTIONS: { why: string; names?: string[]; prefixes?: string[] }[] = [
  // Postgres: sequences move even when the transaction is rolled back.
  { why: "it reads or moves a sequence", names: ["nextval", "setval", "currval", "lastval"] },
  // Postgres: server files and large objects (lo_import reads a server file into the database).
  {
    why: "it reads server files or large objects",
    names: ["pg_stat_file", "loread", "lowrite"],
    prefixes: ["pg_read_", "pg_ls_", "pg_file_", "lo_"],
  },
  // Sleeping holds a connection (and a snapshot) open for nothing.
  { why: "it sleeps or burns CPU on purpose", names: ["sleep", "benchmark"], prefixes: ["pg_sleep"] },
  // Locks outlive the statement (session-level advisory/named locks survive ROLLBACK).
  {
    why: "it takes or releases locks",
    names: ["get_lock", "release_lock", "release_all_locks"],
    prefixes: ["pg_advisory_", "pg_try_advisory_"],
  },
  // Postgres: signalling other sessions, server admin, replication, stats reset.
  {
    why: "it signals other sessions or changes server state",
    names: [
      "pg_terminate_backend", "pg_cancel_backend", "pg_reload_conf", "pg_rotate_logfile", "pg_switch_wal",
      "pg_switch_xlog", "pg_promote", "pg_log_backend_memory_contexts", "pg_notify", "pg_import_system_collations",
      "pg_start_backup", "pg_stop_backup", "pg_stat_statements_reset",
    ],
    prefixes: ["pg_create_", "pg_drop_", "pg_replication_", "pg_logical_", "pg_wal_replay_", "pg_backup_", "pg_stat_reset"],
  },
  // Postgres: changes a setting (set_config(..., false) would outlive the query).
  { why: "it changes a setting", names: ["set_config"] },
  // Postgres: assigns a transaction id, which is a write.
  { why: "it assigns a transaction id", names: ["txid_current", "pg_current_xact_id"] },
  // Postgres: runs SQL handed to it as a string (the gate cannot see inside) or opens connections elsewhere.
  {
    why: "it runs SQL from a string or connects to another database",
    prefixes: ["dblink", "query_to_xml", "cursor_to_xml", "database_to_xml", "schema_to_xml"],
  },
  // MySQL: reads server files, waits on replication, runs OS commands (sys_exec UDFs), admin UDFs.
  {
    why: "it reads server files, waits on replication or changes server state",
    names: ["load_file", "master_pos_wait", "source_pos_wait", "wait_for_executed_gtid_set", "wait_until_sql_thread_after_gtids", "sys_exec", "sys_eval"],
    prefixes: ["asynchronous_connection_failover_", "group_replication_", "keyring_"],
  },
  // SQLite: loads native code, touches files (fileio extension / CLI helpers), fts3_tokenizer can register a C pointer.
  { why: "it loads code or touches files", names: ["load_extension", "readfile", "writefile", "edit", "fts3_tokenizer"] },
];

function deniedFunction(name: string): string | null {
  const n = name.toLowerCase();
  for (const group of DENIED_FUNCTIONS) {
    if (group.names?.includes(n) || group.prefixes?.some((p) => n.startsWith(p))) return group.why;
  }
  return null;
}

// Statement words that can only mean a write, DDL, session or transaction
// control when they appear inside a WITH (Postgres allows INSERT/UPDATE/
// DELETE/MERGE as CTEs; MySQL allows WITH ... UPDATE/DELETE). A word followed
// by `(` is a function (MySQL INSERT(), REPLACE(), TRUNCATE()), and SET after
// CHARACTER is MySQL's CHARACTER SET.
const STATEMENT_WORDS = new Set([
  "INSERT", "UPDATE", "DELETE", "MERGE", "REPLACE", "TRUNCATE", "CREATE", "ALTER", "DROP", "RENAME", "GRANT", "REVOKE",
  "CALL", "DO", "COPY", "LOAD", "HANDLER", "SET", "RESET", "LOCK", "UNLOCK", "VACUUM", "ANALYZE", "ANALYSE", "REINDEX",
  "CLUSTER", "REFRESH", "NOTIFY", "LISTEN", "UNLISTEN", "PREPARE", "EXECUTE", "DEALLOCATE", "DISCARD", "SAVEPOINT",
  "RELEASE", "BEGIN", "START", "COMMIT", "ROLLBACK", "ATTACH", "DETACH", "PRAGMA",
]);

const QUERY_KEYWORDS: Record<ReadOnlyEngine, Set<string>> = {
  postgres: new Set(["SELECT", "WITH", "VALUES", "TABLE"]),
  mysql: new Set(["SELECT", "WITH", "VALUES", "TABLE"]),
  sqlite: new Set(["SELECT", "WITH", "VALUES"]),
};
const UTILITY_KEYWORDS: Record<ReadOnlyEngine, Set<string>> = {
  postgres: new Set(["SHOW", "EXPLAIN"]),
  mysql: new Set(["SHOW", "EXPLAIN", "DESCRIBE", "DESC"]),
  sqlite: new Set(["EXPLAIN"]),
};

// ── tokenizer ───────────────────────────────────────────────────────────────

type Token =
  | { t: "word"; v: string; start: number; end: number } // v = upper case
  | { t: "qident"; v: string; start: number; end: number } // v = unquoted content
  | { t: "string"; start: number; end: number }
  | { t: "num"; start: number; end: number }
  | { t: "punct"; v: string; start: number; end: number };

class LexError extends Error {}

const isSpace = (c: string): boolean => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v";
const isWordStart = (c: string): boolean => /[A-Za-z_]/.test(c);
const isWordPart = (c: string): boolean => /[A-Za-z0-9_$]/.test(c);
const isDigit = (c: string): boolean => c >= "0" && c <= "9";

function tokenize(sql: string, engine: ReadOnlyEngine): Token[] {
  const tokens: Token[] = [];
  const n = sql.length;
  let i = 0;

  // Reads a quoted run starting at `i` (on the opening quote). `doubling`:
  // a doubled quote is an escaped quote. `backslash`: a backslash escapes the
  // next character. Returns the index just past the closing quote.
  const readQuoted = (open: number, quote: string, backslash: boolean, what: string): number => {
    let j = open + 1;
    for (;;) {
      if (j >= n) throw new LexError(`Unterminated ${what}`);
      const c = sql[j];
      if (backslash && c === "\\") {
        j += 2;
        continue;
      }
      if (c === quote) {
        if (sql[j + 1] === quote) {
          j += 2;
          continue;
        }
        return j + 1;
      }
      j++;
    }
  };
  const unquote = (raw: string, quote: string): string => raw.slice(1, -1).split(quote + quote).join(quote);

  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];

    if (isSpace(c)) {
      i++;
      continue;
    }
    const code = c.charCodeAt(0);
    if (code < 32 || code > 126) {
      throw new LexError(
        code > 126
          ? "Non-ASCII characters are only allowed inside quoted strings or identifiers"
          : "Control characters are not allowed outside quoted strings",
      );
    }

    // -- line comment (MySQL: only when followed by whitespace/control char or the end)
    if (c === "-" && next === "-" && (engine !== "mysql" || i + 2 >= n || sql.charCodeAt(i + 2) <= 32)) {
      while (i < n && sql[i] !== "\n" && sql[i] !== "\r") i++;
      continue;
    }
    // # line comment (MySQL only; an operator elsewhere)
    if (c === "#" && engine === "mysql") {
      while (i < n && sql[i] !== "\n" && sql[i] !== "\r") i++;
      continue;
    }
    // /* block comment */ (nested in Postgres only)
    if (c === "/" && next === "*") {
      if (engine === "mysql") {
        const marker = sql[i + 2];
        if (marker === "!" || (marker === "M" && sql[i + 3] === "!")) throw new LexError("MySQL executable comments (/*! ... */) are not allowed");
        if (marker === "+") throw new LexError("MySQL optimizer hints (/*+ ... */) are not allowed");
      }
      let depth = 1;
      let j = i + 2;
      while (depth > 0) {
        if (j >= n) throw new LexError("Unterminated /* comment");
        if (sql[j] === "*" && sql[j + 1] === "/") {
          depth--;
          j += 2;
        } else if (engine === "postgres" && sql[j] === "/" && sql[j + 1] === "*") {
          depth++;
          j += 2;
        } else j++;
      }
      i = j;
      continue;
    }

    // 'string'
    if (c === "'") {
      const end = readQuoted(i, "'", engine === "mysql", "string literal");
      tokens.push({ t: "string", start: i, end });
      i = end;
      continue;
    }
    // "..." - an identifier in Postgres/SQLite, a string in MySQL (ANSI_QUOTES is turned off by the driver)
    if (c === '"') {
      const end = readQuoted(i, '"', engine === "mysql", engine === "mysql" ? "string literal" : "quoted identifier");
      tokens.push(engine === "mysql" ? { t: "string", start: i, end } : { t: "qident", v: unquote(sql.slice(i, end), '"'), start: i, end });
      i = end;
      continue;
    }
    // `identifier` (MySQL, SQLite)
    if (c === "`" && engine !== "postgres") {
      const end = readQuoted(i, "`", false, "quoted identifier");
      tokens.push({ t: "qident", v: unquote(sql.slice(i, end), "`"), start: i, end });
      i = end;
      continue;
    }
    // [identifier] (SQLite)
    if (c === "[" && engine === "sqlite") {
      const close = sql.indexOf("]", i + 1);
      if (close === -1) throw new LexError("Unterminated [identifier]");
      tokens.push({ t: "qident", v: sql.slice(i + 1, close), start: i, end: close + 1 });
      i = close + 1;
      continue;
    }
    // $tag$ ... $tag$ and $1 (Postgres). Mid-word `$` never reaches here: it is part of the word.
    if (c === "$" && engine === "postgres") {
      if (isDigit(next ?? "")) {
        let j = i + 1;
        while (j < n && isDigit(sql[j])) j++;
        if (j < n && isWordPart(sql[j])) throw new LexError("Unexpected characters after a $n parameter");
        tokens.push({ t: "num", start: i, end: j });
        i = j;
        continue;
      }
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 70));
      if (!m) throw new LexError("Unexpected $ in SQL");
      const close = sql.indexOf(m[0], i + m[0].length);
      if (close === -1) throw new LexError("Unterminated $$ string");
      tokens.push({ t: "string", start: i, end: close + m[0].length });
      i = close + m[0].length;
      continue;
    }

    // numbers; a number glued to letters (1INTO) is rejected, servers disagree on how to split it
    if (isDigit(c) || (c === "." && isDigit(next ?? ""))) {
      const m = /^(?:0[xX][0-9A-Fa-f_]+|0[bB][01_]+|0[oO][0-7_]+|(?:[0-9][0-9_]*)?\.?[0-9_]*(?:[eE][+-]?[0-9_]+)?)/.exec(sql.slice(i));
      const len = m && m[0].length > 0 ? m[0].length : 1;
      const after = sql[i + len];
      if (after !== undefined && (isWordPart(after) || after === "'" || after === '"')) {
        throw new LexError("A number directly followed by letters is ambiguous - add a space");
      }
      tokens.push({ t: "num", start: i, end: i + len });
      i += len;
      continue;
    }

    // words (MySQL/SQLite also start identifiers/parameters with $)
    if (isWordStart(c) || (c === "$" && engine !== "postgres")) {
      let j = i + 1;
      while (j < n && isWordPart(sql[j])) j++;
      const word = sql.slice(i, j);
      const upper = word.toUpperCase();
      if (engine === "postgres") {
        // E'...' - backslash escapes are active in this one kind of literal.
        if (upper === "E" && sql[j] === "'") {
          const end = readQuoted(j, "'", true, "string literal");
          tokens.push({ t: "string", start: i, end });
          i = end;
          continue;
        }
        // U&'...' / U&"..." unicode escapes could spell any name; not worth the risk.
        if (upper === "U" && sql[j] === "&" && (sql[j + 1] === "'" || sql[j + 1] === '"')) {
          throw new LexError('U&"..." unicode-escaped strings and identifiers are not allowed');
        }
      }
      tokens.push({ t: "word", v: upper, start: i, end: j });
      i = j;
      continue;
    }

    // everything else is a one-character punctuation/operator token
    tokens.push({ t: "punct", v: c, start: i, end: i + 1 });
    i++;
  }
  return tokens;
}

// ── statement checks ────────────────────────────────────────────────────────

type Verdict = { ok: true; keyword: string; isQuery: boolean } | { ok: false; reason: string };

const isWord = (tok: Token | undefined, ...words: string[]): boolean => tok?.t === "word" && words.includes(tok.v);
const isPunct = (tok: Token | undefined, v: string): boolean => tok?.t === "punct" && tok.v === v;
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/** Checks the statement that starts at toks[from] (leading-keyword allow-list and EXPLAIN). */
function checkLeading(toks: Token[], from: number, engine: ReadOnlyEngine, allowUtility: boolean): Verdict {
  let i = from;
  let parens = 0;
  while (isPunct(toks[i], "(")) {
    parens++;
    i++;
  }
  const first = toks[i];
  if (first?.t !== "word") return fail("A read-only query must start with SELECT, WITH, VALUES, TABLE, SHOW, DESCRIBE or EXPLAIN");
  const kw = first.v;

  if (QUERY_KEYWORDS[engine].has(kw)) return { ok: true, keyword: kw, isQuery: true };
  if (!UTILITY_KEYWORDS[engine].has(kw) || !allowUtility || parens > 0) {
    if (UTILITY_KEYWORDS[engine].has(kw)) return fail(`${kw} cannot be used here in read-only mode`);
    return fail(`${kw} statements are not allowed in read-only mode`);
  }
  if (kw === "SHOW") return { ok: true, keyword: kw, isQuery: false };

  // EXPLAIN / DESCRIBE / DESC: options, then a statement that must itself pass (and is never executed: no ANALYZE).
  let j = i + 1;
  const analyzeMsg = "EXPLAIN ANALYZE runs the statement, so it is not allowed in read-only mode";
  if (engine === "postgres") {
    if (isPunct(toks[j], "(")) {
      let depth = 0;
      for (; j < toks.length; j++) {
        if (isPunct(toks[j], "(")) depth++;
        else if (isPunct(toks[j], ")") && --depth === 0) break;
        else if (isWord(toks[j], "ANALYZE", "ANALYSE")) return fail(analyzeMsg);
      }
      if (depth !== 0) return fail("Unbalanced parentheses in EXPLAIN options");
      j++;
    }
    while (isWord(toks[j], "ANALYZE", "ANALYSE", "VERBOSE")) {
      if (!isWord(toks[j], "VERBOSE")) return fail(analyzeMsg);
      j++;
    }
  } else if (engine === "mysql") {
    for (;;) {
      if (isWord(toks[j], "ANALYZE", "ANALYSE")) return fail(analyzeMsg);
      if (isWord(toks[j], "EXTENDED", "PARTITIONS")) j++;
      else if (isWord(toks[j], "FORMAT") && isPunct(toks[j + 1], "=") && toks[j + 2]?.t === "word") j += 3;
      else break;
    }
    if (isWord(toks[j], "FOR")) return fail("EXPLAIN FOR CONNECTION is not allowed in read-only mode");
    const target = toks[j];
    // DESCRIBE table [column] form: name [. name] [column | 'pattern'], nothing else.
    const keywordTarget = target?.t === "word" && (QUERY_KEYWORDS.mysql.has(target.v) || UTILITY_KEYWORDS.mysql.has(target.v) || STATEMENT_WORDS.has(target.v));
    if (target && !isPunct(target, "(") && !keywordTarget) {
      const rest = toks.slice(j);
      const name = (t: Token | undefined): boolean => t?.t === "word" || t?.t === "qident";
      let k = 0;
      if (!name(rest[k++])) return fail(`${kw} must be followed by a SELECT statement or a table name`);
      if (isPunct(rest[k], ".")) {
        k++;
        if (!name(rest[k++])) return fail(`${kw} must be followed by a SELECT statement or a table name`);
      }
      if (k < rest.length && (name(rest[k]) || rest[k].t === "string")) k++;
      if (k !== rest.length) return fail(`${kw} must be followed by a SELECT statement or a table name`);
      return { ok: true, keyword: kw, isQuery: false };
    }
  } else if (isWord(toks[j], "QUERY") && isWord(toks[j + 1], "PLAN")) {
    j += 2;
  }
  if (j >= toks.length) return fail(`${kw} must be followed by the statement to explain`);
  const inner = checkLeading(toks, j, engine, false);
  if (!inner.ok) return inner.reason.endsWith("cannot be used here in read-only mode") ? fail(`${kw} can only explain a SELECT, WITH, VALUES or TABLE query`) : inner;
  return { ok: true, keyword: kw, isQuery: false };
}

/** Full analysis; checkReadOnlySql is the boolean-ish wrapper the MCP bridge calls. */
export function analyzeReadOnlySql(sql: string, engine: ReadOnlyEngine): ReadOnlyStatement | { ok: false; reason: string } {
  if (engine !== "postgres" && engine !== "mysql" && engine !== "sqlite") return fail(`Unsupported engine for read-only queries: ${String(engine)}`);
  if (typeof sql !== "string" || !sql.trim()) return fail("SQL is empty");
  if (sql.length > READ_ONLY_MAX_SQL_LENGTH) return fail(`SQL is longer than ${READ_ONLY_MAX_SQL_LENGTH} characters`);

  let toks: Token[];
  try {
    toks = tokenize(sql, engine);
  } catch (err) {
    return fail(err instanceof LexError ? err.message : "SQL could not be read");
  }
  if (toks.length === 0) return fail("SQL is empty (only comments)");

  // One statement; a single trailing `;` (followed by nothing but comments) is fine.
  let statementEnd = sql.length;
  const semi = toks.findIndex((t) => isPunct(t, ";"));
  if (semi !== -1) {
    if (semi !== toks.length - 1) return fail("Only one statement is allowed");
    statementEnd = toks[semi].start;
    toks = toks.slice(0, semi);
    if (toks.length === 0) return fail("SQL is empty");
  }

  const leading = checkLeading(toks, 0, engine, true);
  if (!leading.ok) return leading;

  const hasWith = toks.some((t) => isWord(t, "WITH"));
  for (let k = 0; k < toks.length; k++) {
    const tok = toks[k];
    const next = toks[k + 1];
    if (tok.t === "word") {
      if (tok.v === "INTO") return fail("INTO clauses are not allowed in read-only mode");
      if (tok.v === "FOR" && isWord(next, "UPDATE", "SHARE", "NO", "KEY")) {
        return fail("Row-locking clauses (FOR UPDATE / FOR SHARE) are not allowed in read-only mode");
      }
      if (tok.v === "LOCK" && isWord(next, "IN")) return fail("LOCK IN SHARE MODE is not allowed in read-only mode");
      if (hasWith && STATEMENT_WORDS.has(tok.v) && !isPunct(next, "(") && !(tok.v === "SET" && isWord(toks[k - 1], "CHARACTER"))) {
        return fail(`${tok.v} is not allowed in a read-only query (if it is a column or table name, quote it)`);
      }
    }
    if ((tok.t === "word" || tok.t === "qident") && isPunct(next, "(")) {
      const name = tok.t === "word" ? sql.slice(tok.start, tok.end) : tok.v;
      const why = deniedFunction(name);
      if (why) return fail(`Function ${name.toLowerCase()} is not allowed in read-only mode (${why})`);
    }
    if (engine === "mysql" && isPunct(tok, ":") && isPunct(next, "=") && next!.start === tok.end) {
      return fail("Variable assignment (:=) is not allowed in read-only mode");
    }
  }

  return { ok: true, statement: sql.slice(0, statementEnd), keyword: leading.keyword, isQuery: leading.isQuery };
}

/** The gate the MCP bridge calls before sending SQL to queryReadOnly. Pure; never throws. */
export function checkReadOnlySql(sql: string, engine: ReadOnlyEngine): ReadOnlyCheck {
  const result = analyzeReadOnlySql(sql, engine);
  return result.ok ? { ok: true } : { ok: false, reason: result.reason };
}
