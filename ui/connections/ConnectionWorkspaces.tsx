"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { StudioProvider, useStudioFetch, type StudioHostConfig } from "../api/transport";
import { StudioStoreProvider, useStudio } from "../state/store";
import { databasePath, useConnectionWorkspaces, workspaceKey, type OpenDatabaseTab } from "./connectionWorkspaceStore";
import { useConnectionsUI, type WriteState } from "./connectionsStore";
import { ConnectionTabStrip } from "./ConnectionTabStrip";
import { ConnectionsView } from "./ConnectionsView";
import { StudioApp } from "../shell/StudioApp";
import { cn } from "../shared/cn";
import type { ConnectionProfile } from "./model";

// Theme for the zero-open-tabs welcome screen only — there's no connection
// yet at this point, so no per-connection store (ui/state/store.tsx) exists to
// read/toggle theme from (each open tab gets its own independent theme
// once a <StudioStoreProvider> exists for it, same as ui/shell/StudioApp.tsx's
// SIDEBAR_OPEN_KEY pattern for its own local persisted UI state). This was
// previously hardcoded to "studio-dark" with no way to change it.
const PRE_CONNECTION_THEME_KEY = "quipu-community.preConnectionTheme";

function readPreConnectionTheme(): "dark" | "light" {
  if (typeof window === "undefined") return "dark";
  return window.localStorage.getItem(PRE_CONNECTION_THEME_KEY) === "light" ? "light" : "dark";
}

// The multi-connection root (config.multiConnection: true) — everything
// TablePlus-style "keep several databases open at once" boils down to: a
// tab strip of open databases (ui/connections/ConnectionTabStrip.tsx) plus one
// StudioApp per open DATABASE, EACH mounted (not just the active one) so
// switching never loses another tab's state, each in its own
// <StudioProvider> (endpoint scoped to that connection+database's own path
// prefix) and <StudioStoreProvider> (its own tabs/panes/theme store) — see
// ui/state/store.tsx and ui/connections/connectionWorkspaceStore.ts for why those need to be
// separate per workspace. Only the active one is visible; the rest are
// `hidden` via CSS, same pattern StudioApp.tsx already uses for tabs
// within a pane — which is precisely why switching tabs preserves
// everything: nothing unmounts, so no state is ever torn down.
//
// Two databases on ONE connection are two workspaces here but share a
// single SSH tunnel server-side (connections/tunnels.ts refcounts it), so
// this costs one pool per database and one tunnel per connection.

/** The frame around every workspace. The tab strip and the connections overlay use the theme of the workspace on screen. */
function WorkspaceFrame({ children }: { children: ReactNode }) {
  const theme = useStudio((s) => s.theme);
  return (
    <div
      className={cn(
        "quipu flex h-screen flex-col overflow-hidden bg-[var(--st-bg)] text-[var(--st-fg)]",
        theme === "dark" ? "studio-dark" : "studio-light",
      )}
    >
      {children}
    </div>
  );
}

/** One open database: its own provider, scoped to that database's path, and its own tabs. */
function DatabaseWorkspace({
  tab,
  baseConfig,
  onConnectionOpened,
}: {
  tab: OpenDatabaseTab;
  baseConfig: StudioHostConfig;
  onConnectionOpened: (connection: ConnectionProfile, database: string) => void;
}) {
  const studioFetch = useStudioFetch(); // base-scoped — /connections/* lives here, not under any one connection's prefix
  const { key, connectionId, database } = tab;
  /** Why the last attempt to connect failed. */
  const failure = useRef<string | null>(null);

  const activate = useCallback(async (): Promise<boolean> => {
    try {
      const res = await studioFetch(
        `/connections/${encodeURIComponent(connectionId)}/activate?database=${encodeURIComponent(database)}`,
        { method: "POST" },
      );
      const body = (await res.json()) as { success?: boolean; message?: string };
      failure.current = body.success ? null : body.message ?? "Could not open this database";
    } catch (err) {
      failure.current = err instanceof Error ? err.message : String(err);
    }
    return failure.current === null;
  }, [studioFetch, connectionId, database]);

  // Covers a page load, where the server may have been restarted since this
  // tab was opened. activateConnection() is a no-op if the database is already
  // live, so the common case resolves instantly. Several tabs on one tunneled
  // connection fire at once here, which is exactly the race connections/live.ts
  // dedupes so they end up sharing one tunnel rather than opening one each.
  useEffect(() => {
    void activate();
  }, [activate]);

  const fetcher = useCallback(
    async (path: string, init?: RequestInit): Promise<Response> => {
      const url = databasePath({ connectionId, database }) + path;
      const send = async () => {
        const res = await studioFetch(url, init);
        // The server locks a Production connection again when it restarts; the top bar has to say so.
        if (res.status === 403) {
          const refused = (await res.clone().json().catch(() => null)) as { code?: string } | null;
          if (refused?.code === "WRITES_LOCKED") useConnectionsUI.getState().setWrites(connectionId, "locked");
        }
        return res;
      };
      const res = await send();
      if (res.status !== 409) return res;
      const body = (await res.clone().json().catch(() => null)) as { code?: string } | null;
      if (body?.code !== "CONNECTION_NOT_ACTIVE" && body?.code !== "NOT_ACTIVE") return res;

      // The connection was closed: edited, dropped by the server, or lost with
      // its tunnel. The request never ran, so it is safe to connect and send it
      // again. /models does not repeat a failed attempt, because its reply is
      // what puts the Reconnect button on screen. A tab that was just closed
      // must not open its connection again.
      const stillOpen = useConnectionWorkspaces.getState().open.some((o) => o.key === key);
      if (stillOpen && !(path === "/models" && failure.current) && (await activate())) return send();
      return failure.current ? Response.json({ ...body, message: failure.current }, { status: 409 }) : res;
    },
    [studioFetch, activate, key, connectionId, database],
  );

  const reconnect = useCallback(async () => {
    await activate();
  }, [activate]);

  const changeWrites = useCallback(
    async (allowed: boolean) => {
      // Does nothing when it is open already. The server may have closed it since.
      if (allowed && !(await activate())) throw new Error(failure.current ?? "Could not open this database");
      const res = await studioFetch(`/connections/${encodeURIComponent(connectionId)}/writes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowed }),
      });
      const body = (await res.json()) as { success?: boolean; message?: string; writes?: WriteState };
      if (!body.success) throw new Error(body.message ?? "Could not change this");
      useConnectionsUI.getState().setWrites(connectionId, body.writes);
    },
    [studioFetch, activate, connectionId],
  );

  return (
    <StudioProvider config={{ ...baseConfig, endpoint: baseConfig.endpoint + databasePath(tab), fetcher, multiConnection: false }}>
      <StudioStoreProvider connectionId={key}>
        <StudioApp connection={tab} onConnectionOpened={onConnectionOpened} onReconnect={reconnect} onChangeWrites={changeWrites} />
      </StudioStoreProvider>
    </StudioProvider>
  );
}

export function ConnectionWorkspaces({ baseConfig }: { baseConfig: StudioHostConfig }) {
  const open = useConnectionWorkspaces((s) => s.open);
  const activeKey = useConnectionWorkspaces((s) => s.activeKey);
  const openDatabase = useConnectionWorkspaces((s) => s.openDatabase);
  // Global (not per-connection) — toggled from inside any open connection's
  // TopBar ("Connections" button) or the tab strip's "+", but rendered here
  // at the base level so its /connections fetches never get prefixed with
  // whichever connection happened to trigger it.
  const overlayOpen = useConnectionsUI((s) => s.overlayOpen);
  const closeOverlay = useConnectionsUI((s) => s.closeOverlay);
  const [preConnectionTheme, setPreConnectionTheme] = useState<"dark" | "light">(readPreConnectionTheme);
  const togglePreConnectionTheme = () => {
    setPreConnectionTheme((t) => {
      const next = t === "dark" ? "light" : "dark";
      window.localStorage.setItem(PRE_CONNECTION_THEME_KEY, next);
      return next;
    });
  };

  function handleOpened(connection: ConnectionProfile, database: string, inBackground?: boolean) {
    openDatabase(
      {
        key: workspaceKey(connection.id, database),
        connectionId: connection.id,
        database,
        name: connection.name,
        engine: connection.engine,
        mode: connection.mode,
      },
      inBackground,
    );
  }

  if (open.length === 0) {
    return (
      <div
        className={cn(
          "quipu flex h-screen items-center justify-center bg-[var(--st-bg)] text-[var(--st-fg)]",
          preConnectionTheme === "dark" ? "studio-dark" : "studio-light",
        )}
      >
        <ConnectionsView
          variant="full"
          onOpened={handleOpened}
          theme={preConnectionTheme}
          onToggleTheme={togglePreConnectionTheme}
          version={baseConfig.version}
        />
      </div>
    );
  }

  return (
    <StudioStoreProvider connectionId={activeKey ?? open[0].key}>
      <WorkspaceFrame>
        <ConnectionTabStrip />
        <div className="min-h-0 flex-1">
          {open.map((tab) => (
            <div key={tab.key} className={cn("h-full", activeKey !== tab.key && "hidden")}>
              <DatabaseWorkspace tab={tab} baseConfig={baseConfig} onConnectionOpened={handleOpened} />
            </div>
          ))}
        </div>
        {overlayOpen && <ConnectionsView variant="overlay" onOpened={handleOpened} onClose={closeOverlay} />}
      </WorkspaceFrame>
    </StudioStoreProvider>
  );
}
