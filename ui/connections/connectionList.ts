import type { ConnectionEngine, ConnectionProfile } from "./model";

// Pure helpers for the list of saved connections: how long ago a profile
// changed, which database it opens, and how its engine is badged and filtered.

export function relativeTime(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return `${Math.round(days / 7)}w ago`;
}

// Fixed, theme-independent per-engine colors (brand-recognition colors for
// the databases themselves, not app theme tokens).
export const ENGINE_BADGE: Record<ConnectionEngine, { color: string; label: string }> = {
  postgres: { color: "#7fa8d9", label: "Pg" },
  mysql: { color: "#f0a03e", label: "My" },
  sqlite: { color: "#38bdf8", label: "Lt" },
};

export const ENGINE_FILTERS: Array<{ id: "all" | ConnectionEngine; label: string }> = [
  { id: "all", label: "All" },
  { id: "postgres", label: "Postgres" },
  { id: "mysql", label: "MySQL" },
  { id: "sqlite", label: "SQLite" },
];

/** SQLite has no server-side database list — the file itself is the one and only database. */
export function sqliteDatabaseName(c: ConnectionProfile): string {
  return c.filePath?.split(/[\\/]/).pop() || c.name;
}

/** The database a connection opens by default — what its saved profile points at. */
export function defaultDatabaseOf(c: ConnectionProfile): string {
  return c.engine === "sqlite" ? sqliteDatabaseName(c) : c.direct?.database ?? "";
}
