// Shared shapes for the connections API (/connections/*), mirrored from
// ../connections/types.ts's wire shapes — same convention as ./schema.ts:
// the UI only ever knows the JSON the protocol returns, never the backend
// module's own types, so it stays usable against any backend that speaks
// this shape.

export type ConnectionEngine = "postgres" | "mysql" | "sqlite";
export type ConnectionMode = "direct" | "ssh";
export type ConnectionEnvironment = "local" | "staging" | "production";
export type ConnectionTls = "off" | "on" | "verify";

export interface ConnectionDirectFields {
  host: string;
  port: number;
  database: string;
  username: string;
  hasPassword: boolean;
  tls: ConnectionTls;
  /** PEM text or a file path. Only used with "verify". */
  tlsCa?: string;
}

export interface ConnectionSshFields {
  host: string;
  port: number;
  username: string;
  hasPrivateKey: boolean;
  hasPassphrase: boolean;
  localPort?: number;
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
  /** User-declared, not inferred from the host. Always present on a profile returned by the server. */
  environment: ConnectionEnvironment;
  direct?: ConnectionDirectFields;
  filePath?: string;
  ssh?: ConnectionSshFields;
}

/** Form payload for create/update — omit a secret field to leave it unchanged; send "" to clear it. */
export interface ConnectionProfileInput {
  name: string;
  engine: ConnectionEngine;
  mode: ConnectionMode;
  /** Omit to leave unchanged on update, or default to "local" on create. */
  environment?: ConnectionEnvironment;
  direct?: { host: string; port: number; database: string; username: string; password?: string; tls?: ConnectionTls; tlsCa?: string };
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

/** A running Docker container that looks like a Postgres/MySQL server, offered as a one-click connection — see connections/docker.ts. Never carries a real password. */
export interface DockerSuggestion {
  containerId: string;
  containerName: string;
  image: string;
  engine: ConnectionEngine;
  host: string;
  port: number;
  database: string;
  username: string;
  hasPassword: boolean;
}

export interface ConnectionTestResult {
  ok: boolean;
  message?: string;
  code?: string;
  version?: string | null;
  engine?: ConnectionEngine;
}

export const ENGINE_LABELS: Record<ConnectionEngine, string> = {
  postgres: "PostgreSQL",
  mysql: "MySQL",
  sqlite: "SQLite",
};

export const DEFAULT_PORTS: Record<ConnectionEngine, number> = {
  postgres: 5432,
  mysql: 3306,
  sqlite: 0,
};

export const ENVIRONMENTS = ["local", "staging", "production"] as const;

export const ENVIRONMENT_LABELS: Record<ConnectionEnvironment, string> = {
  local: "Local",
  staging: "Staging",
  production: "Production",
};

export const TLS_CHOICES: { value: ConnectionTls; label: string; note: string }[] = [
  { value: "off", label: "Off", note: "" },
  { value: "on", label: "On", note: "Encrypts the data, but doesn't check which server is answering." },
  { value: "verify", label: "On + check certificate", note: "Encrypts the data, and checks the server's certificate and host name." },
];

/** True for an address on this computer, where nothing travels over a network. */
export function isThisComputer(host: string): boolean {
  return /^(localhost|127(\.\d+){3}|\[?::1\]?|)$/i.test(host.trim());
}

/** Fixed, theme-independent — these are risk signals, not theme accents (same rationale as ENGINE_BADGE in connectionList.ts). */
export const ENVIRONMENT_COLORS: Record<ConnectionEnvironment, string> = {
  local: "#4ade80",
  staging: "#f0a03e",
  production: "#f0554e",
};
