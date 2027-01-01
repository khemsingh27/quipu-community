import { ENGINE_LABELS, type ConnectionEngine, type ConnectionProfile } from "./model";
import type { DatabaseListState } from "./connectionsStore";
import type { PaletteItem } from "./connectionsTypes";
import { defaultDatabaseOf } from "./connectionList";

// The flat list behind the connections screen: which rows to show for the
// current search text, engine filter and expanded connections, plus the
// React key and the height of each row.

export function buildPaletteItems({
  cmdMode,
  query,
  engineFilter,
  connections,
  onToggleTheme,
  theme,
  expandedIds,
  databases,
}: {
  cmdMode: boolean;
  query: string;
  engineFilter: "all" | ConnectionEngine;
  connections: ConnectionProfile[];
  onToggleTheme?: () => void;
  theme?: "dark" | "light";
  expandedIds: string[];
  databases: Record<string, DatabaseListState>;
}): { sectionLabel: string; items: PaletteItem[] } {
  if (cmdMode) {
    const q = query.trim().slice(1).trim().toLowerCase();
    const commands: PaletteItem[] = [
      { kind: "command", id: "new", label: "New connection", description: "set up a database connection" },
    ];
    if (onToggleTheme) {
      commands.push({ kind: "command", id: "theme", label: theme === "dark" ? "Switch to light mode" : "Switch to dark mode", description: "appearance" });
    }
    return { sectionLabel: "Commands", items: q ? commands.filter((c) => c.kind === "command" && c.label.toLowerCase().includes(q)) : commands };
  }
  const q = query.trim().toLowerCase();
  let list = connections;
  if (engineFilter !== "all") list = list.filter((c) => c.engine === engineFilter);

  // A connection matches on its own fields OR on any of its already-known
  // database names, so searching for a database you've seen once finds
  // the connection it lives under instead of "no matches".
  const matchedDatabases = new Map<string, string[]>();
  if (q) {
    list = list.filter((c) => {
      const haystack = [
        c.name,
        ENGINE_LABELS[c.engine],
        c.engine === "sqlite" ? c.filePath : `${c.direct?.host} ${c.direct?.database}`,
        c.mode === "ssh" ? `${c.ssh?.username} ${c.ssh?.host}` : "",
      ]
        .join(" ")
        .toLowerCase();
      const hits = (databases[c.id]?.names ?? []).filter((name) => name.toLowerCase().includes(q));
      if (hits.length) matchedDatabases.set(c.id, hits);
      return haystack.includes(q) || hits.length > 0;
    });
  }

  const rows: PaletteItem[] = [];
  for (const c of list) {
    rows.push({ kind: "connection", connection: c });
    // While searching, a connection reveals just its matching databases
    // (whether or not it's expanded); otherwise it reveals all of them,
    // but only when the user has expanded it.
    const searchHits = matchedDatabases.get(c.id);
    const state = databases[c.id];
    const showAll = expandedIds.includes(c.id);
    if (!searchHits && !showAll) continue;
    if (showAll && state?.loading && !state.names) {
      rows.push({ kind: "databaseNote", connection: c, text: "Loading databases…", tone: "muted" });
      continue;
    }
    if (showAll && state?.error) {
      // Still offer the connection's own database: a server that refuses
      // to list databases (no SHOW DATABASES privilege, say) is one you
      // can usually still connect to, and expanding must never become the
      // only way in and then dead-end.
      const fallback = defaultDatabaseOf(c);
      if (fallback) rows.push({ kind: "database", connection: c, database: fallback, isCurrent: true });
      rows.push({ kind: "databaseNote", connection: c, text: state.error, tone: "danger" });
      continue;
    }
    const names = searchHits ?? state?.names ?? [];
    if (showAll && !searchHits && names.length === 0 && state && !state.loading) {
      rows.push({ kind: "databaseNote", connection: c, text: "No databases on this server", tone: "muted" });
      continue;
    }
    for (const name of names) {
      rows.push({ kind: "database", connection: c, database: name, isCurrent: name === (state?.current ?? defaultDatabaseOf(c)) });
    }
  }

  const label = q ? "Matches" : engineFilter !== "all" ? ENGINE_LABELS[engineFilter] : "Saved";
  return { sectionLabel: label, items: rows };
}

export function rowKey(item: PaletteItem): string {
  if (item.kind === "command") return `cmd-${item.id}`;
  if (item.kind === "database") return `${item.connection.id}::${item.database}`;
  if (item.kind === "databaseNote") return `${item.connection.id}::note`;
  return item.connection.id;
}

export function rowHeight(item: PaletteItem): number {
  if (item.kind === "command") return 52;
  if (item.kind === "database" || item.kind === "databaseNote") return 38;
  return 58;
}
