import { StudioError } from "../core/errors";
import { assertSqlIdentifier } from "../drivers/dialects/shared";
import { dumpDatabase, restoreDatabase, estimateStatementCount } from "../drivers/backup";
import type { BackupEngine } from "../drivers/backup/types";
import { createJob, updateJob, getJob } from "./jobs";
import { attachment, json, parseJsonBody, requireObjectBody, type StudioRequest, type StudioResponse } from "../core/protocol";
import { listConnections, getConnection, createConnection, updateConnection, deleteConnection } from "./store";
import {
  activateConnection,
  holdConnection,
  deactivateConnection,
  deactivateAllForConnection,
  testDraftConnection,
  testSavedConnection,
  isActive,
  hasOpenTab,
  activeScopes,
  getActiveExecutor,
  getResolvedTarget,
} from "./registry";
import type { ConnectionProfile, ConnectionProfileInput } from "./types";
import { lockWhenClosed, requireWrites, setWrites, writeState } from "./write-lock";
import { listDockerSuggestions, getDockerCandidateWithSecret } from "./docker";

// Framework-agnostic HTTP surface for connection management. It uses the
// StudioRequest/StudioResponse shapes from core/protocol.ts and the same
// try/catch → StudioError → JSON pattern as server/handler.ts's
// createStudioHandler, deliberately kept
// as a small separate handler rather than folding into that one (it's typed
// specifically around a single StudioDriver; this manages many).
//
//   GET    /connections                 — list saved connections (no secrets)
//   POST   /connections                 — create
//   PATCH  /connections/:id             — update (omitted secret = unchanged)
//   DELETE /connections/:id             — deactivate (if live) + delete
//   POST   /connections/test-draft      — test unsaved input, secrets included, nothing persisted; ?id= when it edits a saved connection
//   GET    /connections/docker-suggestions      — running Docker db containers not yet saved (no secrets)
//   POST   /connections/docker-suggestions/:containerId — accept one: save it as a connection
//   POST   /connections/:id/test        — test a saved connection using its stored secrets
//   POST   /connections/:id/activate    — mount it (opens tunnel/pool, probes once)
//   POST   /connections/:id/deactivate  — tear it down
//   POST   /connections/:id/writes      — turn writes on or off for an open Production connection { allowed }
//   GET    /connections/:id/databases   — list other databases on the same server (N/A for sqlite)
//   POST   /connections/:id/databases   — create a new database on the same server { name }
//   GET    /connections/:id/backup      — download a database on this connection as a dump file
//   POST   /connections/:id/restore     — restore/import a dump; ?confirmed=true required, see below
//   GET    /connections/:id/restore/:jobId — poll a restore's progress
//
// activate/deactivate/status/backup/restore all take an optional
// `?database=` selecting WHICH database on the connection they act on —
// several can be open at once, each its own pool over one shared SSH tunnel
// (connections/registry.ts). Omitted means the connection profile's own
// database, which is how every one of these behaved before multi-database.
//
// IMPORTANT for anyone wiring audit/logging around this handler: never log
// or audit the raw request body for POST/PATCH /connections — it may
// contain plaintext secrets pre-encryption. Audit the *returned*,
// secret-free ConnectionProfile instead.

// Same check as core/protocol.ts's requireObjectBody (same status, message and
// code); only the type of the returned object differs.
function requireInput(req: StudioRequest): ConnectionProfileInput {
  return requireObjectBody(req) as unknown as ConnectionProfileInput;
}

// ── Database-level operations (create/backup/restore) ──────────────────────
// "List databases" and "create database" both run through the SAME already-
// active pool a connection already has (its executor, one statement) —
// no separate maintenance connection is needed: Postgres allows CREATE
// DATABASE from any *existing* connection (just not from inside the one
// being created, which is moot for a brand-new name), and pg_database is a
// shared, server-wide catalog readable from any database; MySQL's
// CREATE DATABASE/SHOW DATABASES work regardless of which schema a
// connection is "in". Backup/restore, by contrast, shell out to the real
// pg_dump/psql/mysqldump/mysql client tools — see drivers/backup/.

function listDatabasesSql(engine: BackupEngine): string {
  if (engine === "postgres") return "SELECT datname AS name FROM pg_database WHERE datistemplate = false ORDER BY datname";
  if (engine === "mysql") {
    return "SELECT schema_name AS name FROM information_schema.schemata WHERE schema_name NOT IN ('mysql','information_schema','performance_schema','sys') ORDER BY schema_name";
  }
  throw new StudioError(400, "SQLite has no server to list other databases on — each connection is its own file", "UNSUPPORTED_OPERATION");
}

/**
 * Runs `body` against a live pool for this connection, borrowing one that's
 * already open when possible and otherwise opening one JUST for this call
 * and closing it again afterwards.
 *
 * Everything here (listing databases, creating one, backup, restore) is a
 * one-shot server-level operation, not a workspace — without this, merely
 * expanding a connection or downloading a backup would pin a pool and (in
 * ssh mode) hold the shared SSH tunnel open with no tab to ever close it.
 */
async function withLiveConnection<T>(id: string, database: string | undefined, body: (scope: string | undefined) => Promise<T>): Promise<T> {
  // The exact database asked for; else any pool already open on this same
  // server; else a transient one.
  const scope = database ?? activeScopes(id)[0];
  const release = await holdConnection(id, scope);
  try {
    return await body(scope);
  } finally {
    await release().catch(() => {});
  }
}

/** True when an edit changes how the connection is opened. A new name or environment label does not. */
function changesTarget(before: ConnectionProfile | null, after: ConnectionProfile, input: ConnectionProfileInput): boolean {
  const target = (p: ConnectionProfile | null) => JSON.stringify([p?.engine, p?.mode, p?.direct, p?.filePath, p?.ssh]);
  const newSecrets = [input.direct?.password, input.ssh?.privateKey, input.ssh?.passphrase].some((secret) => secret !== undefined);
  return newSecrets || target(before) !== target(after);
}

/** localhost and 127.0.0.1 are the same server. */
function serverKey(engine: string, host: string, port: number): string {
  return `${engine}:${host.toLowerCase() === "localhost" ? "127.0.0.1" : host}:${port}`;
}

function createDatabaseSql(engine: BackupEngine, rawName: string): { sql: string; name: string } {
  const name = assertSqlIdentifier(rawName, "Database name");
  if (engine === "postgres") return { sql: `CREATE DATABASE "${name}"`, name };
  if (engine === "mysql") return { sql: `CREATE DATABASE \`${name}\``, name };
  throw new StudioError(
    400,
    "SQLite databases are files, not server-side entries — create one via “New connection” with a new file path instead",
    "UNSUPPORTED_OPERATION",
  );
}

export function createConnectionsHandler() {
  return async function handle(req: StudioRequest): Promise<StudioResponse> {
    try {
      return await route(req);
    } catch (err) {
      if (err instanceof StudioError) {
        return json({ success: false, message: err.message, code: err.code }, err.status);
      }
      const message = err instanceof Error ? err.message : String(err);
      return json({ success: false, message, code: "INTERNAL_ERROR" }, 500);
    }
  };
}

async function route(req: StudioRequest): Promise<StudioResponse> {
  const seg = req.path.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  const m = req.method.toUpperCase();
  if (seg[0] !== "connections") throw new StudioError(404, `No connections route for ${m} ${req.path}`, "NOT_FOUND");
  // Which database on the connection this request is about — see the route
  // table above. Empty string is treated as absent (the default database).
  const database = req.query.get("database")?.trim() || undefined;

  // GET /connections
  if (m === "GET" && seg.length === 1) {
    return json({ success: true, connections: await listConnections() });
  }

  // POST /connections
  if (m === "POST" && seg.length === 1) {
    const connection = await createConnection(requireInput(req));
    return json({ success: true, connection }, 201);
  }

  // POST /connections/test-draft
  if (m === "POST" && seg.length === 2 && seg[1] === "test-draft") {
    const result = await testDraftConnection(requireInput(req), req.query.get("id") ?? undefined);
    return json({ success: true, result });
  }

  // GET /connections/docker-suggestions — running Postgres/MySQL containers
  // that aren't already a saved connection (matched on engine+host+port, the
  // same server/db a saved profile would open). Never includes a real
  // password — see connections/docker.ts.
  if (m === "GET" && seg.length === 2 && seg[1] === "docker-suggestions") {
    const [existing, candidates] = await Promise.all([listConnections(), listDockerSuggestions()]);
    const known = new Set(
      existing.filter((c) => c.direct).map((c) => serverKey(c.engine, c.direct!.host, c.direct!.port)),
    );
    const suggestions = candidates.filter((c) => !known.has(serverKey(c.engine, c.host, c.port)));
    return json({ success: true, suggestions });
  }

  // POST /connections/docker-suggestions/:containerId — accepts a suggestion:
  // re-inspects that one container (so its password is read fresh,
  // server-side, and never round-trips through the browser) and saves it as
  // an ordinary local direct connection.
  if (m === "POST" && seg.length === 3 && seg[1] === "docker-suggestions") {
    const candidate = await getDockerCandidateWithSecret(seg[2]);
    if (!candidate) {
      throw new StudioError(404, "That Docker container is no longer running, or isn't a recognized database", "DOCKER_CONTAINER_NOT_FOUND");
    }
    const connection = await createConnection({
      name: candidate.containerName,
      engine: candidate.engine,
      mode: "direct",
      environment: "local",
      direct: {
        host: candidate.host,
        port: candidate.port,
        database: candidate.database,
        username: candidate.username,
        password: candidate.password,
      },
    });
    return json({ success: true, connection }, 201);
  }

  const id = seg[1];

  // PATCH /connections/:id — after an edit to the host, port or credentials,
  // everything currently open for this connection was built from the OLD
  // ones, and its SSH tunnel is cached per connection and reused by any
  // database opened later. Tearing it all down here is what makes the edit
  // take effect: without it, a database opened after the edit would silently
  // reuse the tunnel to the previous server. The UI reactivates its tabs on
  // the next request (ui/connections/ConnectionWorkspaces.tsx).
  if (m === "PATCH" && seg.length === 2) {
    const input = requireInput(req);
    const before = await getConnection(id);
    const connection = await updateConnection(id, input);
    if (changesTarget(before, connection, input)) {
      await deactivateAllForConnection(id).catch(() => {});
      setWrites(id, false); // it may be another server now
    }
    return json({ success: true, connection });
  }

  // DELETE /connections/:id — every database open under it goes too, since
  // its pools would otherwise outlive the credentials that opened them.
  if (m === "DELETE" && seg.length === 2) {
    await deactivateAllForConnection(id);
    setWrites(id, false);
    await deleteConnection(id);
    return json({ success: true });
  }

  // POST /connections/:id/test
  if (m === "POST" && seg.length === 3 && seg[2] === "test") {
    if (!(await getConnection(id))) throw new StudioError(404, "Connection not found", "CONNECTION_NOT_FOUND");
    const result = await testSavedConnection(id);
    return json({ success: true, result });
  }

  // POST /connections/:id/activate[?database=]
  if (m === "POST" && seg.length === 3 && seg[2] === "activate") {
    await activateConnection(id, database);
    return json({ success: true, id, database });
  }

  // POST /connections/:id/deactivate[?database=] — closes just that one
  // database's pool; the shared SSH tunnel stays up for whatever else is
  // still open on this connection.
  if (m === "POST" && seg.length === 3 && seg[2] === "deactivate") {
    await deactivateConnection(id, database);
    lockWhenClosed(id);
    return json({ success: true });
  }

  // POST /connections/:id/writes  { allowed }
  if (m === "POST" && seg.length === 3 && seg[2] === "writes") {
    const allowed = requireObjectBody(req).allowed;
    if (typeof allowed !== "boolean") throw new StudioError(422, "allowed must be true or false", "VALIDATION_ERROR");
    if (allowed && !hasOpenTab(id)) throw new StudioError(409, "Open the connection first", "NOT_ACTIVE");
    setWrites(id, allowed);
    return json({ success: true, writes: await writeState(id) });
  }

  // GET /connections/:id/status[?database=]
  if (m === "GET" && seg.length === 3 && seg[2] === "status") {
    return json({ success: true, active: isActive(id, database) });
  }

  // GET /connections/:id/databases — the list behind an expandable
  // connection row in the UI. Any pool on this server can answer it
  // (pg_database / information_schema.schemata are server-wide), so it
  // borrows an open one when there is one.
  if (m === "GET" && seg.length === 3 && seg[2] === "databases") {
    return withLiveConnection(id, undefined, async (scope) => {
      const target = getResolvedTarget(id, scope);
      const rows = await getActiveExecutor(id, scope).query(listDatabasesSql(target.engine as BackupEngine));
      const names = rows.map((r) => String(r.name));
      return json({ success: true, databases: names, current: target.database });
    });
  }

  // POST /connections/:id/databases  { name }
  if (m === "POST" && seg.length === 3 && seg[2] === "databases") {
    const body = parseJsonBody(req) as { name?: unknown } | null;
    const rawName = typeof body?.name === "string" ? body.name : "";
    await requireWrites(id);
    return withLiveConnection(id, undefined, async (scope) => {
      const target = getResolvedTarget(id, scope);
      const { sql, name } = createDatabaseSql(target.engine as BackupEngine, rawName);
      await getActiveExecutor(id, scope).execute(sql);
      return json({ success: true, name }, 201);
    });
  }

  // GET /connections/:id/backup[?database=]
  if (m === "GET" && seg.length === 3 && seg[2] === "backup") {
    return withLiveConnection(id, database, async (scope) => {
      const file = await dumpDatabase(getResolvedTarget(id, scope));
      return {
        kind: "file",
        status: 200,
        body: file.bytes,
        headers: {
          "Content-Type": file.contentType,
          "Content-Disposition": attachment(file.fileName),
          "Cache-Control": "no-store",
        },
      };
    });
  }

  // POST /connections/:id/restore?confirmed=true — body is the raw SQL dump
  // text (postgres/mysql), or base64-encoded database bytes (sqlite — see
  // ui/connections/DatabaseImportDialog.tsx; the wire protocol's bodyText is text-only,
  // so this is how a binary sqlite file rides the same pipe with zero
  // protocol changes). Mirrors /sql's own 409-then-retry confirm pattern,
  // just via a query param since the body is occupied by the file itself.
  if (m === "POST" && seg.length === 3 && seg[2] === "restore") {
    await requireWrites(id);
    if (req.query.get("confirmed") !== "true") {
      return json({ success: false, requiresConfirmation: true }, 409);
    }
    if (!req.bodyText) throw new StudioError(422, "A dump file is required", "VALIDATION_ERROR");

    const profile = await getConnection(id);
    if (profile?.engine === "sqlite") {
      const open = activeScopes(id); // closed for the import: an open handle can block it
      await Promise.all(open.map((scope) => deactivateConnection(id, scope)));
      try {
        await restoreDatabase({ engine: "sqlite", filePath: profile.filePath }, new Uint8Array(Buffer.from(req.bodyText, "base64")));
      } finally {
        // If this fails, the tab reconnects on its next request and shows why.
        await Promise.all(open.map((scope) => activateConnection(id, scope).catch(() => {})));
      }
      return json({ success: true });
    }

    // Unlike the routes above, restore can't hand its scope back when this
    // request returns: the psql/mysql subprocess keeps running afterwards
    // and, over ssh, reaches the server through THIS connection's shared
    // tunnel — releasing the scope early could close that tunnel mid-restore.
    // So the scope is held until the job finishes.
    const release = await holdConnection(id, database);
    const target = getResolvedTarget(id, database);

    const sqlText = req.bodyText;
    const indeterminate = target.engine === "mysql";
    const job = createJob(indeterminate ? 0 : estimateStatementCount(sqlText));
    void restoreDatabase(target, sqlText, (done, total) => updateJob(job.id, { done, total }))
      .then(() => updateJob(job.id, { status: "done", done: job.total || 1, total: job.total || 1 }))
      .catch((err) => updateJob(job.id, { status: "error", message: err instanceof Error ? err.message : String(err) }))
      .finally(() => release().catch(() => {}));
    return json({ success: true, jobId: job.id }, 202);
  }

  // GET /connections/:id/restore/:jobId
  if (m === "GET" && seg.length === 4 && seg[2] === "restore") {
    const job = getJob(seg[3]);
    if (!job) throw new StudioError(404, "Restore job not found", "JOB_NOT_FOUND");
    return json({ success: true, done: job.done, total: job.total, status: job.status, message: job.message });
  }

  throw new StudioError(404, `No connections route for ${m} ${req.path}`, "NOT_FOUND");
}
