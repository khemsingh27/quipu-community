import { createSqlDriver } from "../drivers/sql-driver";
import { dialectFor } from "../drivers/dialects/by-engine";
import { createSqliteExecutor } from "../drivers/executors/sqlite";
import { getConnectionWithSecrets, markFileKnown } from "./store";
import { StudioError } from "../core/errors";
import type { SqlExecutor, StudioDriver } from "../drivers/types";
import type { ConnectionEngine } from "./types";
import { connectExecutorAt, orMissingDependency } from "./executors";
import { resolveTls, type ResolvedTls } from "./tls";
import { acquireTunnel, releaseTunnel, takeAllTunnels, takeTunnel } from "./tunnels";

/**
 * Everything a caller outside this module needs to reach the database
 * directly — used by drivers/backup/* to spawn pg_dump/mysqldump/psql/mysql
 * against the SAME already-tunneled host/port the pool itself uses, so
 * native-tool backup/restore transparently works over SSH with zero
 * SSH-specific code of its own (see openSshTunnel's own doc comment).
 * host/port are absent for sqlite (filePath is the only address it has).
 */
export interface ResolvedTarget {
  engine: ConnectionEngine;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  tls?: ResolvedTls;
  filePath?: string;
}

interface LiveConnection {
  driver: StudioDriver;
  executor: SqlExecutor;
  closeExecutor: () => Promise<void>;
  /** The connection profile this workspace belongs to — its tunnel is shared with the profile's other open databases. */
  profileId: string;
  target: ResolvedTarget;
}

// ── one live entry per (connection, database) ────────────────────────────
// A connection profile names ONE database, but a server hosts many, and the
// UI can open several of them at once as separate workspace tabs
// (ui/connections/connectionWorkspaceStore.ts) — so `live` is keyed by a
// connection+database SCOPE, not by connection id alone. Each scope gets
// its own pool/driver/handler (a pool is bound to one database for its
// lifetime, in both pg and mysql2, so this is not optional).
//
// The SSH tunnel, by contrast, is per CONNECTION and shared by every
// database open under it (see `tunnels` below) — opening five databases on
// one tunneled server opens one tunnel, not five.
//
// Scope keys are LEXICAL: whatever database string the caller passes is
// what it must pass again to reach that same entry. The wire protocol
// carries it in the path (`/<connectionId>/db/<database>/…`, see
// dev/app/api/studio/[[...path]]/route.ts), and the UI always sends the
// same concrete string it activated with, so this stays consistent. A
// missing database means "this profile's own database" and keys on the
// bare connection id — the shape every caller used before multi-database
// existed, so nothing that predates it had to change.
// Trimmed so the key can't drift from the database the pool actually
// opened (doActivate trims too) — otherwise " mtd " and "mtd" would be two
// scopes onto one database, and the second would never find the first.
function scopeKey(profileId: string, database?: string): string {
  const name = database?.trim();
  return name ? `${profileId}::${name}` : profileId;
}

const live = new Map<string, LiveConnection>();
// In-flight dedup: reactivating the same scope twice at once (several
// restored tabs on page load) would otherwise build two pools and leak the
// first. The tunnel side of the same race is handled in tunnels.ts.
const activating = new Map<string, Promise<void>>();
// Who is using each scope: an open tab, and how many backups, imports or
// listings. A tab and a job can share one, so a scope closes only when neither
// is left.
const openTabs = new Set<string>();
const jobs = new Map<string, number>();

/**
 * Mounts one (connection, database) workspace's driver+handler for an open
 * tab and caches it. No-op if that exact scope is already active. `database`
 * overrides the profile's own database — omit it for the profile's default.
 * Ignored for sqlite, where the file itself is the only database there is.
 */
export async function activateConnection(profileId: string, database?: string): Promise<void> {
  const key = scopeKey(profileId, database);
  openTabs.add(key);
  try {
    await ensureLive(profileId, database, key);
  } catch (err) {
    openTabs.delete(key);
    throw err;
  }
}

/**
 * Keeps a scope open for one backup, import or listing, opening it first if
 * needed. Call the returned function when the job is done.
 */
export async function holdConnection(profileId: string, database?: string): Promise<() => Promise<void>> {
  const key = scopeKey(profileId, database);
  jobs.set(key, (jobs.get(key) ?? 0) + 1);
  const release = async () => {
    const left = (jobs.get(key) ?? 1) - 1;
    if (left > 0) jobs.set(key, left);
    else jobs.delete(key);
    await closeIfUnused(profileId, key);
  };
  try {
    await ensureLive(profileId, database, key);
  } catch (err) {
    await release();
    throw err;
  }
  return release;
}

async function ensureLive(profileId: string, database: string | undefined, key: string): Promise<void> {
  if (live.has(key)) return;
  const inflight = activating.get(key);
  if (inflight) return inflight;
  const started = doActivate(profileId, database, key);
  activating.set(key, started);
  try {
    await started;
  } finally {
    activating.delete(key);
  }
}

async function doActivate(profileId: string, database: string | undefined, key: string): Promise<void> {
  const profile = await getConnectionWithSecrets(profileId);
  if (!profile) throw new StudioError(404, "Connection not found", "CONNECTION_NOT_FOUND");

  let executor: SqlExecutor;
  let closeExecutor: () => Promise<void>;
  let resolvedHost: string | undefined;
  let resolvedPort: number | undefined;
  let resolvedDatabase: string | undefined;
  let tunnelAcquired = false;

  if (profile.engine === "sqlite") {
    if (!profile.filePath?.trim()) throw new StudioError(422, "A SQLite file path is required", "VALIDATION_ERROR");
    try {
      // SQLite creates a missing file. That is right for a new path, but a file
      // that was there before has been moved or deleted, so say so instead.
      ({ executor, close: closeExecutor } = await createSqliteExecutor({
        filePath: profile.filePath,
        sqliteOptions: { fileMustExist: profile.fileKnown === true },
      }));
    } catch (err) {
      throw orMissingDependency(err, "better-sqlite3");
    }
  } else {
    if (!profile.direct) throw new StudioError(422, "Database host/port/database/username are required", "VALIDATION_ERROR");
    resolvedDatabase = database?.trim() || profile.direct.database;
    const tunnel = await acquireTunnel(profileId, profile, key, dropScopes);
    tunnelAcquired = true;
    resolvedHost = tunnel.host;
    resolvedPort = tunnel.port;
    try {
      ({ executor, close: closeExecutor } = await connectExecutorAt(profile, tunnel.host, tunnel.port, resolvedDatabase));
    } catch (err) {
      await releaseTunnel(profileId, key);
      throw err;
    }
  }

  try {
    const dialect = dialectFor(profile.engine);
    // Probe once up front so auth/connectivity failures surface immediately
    // on "activate" rather than on the first table the user happens to open.
    // Deliberately NOT dialect.serverVersion() — every dialect's
    // implementation swallows its own errors and returns null (it's meant
    // as a best-effort display string for the top bar, not a health check),
    // so it would silently "succeed" against a dead connection. listTables()
    // runs a real query with no such catch-all, so it actually throws.
    await dialect.listTables(executor);
    const driver = createSqlDriver({ executor, dialect });
    const target: ResolvedTarget = {
      engine: profile.engine,
      host: resolvedHost,
      port: resolvedPort,
      database: resolvedDatabase,
      username: profile.direct?.username,
      password: profile.password,
      tls: resolveTls(profile),
      filePath: profile.filePath,
    };
    if (profile.engine === "sqlite" && !profile.fileKnown) await markFileKnown(profileId, profile.filePath!).catch(() => {});
    live.set(key, { driver, executor, closeExecutor, profileId, target });
  } catch (err) {
    await closeExecutor().catch(() => {});
    if (tunnelAcquired) await releaseTunnel(profileId, key);
    throw err;
  }
}

/** The SSH link under these scopes is gone, so nothing opened over it works. Dropped, they answer NOT_ACTIVE and the UI reconnects. */
function dropScopes(keys: string[]): void {
  for (const key of keys) {
    const entry = live.get(key);
    live.delete(key);
    void entry?.closeExecutor().catch(() => {});
  }
}

/**
 * Closes ONE (connection, database) workspace's tab: its pool, then its
 * connection's SSH tunnel if no other open database still needs it. A backup
 * or import still using the scope keeps it open until it finishes. Safe to
 * call when not active.
 */
export async function deactivateConnection(profileId: string, database?: string): Promise<void> {
  const key = scopeKey(profileId, database);
  openTabs.delete(key);
  await closeIfUnused(profileId, key);
}

async function closeIfUnused(profileId: string, key: string): Promise<void> {
  // Let any activation still in flight for this scope finish first —
  // otherwise closing a tab while it's still connecting finds nothing in
  // `live`, does nothing, and the pool+tunnel ref that lands a moment later
  // is never released by anyone.
  await activating.get(key)?.catch(() => {});
  if (openTabs.has(key) || jobs.has(key)) return;
  const entry = live.get(key);
  if (!entry) return;
  live.delete(key);
  await entry.closeExecutor().catch(() => {});
  // Closing a pool is a real round trip, and this key is absent from `live`
  // for its whole duration — so the SAME scope can be reopened inside that
  // window (close a tab, immediately reopen it). Its acquireTunnel call
  // re-adds a ref that was never removed, i.e. does nothing, so releasing
  // here would drop the ref the NEW pool is relying on and close the tunnel
  // under it. If the scope is live (or activating) again, that instance now
  // owns the ref and its own deactivate will release it; if its activation
  // fails instead, doActivate's own catch releases. Either way, nothing leaks.
  if (live.has(key) || activating.has(key)) return;
  await releaseTunnel(profileId, key);
}

function ownsScope(profileId: string, key: string): boolean {
  return key === profileId || key.startsWith(`${profileId}::`);
}

/** Every scope key currently open for one connection profile — its default database and any others opened alongside it. */
function scopeKeysFor(profileId: string): string[] {
  return [...live.keys()].filter((key) => ownsScope(profileId, key));
}

/**
 * Tears down EVERY database open under one connection (and therefore its
 * tunnel) — for deleting a connection profile, where leaving any of its
 * pools alive would outlive the credentials that opened them.
 */
export async function deactivateAllForConnection(profileId: string): Promise<void> {
  // Same in-flight concern as deactivateConnection, for every scope of this
  // connection — including ones only just starting to open.
  for (;;) {
    const opening = [...activating.entries()].filter(([key]) => ownsScope(profileId, key)).map(([, p]) => p.catch(() => {}));
    if (opening.length === 0) break;
    await Promise.all(opening);
  }
  // Everything leaves the maps in one step, before the slow closes below, so a
  // scope reopened meanwhile gets a new pool and a new tunnel.
  const entries: LiveConnection[] = [];
  for (const key of scopeKeysFor(profileId)) {
    entries.push(live.get(key)!);
    live.delete(key);
    openTabs.delete(key);
  }
  const tunnel = takeTunnel(profileId);
  await Promise.all(entries.map((entry) => entry.closeExecutor().catch(() => {})));
  await tunnel?.close().catch(() => {});
}

/** True while a tab has one of this connection's databases open. */
export function hasOpenTab(profileId: string): boolean {
  return [...openTabs].some((key) => ownsScope(profileId, key));
}

export function isActive(profileId: string, database?: string): boolean {
  return live.has(scopeKey(profileId, database));
}

/**
 * The database argument for each workspace currently open under one
 * connection — pass one straight back to getActiveDriver/getActiveHandle.
 * `undefined` means the scope opened without naming a database (the
 * profile's own). Lets callers that just need *a* live pool on this server
 * (listing databases, say) reuse one instead of opening another.
 */
export function activeScopes(profileId: string): Array<string | undefined> {
  return scopeKeysFor(profileId).map((key) => (key === profileId ? undefined : key.slice(profileId.length + 2)));
}

function requireLive(profileId: string, database?: string): LiveConnection {
  const entry = live.get(scopeKey(profileId, database));
  if (!entry) throw new StudioError(409, "This connection is not active — activate it first", "NOT_ACTIVE");
  return entry;
}


/** The raw StudioDriver behind an active connection — for callers that need schema/introspection access without going through the wire protocol. */
export function getActiveDriver(profileId: string, database?: string): StudioDriver {
  return requireLive(profileId, database).driver;
}

/** The executor behind an active connection, for server-wide statements that must run exactly as written. The driver's executeSql rewrites names to match this database's own tables and columns. */
export function getActiveExecutor(profileId: string, database?: string): SqlExecutor {
  return requireLive(profileId, database).executor;
}

/** The already-tunnel-resolved connection target — for callers (drivers/backup/*) that need to talk to the database directly, outside the SqlExecutor/dialect abstraction. */
export function getResolvedTarget(profileId: string, database?: string): ResolvedTarget {
  return requireLive(profileId, database).target;
}

// Best-effort cleanup on process exit — closes every live pool + tunnel.
// Iterates entries rather than keys because a key is a (connection,
// database) scope, not a connection id.
function shutdown() {
  const entries = [...live.entries()];
  live.clear();
  const openTunnels = takeAllTunnels();
  void Promise.all([
    ...entries.map(([, entry]) => entry.closeExecutor().catch(() => {})),
    ...openTunnels.map((tunnel) => tunnel.close().catch(() => {})),
  ]);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
