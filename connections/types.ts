import type { ConnectionEngine } from "../drivers/executors/errors";

// Connection profile shapes. `ConnectionProfile` is the ONLY shape ever sent
// to the browser — secrets never appear on it, only `has*` booleans. Full
// secret values only ever live in `ConnectionSecrets`, which is produced by
// connections/store.ts's getConnectionWithSecrets() and consumed exclusively
// by connections/live.ts and connections/probe.ts (server-internal, never HTTP-facing).

export type { ConnectionEngine };
export type ConnectionMode = "direct" | "ssh";
/** User-declared, not inferred from the host. A Production connection opens read-only (write-lock.ts). */
export type ConnectionEnvironment = "local" | "staging" | "production";

/** "on" encrypts and accepts any certificate. "verify" also checks the certificate and its host name. See connections/tls.ts. */
export type ConnectionTls = "off" | "on" | "verify";

export interface DirectDbFields {
  host: string;
  port: number;
  database: string;
  username: string;
  hasPassword: boolean;
  /** Always resolved, "off" on a profile saved before this existed. */
  tls: ConnectionTls;
  /** For "verify": the CA certificate as PEM text or a file path. Not a secret. */
  tlsCa?: string;
}

export interface SshFields {
  host: string;
  port: number;
  username: string;
  hasPrivateKey: boolean;
  hasPassphrase: boolean;
  /** Local forwarding port. Undefined = pick a free port on every connect. */
  localPort?: number;
  /** DB host/port as reachable FROM the SSH server — often 127.0.0.1 or an internal IP. */
  remoteHost: string;
  remotePort: number;
}

export interface ConnectionProfile {
  id: string;
  name: string;
  engine: ConnectionEngine;
  mode: ConnectionMode;
  createdAt: string;
  updatedAt: string;
  /** User-declared environment, shown in the UI. A Production connection opens read-only (connections/write-lock.ts). Always resolved (see connections/store.ts) — never absent on a profile that came from the store. */
  environment: ConnectionEnvironment;
  /** Present for postgres/mysql. Absent for sqlite (see filePath). */
  direct?: DirectDbFields;
  /** sqlite only — a single file path, no network fields. */
  filePath?: string;
  /** Present only when mode === "ssh". */
  ssh?: SshFields;
}

/** Secret values — never persisted in plaintext, never sent to the browser. */
export interface ConnectionSecrets {
  password?: string;
  sshPrivateKey?: string;
  sshPassphrase?: string;
}

/**
 * Form input for create/update. Mirrors ConnectionProfile's shape but with
 * raw secret fields instead of `has*` booleans. On update, an omitted secret
 * field means "leave unchanged"; an explicit empty string means "clear it".
 */
export interface ConnectionProfileInput {
  name: string;
  engine: ConnectionEngine;
  mode: ConnectionMode;
  /** Optional so older callers still typecheck — connections/store.ts fills the default ("local") and merges it like every other partial-update field. */
  environment?: ConnectionEnvironment;
  direct?: {
    host: string;
    port: number;
    database: string;
    username: string;
    password?: string;
    /** On update, leaving this out keeps the saved TLS settings. */
    tls?: ConnectionTls;
    tlsCa?: string;
  };
  filePath?: string;
  ssh?: {
    host: string;
    port: number;
    username: string;
    privateKey?: string;
    passphrase?: string;
    localPort?: number;
    remoteHost: string;
    remotePort: number;
  };
}

/** The full shape connections/live.ts needs to actually open a connection. */
export type ConnectionProfileWithSecrets = ConnectionProfile &
  ConnectionSecrets & {
    /** sqlite only: the file was seen at this path before, so if it is missing now it was moved or deleted. */
    fileKnown?: boolean;
  };
