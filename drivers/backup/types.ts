// Shared shapes for drivers/backup/* — deliberately structurally identical
// to (but independently declared from) connections/live.ts's
// ResolvedTarget: drivers/ stays a lower layer that connections/ depends
// on, never the reverse, so this file doesn't import from connections/.

export type BackupEngine = "postgres" | "mysql" | "sqlite";

export interface BackupTarget {
  engine: BackupEngine;
  /** Absent for sqlite. Already tunnel-resolved (127.0.0.1:<localPort>) if the connection is SSH-mode — see connections/live.ts's ResolvedTarget doc comment. */
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  /** Absent = the tools' own default. Same shape as connections/tls.ts's ResolvedTls. */
  tls?: { verify: boolean; ca?: string; host: string };
  /** sqlite only. */
  filePath?: string;
}

export interface DumpResult {
  fileName: string;
  contentType: string;
  bytes: Uint8Array;
}

export type RestoreProgress = (done: number, total: number) => void;
