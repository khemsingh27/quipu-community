import { listConnections } from "../../connections/store";
import type { ConnectionProfile } from "../../connections/types";
import { displayConfigPath, loadConfig, type McpConfig } from "./config";
import { NotEnabledError, ToolError } from "./errors";

// THE choke point. Every tool turns the connection name Claude typed into a
// saved connection through resolveEnabledConnection() and nowhere else; the
// runtime only accepts the ResolvedConnection it returns. The allow-list
// (mcp.json) is re-read on every call. A connection that is not listed, does
// not exist, or sits behind a missing/invalid mcp.json all produce the exact
// same NotEnabledError.

declare const resolvedBrand: unique symbol;

export interface ResolvedConnection {
  readonly [resolvedBrand]: true;
  readonly profile: ConnectionProfile;
  /** Database to use (profile's own unless Claude named another). Undefined for SQLite. */
  readonly database: string | undefined;
  /** What to hand the registry as the scope: undefined when it is the profile's own database. */
  readonly scopeDatabase: string | undefined;
  /** The databases mcp.json allows on this connection, or null when it does not restrict them. */
  readonly allowedDatabases: string[] | null;
  readonly maxRows: number;
  readonly timeoutMs: number;
}

export const norm = (s: string): string => s.trim().toLowerCase();

export interface EnabledView {
  /** null when mcp.json is missing/invalid: nothing is enabled. */
  config: McpConfig | null;
  /** Why nothing (or something) is not exposed, for list_connections and the CLI. Never shown on other paths. */
  notes: string[];
  enabled: ConnectionProfile[];
}

/** Works out which saved connections mcp.json enables right now. */
export async function computeEnabled(): Promise<EnabledView> {
  const loaded = loadConfig();
  if (!loaded.ok) return { config: null, notes: [`${displayConfigPath()}: ${loaded.reason}.`], enabled: [] };
  const notes = [...loaded.warnings];
  let saved: ConnectionProfile[];
  try {
    saved = await listConnections();
  } catch {
    return { config: null, notes: ["The saved connections file could not be read."], enabled: [] };
  }
  const enabled: ConnectionProfile[] = [];
  const seen = new Set<string>();
  for (const entry of loaded.config.connections) {
    const token = norm(entry);
    if (seen.has(token)) continue;
    seen.add(token);
    const matches = saved.filter((p) => norm(p.name) === token || norm(p.id) === token);
    if (matches.length === 0) notes.push(`"${entry}" in mcp.json does not match any saved connection.`);
    else if (matches.length > 1) notes.push(`"${entry}" in mcp.json is ambiguous (several saved connections share it). List that connection by its id instead.`);
    else if (!enabled.some((p) => p.id === matches[0].id)) enabled.push(matches[0]);
  }
  return { config: loaded.config, notes, enabled };
}

function allowedDatabasesFor(config: McpConfig, profile: ConnectionProfile): string[] | null {
  let allowed: string[] | null = null;
  for (const entry of config.databases) {
    const key = norm(entry.key);
    if (key !== norm(profile.name) && key !== norm(profile.id)) continue;
    // Several keys for one connection (its name and its id): all must allow.
    allowed = allowed === null ? [...entry.allowed] : allowed.filter((d) => entry.allowed.includes(d));
  }
  return allowed;
}

export interface ResolveOptions {
  /** For listing databases only: when no database is named and the default is not allowed, connect through the first allowed one. */
  fallbackToAllowedDatabase?: boolean;
}

export async function resolveEnabledConnection(
  rawConnection: unknown,
  rawDatabase?: unknown,
  options: ResolveOptions = {},
): Promise<ResolvedConnection> {
  if (typeof rawConnection !== "string" || !rawConnection.trim() || rawConnection.length > 300) throw new NotEnabledError();
  const view = await computeEnabled();
  if (!view.config) throw new NotEnabledError();

  const wanted = norm(rawConnection);
  const matches = view.enabled.filter((p) => norm(p.name) === wanted || norm(p.id) === wanted);
  if (matches.length === 0) throw new NotEnabledError();
  if (matches.length > 1) {
    throw new ToolError("Several enabled connections match that name. Use the id shown by quipu_list_connections.");
  }
  const profile = matches[0];
  const allowed = allowedDatabasesFor(view.config, profile);

  let database: string | undefined;
  let scopeDatabase: string | undefined;
  if (profile.engine === "sqlite") {
    if (rawDatabase !== undefined && rawDatabase !== null && String(rawDatabase).trim() !== "") {
      throw new ToolError("This is a SQLite connection: it has a single database, so leave `database` out.");
    }
  } else {
    let requested: string | undefined;
    if (rawDatabase !== undefined && rawDatabase !== null) {
      if (typeof rawDatabase !== "string" || rawDatabase.length > 128 || /[\u0000-\u001f]/.test(rawDatabase)) {
        throw new ToolError("`database` must be a plain database name.");
      }
      requested = rawDatabase.trim() || undefined;
    }
    const own = profile.direct?.database ?? "";
    database = requested ?? own;
    if (allowed) {
      if (!requested && !allowed.includes(own) && options.fallbackToAllowedDatabase && allowed.length > 0) database = allowed[0];
      if (!allowed.includes(database)) {
        throw new ToolError(
          allowed.length
            ? `The database "${database}" is not enabled for this connection. Enabled databases: ${allowed.join(", ")}. Pass one of them as \`database\`.`
            : "No databases are enabled for this connection in mcp.json.",
        );
      }
    }
    scopeDatabase = database === own ? undefined : database;
  }
  return {
    profile,
    database,
    scopeDatabase,
    allowedDatabases: allowed,
    maxRows: view.config.maxRows,
    timeoutMs: view.config.timeoutMs,
  } as ResolvedConnection;
}
