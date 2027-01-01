import { StudioError } from "../../core/errors";

// Turns raw driver/network exceptions (pg, mysql2, better-sqlite3, ssh2, Node's
// net/dns) into short, specific, user-facing StudioErrors.
//
// Two genuinely different kinds of error pass through here, and they need
// opposite treatment:
//   - CONNECTION-level failures (auth rejected, host unreachable, DNS
//     failure, DB doesn't exist) — these can echo connection strings,
//     hostnames or even credentials into their own error text in some
//     drivers, so `err.message` is never interpolated verbatim for these;
//     each gets its own short, specific, sanitized message below.
//   - QUERY-level failures (syntax error, missing table/column, constraint
//     violation) — these happen on an ALREADY-connected session, so the
//     server's own error text is pure SQL diagnostic detail with no secrets
//     in it, and per server/handler.ts's own stated design ("Studio hosts
//     are developer-gated by design, so real driver errors ... are
//     surfaced, not masked") it's exactly what the user needs to fix their
//     query. The most common ones get an explicit, friendlier StudioError
//     below; anything else falls through to the final catch-all, which
//     surfaces the driver's own message rather than a generic one that
//     reads like the connection itself failed (see QUIPU-SQL-ERR-MSG).
export type ConnectionEngine = "postgres" | "mysql" | "sqlite";

interface ErrnoLike {
  code?: string;
  errno?: number;
  message?: string;
  /** pg only — extra structured detail on constraint-violation errors. */
  detail?: string;
  table?: string;
  column?: string;
  constraint?: string;
}

/** Network-level failures shared by every TCP-based connection (DB or SSH). */
function mapNetworkError(err: ErrnoLike, target: string): StudioError | null {
  switch (err.code) {
    case "ECONNREFUSED":
      return new StudioError(503, `Connection refused by ${target} — is it running and reachable on that port?`, "HOST_UNREACHABLE");
    case "ENOTFOUND":
      return new StudioError(503, `Could not resolve host for ${target} — check the hostname`, "HOST_UNREACHABLE");
    case "ETIMEDOUT":
    case "ECONNRESET":
      return new StudioError(503, `Connection to ${target} timed out — check the host, port, and network path`, "HOST_UNREACHABLE");
    case "EHOSTUNREACH":
    case "ENETUNREACH":
      return new StudioError(503, `${target} is unreachable from this network`, "HOST_UNREACHABLE");
    default:
      return null;
  }
}

const TLS_CODES = /^(HANDSHAKE_(NO_)?SSL|ERR_TLS|ERR_SSL|ERR_OSSL|EPROTO$|CERT_|SELF_SIGNED|DEPTH_ZERO|UNABLE_TO_)/;
const NO_TLS_AT_SERVER = /server does not support (SSL|secure) connection/i;
const TLS_REQUIRED = /no encryption|SSL off|sslmode=require|connection is insecure|SSL connection is required/i;

/**
 * TLS failures while connecting. mysql2 puts one code of its own on all of
 * them, so they are told apart by Node's message. No host is named here: the
 * read-only path hands these to an AI client.
 */
function mapTlsError(engine: ConnectionEngine, e: ErrnoLike): StudioError | null {
  const code = typeof e.code === "string" ? e.code : "";
  const message = typeof e.message === "string" ? e.message : "";
  // Without a code, or with these, Postgres (or a proxy in front of it) refused the login itself.
  const refused = engine === "postgres" && ["", "28000", "08P01", "XX000"].includes(code) && TLS_REQUIRED.test(message);
  if (refused || code === "ER_SECURE_TRANSPORT_REQUIRED") {
    return new StudioError(503, "This database only accepts encrypted connections. Turn on TLS in the connection's settings.", "TLS_REQUIRED");
  }
  if (code === "HANDSHAKE_NO_SSL_SUPPORT" || (code === "" && NO_TLS_AT_SERVER.test(message))) {
    return new StudioError(503, "This database server has TLS turned off. Turn it on there, or set TLS to Off in the connection's settings.", "TLS_UNSUPPORTED");
  }
  if (!TLS_CODES.test(code)) return null;
  if (/altnames|does not match certificate/i.test(message)) {
    return new StudioError(503, "The server's certificate was made for another host name than the one in this connection. Use the name it was made for.", "TLS_CERT_INVALID");
  }
  if (/expired|not yet valid/i.test(message)) {
    return new StudioError(503, "The server's certificate has expired or is not valid yet.", "TLS_CERT_INVALID");
  }
  if (/self.signed|unable to (get|verify)|issuer|untrusted/i.test(message)) {
    return new StudioError(503, "The server's certificate is not trusted. Add your provider's CA certificate to the connection.", "TLS_CERT_INVALID");
  }
  return new StudioError(503, "The encrypted (TLS) connection could not be set up.", "TLS_FAILED");
}

export function mapDriverError(engine: ConnectionEngine, err: unknown, target: string): StudioError {
  if (err instanceof StudioError) return err;
  const e = (err ?? {}) as ErrnoLike;
  const network = mapNetworkError(e, target) ?? (engine === "sqlite" ? null : mapTlsError(engine, e));
  if (network) return network;

  if (engine === "postgres") {
    switch (e.code) {
      case "28P01":
      case "28000":
        return new StudioError(401, `Database rejected the username/password for ${target}`, "DB_AUTH_FAILED");
      case "3D000":
        return new StudioError(404, `Database does not exist on ${target}`, "DB_NOT_FOUND");
      case "ENOENT":
        return new StudioError(503, `Could not reach ${target} (socket/path not found)`, "HOST_UNREACHABLE");
      // — query-level, from here down: the connection is fine, the SQL isn't.
      case "42601":
        return new StudioError(422, e.message ?? "Syntax error in the SQL statement", "SQL_SYNTAX_ERROR");
      case "42P01":
      case "42P07":
      case "42703":
      case "42883":
        return new StudioError(422, e.message ?? "That table, column, or function doesn't exist", "SQL_UNDEFINED_OBJECT");
      case "23505":
        return new StudioError(409, e.detail ?? e.message ?? `Duplicate value violates a unique constraint${e.constraint ? ` (${e.constraint})` : ""}`, "SQL_UNIQUE_VIOLATION");
      case "23503":
        return new StudioError(409, e.detail ?? e.message ?? `Foreign key constraint violated${e.constraint ? ` (${e.constraint})` : ""}`, "SQL_FOREIGN_KEY_VIOLATION");
      case "23502":
        return new StudioError(409, e.message ?? `Column${e.column ? ` "${e.column}"` : ""} cannot be null`, "SQL_NOT_NULL_VIOLATION");
      case "23514":
        return new StudioError(409, e.message ?? `Check constraint violated${e.constraint ? ` (${e.constraint})` : ""}`, "SQL_CHECK_VIOLATION");
      case "42501":
        return new StudioError(403, e.message ?? `Permission denied${e.table ? ` for table "${e.table}"` : ""}`, "SQL_PERMISSION_DENIED");
      case "22P02":
        return new StudioError(422, e.message ?? "Invalid value for the column's data type", "SQL_INVALID_INPUT");
      case "40P01":
        return new StudioError(503, "Deadlock detected — another query was running against the same rows. Try again.", "SQL_DEADLOCK");
      case "57014":
        return new StudioError(503, "The query was cancelled or timed out", "SQL_CANCELED");
    }
  }

  if (engine === "mysql") {
    switch (e.code) {
      case "ER_ACCESS_DENIED_ERROR":
        return new StudioError(401, `Database rejected the username/password for ${target}`, "DB_AUTH_FAILED");
      case "ER_BAD_DB_ERROR":
        return new StudioError(404, `Database does not exist on ${target}`, "DB_NOT_FOUND");
      case "PROTOCOL_CONNECTION_LOST":
        return new StudioError(503, `Lost connection to ${target}`, "HOST_UNREACHABLE");
      // — query-level, from here down: the connection is fine, the SQL isn't.
      case "ER_PARSE_ERROR":
        return new StudioError(422, e.message ?? "Syntax error in the SQL statement", "SQL_SYNTAX_ERROR");
      case "ER_NO_SUCH_TABLE":
      case "ER_BAD_FIELD_ERROR":
      case "ER_NO_SUCH_DB":
        return new StudioError(422, e.message ?? "That table, column, or database doesn't exist", "SQL_UNDEFINED_OBJECT");
      case "ER_DUP_ENTRY":
        return new StudioError(409, e.message ?? "Duplicate value violates a unique constraint", "SQL_UNIQUE_VIOLATION");
      case "ER_NO_REFERENCED_ROW":
      case "ER_NO_REFERENCED_ROW_2":
      case "ER_ROW_IS_REFERENCED":
      case "ER_ROW_IS_REFERENCED_2":
        return new StudioError(409, e.message ?? "Foreign key constraint violated", "SQL_FOREIGN_KEY_VIOLATION");
      case "ER_BAD_NULL_ERROR":
        return new StudioError(409, e.message ?? "A required (non-null) column was left empty", "SQL_NOT_NULL_VIOLATION");
      case "ER_TABLEACCESS_DENIED_ERROR":
      case "ER_COLUMNACCESS_DENIED_ERROR":
      case "ER_DBACCESS_DENIED_ERROR":
        return new StudioError(403, e.message ?? "Permission denied for that table or column", "SQL_PERMISSION_DENIED");
      case "ER_LOCK_DEADLOCK":
        return new StudioError(503, "Deadlock detected — another query was running against the same rows. Try again.", "SQL_DEADLOCK");
      case "ER_LOCK_WAIT_TIMEOUT":
      case "ER_QUERY_TIMEOUT":
      case "ER_QUERY_INTERRUPTED":
        return new StudioError(503, "The query was cancelled or timed out", "SQL_CANCELED");
    }
  }

  if (engine === "sqlite") {
    switch (e.code) {
      case "SQLITE_CANTOPEN":
        return new StudioError(404, `Could not open the SQLite file at ${target} — check the path`, "DB_NOT_FOUND");
      case "SQLITE_BUSY":
        return new StudioError(503, `The SQLite file at ${target} is locked by another process`, "HOST_UNREACHABLE");
      case "SQLITE_NOTADB":
        return new StudioError(422, `${target} is not a valid SQLite database file`, "VALIDATION_ERROR");
      // — query-level: better-sqlite3's own messages are already specific
      // ("no such table: x", "syntax error near ...") — just relabel the
      // generic constraint codes, and let the final fallback below pass the
      // rest straight through.
      case "SQLITE_CONSTRAINT_UNIQUE":
      case "SQLITE_CONSTRAINT_PRIMARYKEY":
        return new StudioError(409, e.message ?? "Duplicate value violates a unique constraint", "SQL_UNIQUE_VIOLATION");
      case "SQLITE_CONSTRAINT_FOREIGNKEY":
        return new StudioError(409, e.message ?? "Foreign key constraint violated", "SQL_FOREIGN_KEY_VIOLATION");
      case "SQLITE_CONSTRAINT_NOTNULL":
        return new StudioError(409, e.message ?? "A required (non-null) column was left empty", "SQL_NOT_NULL_VIOLATION");
      case "SQLITE_CONSTRAINT_CHECK":
        return new StudioError(409, e.message ?? "Check constraint violated", "SQL_CHECK_VIOLATION");
    }
  }

  // Nothing above recognized it. This is deliberately NOT a generic
  // "could not complete the request against <target>" message — that reads
  // exactly like a connectivity failure, which is misleading for the common
  // case reaching this line: a real, already-connected query error (a typo,
  // an unrecognized function, an engine-specific error code not enumerated
  // above) whose own message is safe SQL diagnostic text, not connection
  // details — see this file's header comment for why that's true here.
  const detail = typeof e.message === "string" && e.message.trim() ? e.message.trim() : `Unrecognized error from ${target}`;
  return new StudioError(500, detail, "QUERY_ERROR");
}

/** SSH-specific failures — shares the same network-error table above for the TCP leg. */
export function mapSshError(err: unknown, target: string): StudioError {
  if (err instanceof StudioError) return err;
  const e = (err ?? {}) as ErrnoLike;
  const network = mapNetworkError(e, target);
  if (network) return network;

  const message = typeof e.message === "string" ? e.message.toLowerCase() : "";
  if (message.includes("authentication") || message.includes("all configured authentication methods failed")) {
    return new StudioError(401, `SSH authentication was rejected by ${target} — check the username and private key`, "SSH_AUTH_FAILED");
  }
  if (message.includes("passphrase") && message.includes("bad")) {
    return new StudioError(422, "The SSH private key passphrase is incorrect", "SSH_PASSPHRASE_INVALID");
  }
  if (message.includes("encrypted") || message.includes("passphrase")) {
    return new StudioError(422, "This SSH private key is encrypted — a passphrase is required", "SSH_PASSPHRASE_REQUIRED");
  }
  if (message.includes("asn1") || message.includes("parse privatekey") || message.includes("private key") || message.includes("malformed")) {
    return new StudioError(422, "The SSH private key could not be read — use the whole private key in OpenSSH or PEM format, not the .pub file", "SSH_KEY_INVALID");
  }
  if (message.includes("handshake") || message.includes("timed out")) {
    return new StudioError(503, `SSH handshake with ${target} failed or timed out`, "SSH_UNREACHABLE");
  }
  if (e.code === "EADDRINUSE") {
    return new StudioError(500, "The local forwarding port is already in use — try a different port or leave it on auto", "LOCAL_PORT_IN_USE");
  }
  return new StudioError(502, `Could not establish the SSH tunnel to ${target}`, "SSH_TUNNEL_FAILED");
}

// ── read-only query errors (SqlExecutor.readOnlyQuery) ───────────────────────
// That path serves an external AI client, so its errors never name the
// host/port/file (the target is a generic phrase) and any secret the
// executor knows about (the password) is masked if a server message echoes it.

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(password|passwd|pwd)\s*=\s*('[^']*'|"[^"]*"|\S+)/gi, "$1=***"],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi, "$1***@"],
];

export function redactSecrets(message: string, secrets: (string | undefined | null)[]): string {
  let out = message;
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 3) out = out.split(secret).join("***");
  }
  for (const [re, replacement] of SECRET_PATTERNS) out = out.replace(re, replacement);
  return out;
}

export function readOnlyTimeoutError(timeoutMs: number): StudioError {
  return new StudioError(503, `The query ran longer than ${timeoutMs} ms and was cancelled`, "SQL_TIMEOUT");
}

/** mapDriverError for the read-only path: no target details, secrets masked, statement timeouts named as such. */
export function mapReadOnlyError(
  engine: ConnectionEngine,
  err: unknown,
  secrets: (string | undefined | null)[],
  timeoutMs: number,
): StudioError {
  const code = (err as { code?: string } | null)?.code;
  if (code === "57014" || code === "ER_QUERY_TIMEOUT") {
    const message = String((err as { message?: string }).message ?? "");
    if (code === "ER_QUERY_TIMEOUT" || /statement timeout/i.test(message)) return readOnlyTimeoutError(timeoutMs);
  }
  const mapped = mapDriverError(engine, err, engine === "sqlite" ? "the database file" : "the database server");
  return new StudioError(mapped.status, redactSecrets(mapped.message, secrets), mapped.code);
}
