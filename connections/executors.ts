import { createPostgresExecutor } from "../drivers/executors/postgres";
import { createMysqlExecutor } from "../drivers/executors/mysql";
import { createSqliteExecutor } from "../drivers/executors/sqlite";
import { pastedOrFile } from "./pasted-or-file";
import { openSshTunnel } from "./ssh-tunnel";
import { mysqlTls, postgresTls, resolveTls } from "./tls";
import { StudioError } from "../core/errors";
import type { SqlExecutor } from "../drivers/types";
import type { ConnectionEngine, ConnectionMode, ConnectionProfileInput, ConnectionTls } from "./types";

// Builds native executors (and SSH tunnels) for a resolved connection source.
//
// pg/mysql2/better-sqlite3/ssh2 are OPTIONAL peerDependencies (package.json)
// — a host that only ever connects to Postgres shouldn't need mysql2 or
// better-sqlite3 installed. Each of these imports resolves fine even when
// its package is missing: createPostgresExecutor/createMysqlExecutor/
// createSqliteExecutor/openSshTunnel only load `pg`/`mysql2/promise`/
// `better-sqlite3`/`ssh2` lazily, inside their own function bodies (see
// ../core/optional-import.ts) — so a missing/broken package only fails the
// one connect attempt that needed it, not this whole module.

/** Only optionalImport's own ERR_MODULE_NOT_FOUND becomes this; any other failure (bad host, bad password) passes through untouched. */
export function orMissingDependency(err: unknown, pkg: string): unknown {
  const code = (err as { code?: string } | null)?.code;
  if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") {
    return new StudioError(
      500,
      `This connection type needs the "${pkg}" package, which isn't installed for this host. Install it (npm install ${pkg}) and try again.`,
      "OPTIONAL_DEPENDENCY_MISSING",
    );
  }
  return err;
}

/** The minimal shape buildExecutor() needs — satisfied by both a decrypted saved profile and a raw test-draft input. */
export interface ResolvedConnectionSource {
  engine: ConnectionEngine;
  mode: ConnectionMode;
  filePath?: string;
  direct?: { host: string; port: number; database: string; username: string; tls?: ConnectionTls; tlsCa?: string };
  password?: string;
  ssh?: { host: string; port: number; username: string; localPort?: number; remoteHost: string; remotePort: number };
  sshPrivateKey?: string;
  sshPassphrase?: string;
}

function resolvePrivateKey(value: string): string {
  return pastedOrFile(value, (file) => new StudioError(422, `Could not read the private key file at "${file}"`, "SSH_KEY_INVALID"));
}

export interface BuiltExecutor {
  executor: SqlExecutor;
  close: () => Promise<void>;
  closeTunnel?: () => Promise<void>;
  /** Resolved (post-SSH-tunnel, if any) host/port — absent for sqlite. */
  resolvedHost?: string;
  resolvedPort?: number;
}

/** Opens this source's SSH tunnel, or resolves to the direct host/port when it doesn't use one. `onLost` runs if the tunnel's link drops later. */
export async function openTunnelFor(
  source: ResolvedConnectionSource,
  onLost?: () => void,
): Promise<{ host: string; port: number; close?: () => Promise<void> }> {
  if (!source.direct) throw new StudioError(422, "Database host/port/database/username are required", "VALIDATION_ERROR");
  if (source.mode !== "ssh") return { host: source.direct.host, port: source.direct.port };
  if (!source.ssh) throw new StudioError(422, "SSH host/port/username/remote database host/port are required", "VALIDATION_ERROR");
  if (!source.sshPrivateKey) throw new StudioError(422, "An SSH private key is required", "VALIDATION_ERROR");
  try {
    const tunnel = await openSshTunnel({
      sshHost: source.ssh.host,
      sshPort: source.ssh.port,
      sshUsername: source.ssh.username,
      privateKey: resolvePrivateKey(source.sshPrivateKey),
      passphrase: source.sshPassphrase,
      remoteHost: source.ssh.remoteHost,
      remotePort: source.ssh.remotePort,
      localPort: source.ssh.localPort,
      onLost,
    });
    return { host: "127.0.0.1", port: tunnel.localPort, close: tunnel.close };
  } catch (err) {
    throw orMissingDependency(err, "ssh2");
  }
}

/**
 * Connects a pool at an ALREADY-RESOLVED host/port (post-tunnel), against
 * `database` — which overrides the profile's own database, so several
 * databases on one server can be open at once over a single shared tunnel
 * (see acquireTunnel below). Never opens or closes a tunnel itself.
 */
export async function connectExecutorAt(
  source: ResolvedConnectionSource,
  host: string,
  port: number,
  database: string,
): Promise<{ executor: SqlExecutor; close: () => Promise<void> }> {
  const options = { host, port, database, user: source.direct!.username, password: source.password };
  const tls = resolveTls(source);
  try {
    if (source.engine === "postgres") return await createPostgresExecutor({ ...options, ssl: tls && postgresTls(tls) });
    // MySQL 8 logins without TLS need the server's public key, and mysql2 3.26+ only asks for it when told to.
    return await createMysqlExecutor({ ...options, ...(tls && mysqlTls(tls, { host, port })), allowPublicKeyRetrieval: true });
  } catch (err) {
    throw orMissingDependency(err, source.engine === "postgres" ? "pg" : "mysql2");
  }
}

/** Self-contained connect + private tunnel — for probe() only, which always tears everything down again. */
export async function buildExecutor(source: ResolvedConnectionSource): Promise<BuiltExecutor> {
  if (source.engine === "sqlite") {
    if (!source.filePath?.trim()) throw new StudioError(422, "A SQLite file path is required", "VALIDATION_ERROR");
    try {
      // A test must not create the file, or a mistyped path would report "Connected".
      const { executor, close } = await createSqliteExecutor({ filePath: source.filePath, sqliteOptions: { fileMustExist: true } });
      return { executor, close };
    } catch (err) {
      if (err instanceof StudioError && err.code === "DB_NOT_FOUND") {
        throw new StudioError(err.status, `${err.message}. To create a new database there, save the connection and open it.`, err.code);
      }
      throw orMissingDependency(err, "better-sqlite3");
    }
  }

  if (!source.direct) throw new StudioError(422, "Database host/port/database/username are required", "VALIDATION_ERROR");
  const tunnel = await openTunnelFor(source);
  try {
    const { executor, close } = await connectExecutorAt(source, tunnel.host, tunnel.port, source.direct.database);
    return { executor, close, closeTunnel: tunnel.close, resolvedHost: tunnel.host, resolvedPort: tunnel.port };
  } catch (err) {
    await tunnel.close?.().catch(() => {});
    throw err;
  }
}

export function inputToResolved(input: ConnectionProfileInput): ResolvedConnectionSource {
  return {
    engine: input.engine,
    mode: input.mode,
    filePath: input.filePath,
    direct: input.direct,
    password: input.direct?.password,
    ssh: input.ssh
      ? { host: input.ssh.host, port: input.ssh.port, username: input.ssh.username, localPort: input.ssh.localPort, remoteHost: input.ssh.remoteHost, remotePort: input.ssh.remotePort }
      : undefined,
    sshPrivateKey: input.ssh?.privateKey,
    sshPassphrase: input.ssh?.passphrase,
  };
}
