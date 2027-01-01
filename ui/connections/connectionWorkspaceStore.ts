"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ConnectionEngine, ConnectionMode, ConnectionProfile } from "./model";
import { sqliteDatabaseName } from "./connectionList";
import { storage } from "../shared/storage";

// Which DATABASES are open as tabs right now, and which one is active —
// the TablePlus-style "keep several databases open at once" layer on top
// of ui/state/store.tsx's per-workspace state (tabs/panes/theme). A tab is one
// (connection, database) pair, not a connection: a server hosts many
// databases and several of them can be open side by side, including
// several from the SAME connection (they share one SSH tunnel server-side
// — see connections/tunnels.ts).
//
// Persisted so reopening the browser restores your open tabs; contains
// nothing but ids and display metadata already visible in the connections
// list — never a secret, never anything server-authoritative (a stale
// entry here just means ui/connections/ConnectionWorkspaces.tsx tries to reactivate it
// and shows a reconnect prompt if that fails).

export interface OpenDatabaseTab {
  /**
   * Identity of this workspace, `${connectionId}::${database}` — used as
   * the React key, the zustand/localStorage workspace-state key
   * (ui/state/store.tsx), and the tab-strip/active-tab identity. Deliberately NOT
   * used as a URL segment; the wire protocol spells the same pair out as
   * `/<connectionId>/db/<database>/…` instead, so URLs stay readable and
   * nothing has to agree on an encoding.
   */
  key: string;
  connectionId: string;
  /** The database this workspace is browsing. For sqlite, the file's own name — it has exactly one. */
  database: string;
  /** Connection display name, e.g. "Demo". Several tabs can share it, which is why `database` is always shown next to it. */
  name: string;
  engine: ConnectionEngine;
  mode: ConnectionMode;
}

export function workspaceKey(connectionId: string, database: string): string {
  return `${connectionId}::${database}`;
}

/** Where one open database is served, relative to the base endpoint — see dev/app/api/studio/[[...path]]/route.ts for the matching parse. */
export function databasePath(tab: Pick<OpenDatabaseTab, "connectionId" | "database">): string {
  return `/${encodeURIComponent(tab.connectionId)}/db/${encodeURIComponent(tab.database)}`;
}

interface ConnectionWorkspaceState {
  open: OpenDatabaseTab[];
  /** The active tab's `key`. */
  activeKey: string | null;
  /** Adds a tab if that (connection, database) isn't already open, and makes it active unless `inBackground` is set. */
  openDatabase: (tab: OpenDatabaseTab, inBackground?: boolean) => void;
  /** Removes a tab (server-side deactivation is the caller's job) and picks a new active tab if needed. */
  closeDatabase: (key: string) => void;
  /** Removes every tab belonging to one connection — for when that connection is deleted. */
  closeConnection: (connectionId: string) => void;
  /** Shows a saved edit on the connection's open tabs. Closes the tabs whose database it no longer has: another engine, or another SQLite file. */
  refreshConnection: (connection: ConnectionProfile) => void;
  setActive: (key: string) => void;
}

function dropKeys(s: ConnectionWorkspaceState, doomed: (tab: OpenDatabaseTab) => boolean) {
  const idx = s.open.findIndex(doomed);
  if (idx === -1) return {};
  const open = s.open.filter((o) => !doomed(o));
  const stillOpen = open.some((o) => o.key === s.activeKey);
  const activeKey = stillOpen ? s.activeKey : (open[Math.max(0, idx - 1)] ?? open[0])?.key ?? null;
  return { open, activeKey };
}

export const useConnectionWorkspaces = create<ConnectionWorkspaceState>()(
  persist(
    (set) => ({
      open: [],
      activeKey: null,

      openDatabase: (tab, inBackground = false) =>
        set((s) => {
          const exists = s.open.some((o) => o.key === tab.key);
          const open = exists ? s.open.map((o) => (o.key === tab.key ? tab : o)) : [...s.open, tab];
          return { open, activeKey: inBackground && s.activeKey ? s.activeKey : tab.key };
        }),

      closeDatabase: (key) => set((s) => dropKeys(s, (o) => o.key === key)),

      closeConnection: (connectionId) => set((s) => dropKeys(s, (o) => o.connectionId === connectionId)),

      refreshConnection: (connection) =>
        set((s) => {
          const { id, name, engine, mode } = connection;
          const open = s.open.map((o) => (o.connectionId === id && o.engine === engine ? { ...o, name, mode } : o));
          const gone = (o: OpenDatabaseTab) =>
            o.connectionId === id && (o.engine !== engine || (engine === "sqlite" && o.database !== sqliteDatabaseName(connection)));
          return { open, ...dropKeys({ ...s, open }, gone) };
        }),

      setActive: (key) => set((s) => (s.open.some((o) => o.key === key) ? { activeKey: key } : {})),
    }),
    {
      // v2: tabs became per-database, so both the entry shape and the
      // active-tab field changed. Rather than guess a database name for a
      // v1 entry that never recorded one (and risk pointing a restored tab
      // at the wrong database — the worst failure mode for a database
      // tool), v1 state is deliberately dropped: reopening a tab is two
      // clicks and nothing is lost but the tab list itself.
      name: "quipu-community.open-databases.v2",
      storage: createJSONStorage(storage),
    },
  ),
);
