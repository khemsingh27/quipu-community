import { activateConnection, deactivateAllForConnection, getActiveDriver, getResolvedTarget } from "../../connections/registry";
import { StudioError } from "../../core/errors";
import { createSqlDriver } from "../../drivers/sql-driver";
import { dialectFor } from "../../drivers/dialects/by-engine";
import { redactSecrets } from "../../drivers/executors/errors";
import type { SqlExecutor, StudioDriver } from "../../drivers/types";
import type { ConnectionProfile } from "../../connections/types";
import type { ResolvedConnection } from "./access";
import { ToolError } from "./errors";

// Connections are opened lazily, on the first tool call that needs them, and
// reused. Everything goes through connections/registry.ts (decryption, SSH
// tunnels, pools). This module only ever receives a ResolvedConnection, which
// only access.ts can produce.

const ACTIVATION_TIMEOUT_MS = Number(process.env.QUIPU_COMMUNITY_MCP_ACTIVATE_TIMEOUT_MS) > 0 ? Number(process.env.QUIPU_COMMUNITY_MCP_ACTIVATE_TIMEOUT_MS) : 20_000;

/** Every connection id we opened a pool for, so shutdown can close them all. */
const touched = new Set<string>();
/** Known secret strings (database passwords) to mask in anything we log. */
const secrets = new Set<string>();

/** Last line of defence for text that goes to stderr: masks known passwords and password=/URL patterns. */
export function redactForLog(message: string): string {
  return redactSecrets(message, [...secrets]);
}

function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  work.catch(() => {}); // if the timeout wins, a late failure must not become an unhandled rejection
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

// Connection-level failures from the registry name the host and port in their
// text. Claude gets a fixed sentence per error code instead.
const ACTIVATION_MESSAGES: Record<string, string> = {
  HOST_UNREACHABLE: "The database server could not be reached (refused, unreachable, or timed out). The user should check that it is running.",
  DB_AUTH_FAILED: "The database rejected the credentials saved for this connection.",
  DB_NOT_FOUND: "That database does not exist on the server (or the SQLite file could not be opened).",
  SSH_AUTH_FAILED: "The SSH tunnel for this connection was refused: SSH authentication failed.",
  SSH_UNREACHABLE: "The SSH tunnel for this connection could not be opened: the SSH host did not answer.",
  SSH_KEY_INVALID: "The SSH key saved for this connection could not be read.",
  SSH_PASSPHRASE_INVALID: "The SSH key passphrase saved for this connection is wrong.",
  SSH_PASSPHRASE_REQUIRED: "The SSH key saved for this connection needs a passphrase.",
  SSH_TUNNEL_FAILED: "The SSH tunnel for this connection could not be opened.",
  LOCAL_PORT_IN_USE: "The local port saved for this connection's SSH tunnel is already in use.",
  SECRET_DECRYPT_FAILED: "A secret saved for this connection could not be decrypted. The user has to re-enter it in Quipu.",
  CONNECTIONS_FILE_CORRUPTED: "The saved connections file could not be read.",
  KEY_CORRUPTED: "The Quipu encryption key file could not be read.",
};

/** Removes anything of the connection that must not reach Claude from an error text. */
export function scrubMessage(message: string, profile?: ConnectionProfile, extraSecrets: string[] = []): string {
  let out = redactSecrets(message, [...secrets, ...extraSecrets]);
  if (profile) {
    const hidden: Array<[string | undefined, string]> = [
      [profile.direct?.host, "[host]"],
      [profile.direct?.username, "[user]"],
      [profile.ssh?.host, "[ssh host]"],
      [profile.ssh?.username, "[ssh user]"],
      [profile.ssh?.remoteHost, "[host]"],
      [profile.filePath, "[sqlite file]"],
    ];
    for (const [value, label] of hidden) {
      if (value && value.length >= 3) out = out.split(value).join(label);
    }
  }
  return out.length > 600 ? out.slice(0, 600) + "..." : out;
}

/** Turns anything thrown while opening a connection into a safe ToolError. */
function activationError(err: unknown, profile: ConnectionProfile): ToolError {
  if (err instanceof ToolError) return err;
  if (err instanceof StudioError) {
    const fixed = ACTIVATION_MESSAGES[err.code];
    if (fixed) return new ToolError(fixed);
    return new ToolError(scrubMessage(err.message, profile));
  }
  return new ToolError("The connection could not be opened.");
}

/** The error text for a failure while running a tool: database error text stays, connection details go. */
export function toolErrorMessage(err: unknown, profile?: ConnectionProfile): string {
  if (err instanceof ToolError) return err.message;
  if (err instanceof StudioError) {
    const fixed = ACTIVATION_MESSAGES[err.code];
    return fixed ?? scrubMessage(err.message, profile);
  }
  return "The request failed unexpectedly. Details are in the server's stderr log.";
}

export interface LiveDriver {
  /** The registry's driver. Only its queryReadOnly may be used by this server. */
  inner: StudioDriver;
  /** A driver whose executor can only run queryReadOnly: used for schema introspection. */
  introspect: StudioDriver;
}

const facades = new Map<string, LiveDriver>();

/**
 * The SQLite dialect introspects with PRAGMA statements, which the read-only gate refuses.
 * The same data is readable through the pragma_*() table functions, which are plain SELECTs.
 * Only these four exact shapes, with one quoted name, are translated.
 */
function sqlitePragmaAsSelect(sql: string): string {
  const m = /^\s*PRAGMA\s+(table_xinfo|foreign_key_list|index_list|index_info)\("((?:[^"]|"")+)"\)\s*$/i.exec(sql);
  return m ? `SELECT * FROM pragma_${m[1].toLowerCase()}('${m[2].replace(/""/g, '"').replace(/'/g, "''")}')` : sql;
}

/** Makes the dialect's own introspection queries run through queryReadOnly (gate + read-only transaction). */
function readOnlyExecutor(inner: StudioDriver, timeoutMs: number, engine: ConnectionProfile["engine"]): SqlExecutor {
  return {
    async query(sql: string) {
      const result = await inner.queryReadOnly(engine === "sqlite" ? sqlitePragmaAsSelect(sql) : sql, { maxRows: 1000, timeoutMs });
      if (result.truncated) throw new ToolError("The schema is too large to read completely (more than 1000 entries in one catalog query).");
      return result.rows;
    },
    async execute() {
      throw new ToolError("This server is read-only.");
    },
  };
}

export async function getLiveDriver(rc: ResolvedConnection): Promise<LiveDriver> {
  const { profile } = rc;
  const key = `${profile.id}::${rc.scopeDatabase ?? ""}`;
  touched.add(profile.id);
  try {
    await withTimeout(
      activateConnection(profile.id, rc.scopeDatabase),
      ACTIVATION_TIMEOUT_MS,
      () => new ToolError(`Connecting took longer than ${Math.round(ACTIVATION_TIMEOUT_MS / 1000)} seconds and was abandoned (a dead SSH tunnel or an unreachable server). Try again later.`),
    );
  } catch (err) {
    throw activationError(err, profile);
  }
  const inner = getActiveDriver(profile.id, rc.scopeDatabase);
  const password = getResolvedTarget(profile.id, rc.scopeDatabase).password;
  if (password && password.length >= 3) secrets.add(password);

  let live = facades.get(key);
  if (!live || live.inner !== inner) {
    const introspect = createSqlDriver({ executor: readOnlyExecutor(inner, rc.timeoutMs, profile.engine), dialect: dialectFor(profile.engine) });
    live = { inner, introspect };
    facades.set(key, live);
  }
  return live;
}

/** Closes every pool and SSH tunnel this process opened. Bounded: never waits longer than `maxMs`. */
export async function closeEverything(maxMs = 5000): Promise<void> {
  const ids = [...touched];
  touched.clear();
  facades.clear();
  const closing = Promise.all(ids.map((id) => deactivateAllForConnection(id).catch(() => {})));
  await Promise.race([closing, new Promise<void>((resolve) => setTimeout(resolve, maxMs))]);
}

/** The real table names of a connection's database, read through queryReadOnly. */
export async function listTableNames(live: LiveDriver, rc: ResolvedConnection): Promise<string[]> {
  return dialectFor(rc.profile.engine).listTables(readOnlyExecutor(live.inner, rc.timeoutMs, rc.profile.engine));
}
