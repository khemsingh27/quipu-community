"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAnnounceSchemaChange, useSchemaChanged } from "../api/schemaEvents";
import { useStudioApi, useStudioConfig } from "../api/transport";
import { useStudio, useStudioStoreApi, type StudioPane, type StudioTab } from "../state/store";
import { endTabDrag, isTabDrag, readTabDrag } from "../tabs/tabDrag";
import { useConnectionsUI, type WriteState } from "../connections/connectionsStore";
import { ConnectionsView } from "../connections/ConnectionsView";
import type { OpenDatabaseTab } from "../connections/connectionWorkspaceStore";
import type { ConnectionProfile } from "../connections/model";
import { TopBar } from "./TopBar";
import { Sidebar, type ModelSummary } from "./Sidebar";
import { TabStrip } from "../tabs/TabStrip";
import { TableView } from "../table/TableView";
import { SqlView } from "../sql/SqlView";
import { ErdView } from "../er/ErdView";
import { Palette } from "./Palette";
import { StudioToast } from "../shared/StudioToast";
import { StudioLoading, StudioError, StudioTooltip } from "../shared/ui";
import { SqlIcon, TableIcon, KeyIcon, ServerIcon } from "../shared/icons";
import { isOnScreen } from "../shared/keys";
import { startAxisResize } from "../shared/dragResize";
import { cn } from "../shared/cn";
import "../styles/studio.css";

const SIDEBAR_OPEN_KEY = "quipu-community.sidebar.open";

function readSidebarOpen(): boolean {
  if (typeof window === "undefined") return true;
  return window.localStorage.getItem(SIDEBAR_OPEN_KEY) !== "false";
}

interface ModelsResponse {
  models: ModelSummary[];
  engine?: { engine: string };
  writes?: WriteState;
}

/**
 * One workspace: sidebar + panes/tabs + SQL console + ER diagram, all
 * scoped (via <StudioStoreProvider> and the enclosing <StudioProvider>) to
 * whichever connection is rendering it. `connection` + `onConnectionOpened`
 * are only ever passed by ConnectionWorkspaces.tsx (multi-connection mode);
 * the legacy single-connection path renders this with neither, and every
 * line below behaves exactly as it did before multi-connection existed.
 */
export function StudioApp({
  connection,
  onConnectionOpened,
  onReconnect,
  onChangeWrites,
}: {
  connection?: OpenDatabaseTab;
  onConnectionOpened?: (connection: ConnectionProfile, database: string) => void;
  /** Multi-connection mode only: re-POSTs /connections/:id/activate against the BASE endpoint (this component's own studioFetch is scoped to this connection's prefix, which doesn't serve /connections/*). Supplied by ConnectionWorkspaces.tsx. */
  onReconnect?: () => Promise<void>;
  /** Multi-connection mode only: turns writes on or off for this Production connection. Throws with the reason when that fails. */
  onChangeWrites?: (allowed: boolean) => Promise<void>;
} = {}) {
  const { data, loading, error, durationMs, refetch } = useStudioApi<ModelsResponse>("/models");
  // The last table list that loaded. A failed reload keeps the workspace on screen with it.
  const loadedRef = useRef<typeof data>(null);
  if (data?.success) loadedRef.current = data;
  const loaded = loadedRef.current;
  const rowCountChanges = useStudio((s) => s.rowCountChanges);
  const clearRowCountChanges = useStudio((s) => s.clearRowCountChanges);
  const models = useMemo(
    () =>
      (loaded?.models ?? []).map((m) =>
        m.rowCount !== null && rowCountChanges[m.name] ? { ...m, rowCount: Math.max(0, m.rowCount + rowCountChanges[m.name]) } : m,
      ),
    [loaded, rowCountChanges],
  );
  // A fresh table list already counts those rows.
  useEffect(() => clearRowCountChanges(), [loaded, clearRowCountChanges]);
  const engine = loaded?.engine?.engine ?? connection?.engine ?? null;
  const connectionId = connection?.connectionId;
  const setWrites = useConnectionsUI((s) => s.setWrites);
  useEffect(() => {
    if (connectionId && loaded) setWrites(connectionId, loaded.writes);
  }, [connectionId, loaded, setWrites]);
  const setEngine = useStudio((s) => s.setEngine);
  useEffect(() => setEngine(engine), [engine, setEngine]);
  const announceSchemaChange = useAnnounceSchemaChange();
  useSchemaChanged(() => void refetch());
  const noActiveConnection = data?.code === "NO_ACTIVE_CONNECTION" || data?.code === "CONNECTION_NOT_ACTIVE";
  const handleConnectionOpened = onConnectionOpened ?? (() => void refetch());
  const [reconnecting, setReconnecting] = useState(false);
  // When the connection is still down after this, the /models reply says why.
  const retryConnect = async () => {
    setReconnecting(true);
    await onReconnect?.();
    await refetch();
    setReconnecting(false);
  };

  const { version } = useStudioConfig();
  const theme = useStudio((s) => s.theme);
  const toggleTheme = useStudio((s) => s.toggleTheme);
  const splitLayout = useStudio((s) => s.splitLayout);
  const panes = useStudio((s) => (s.panes?.length ? s.panes : [{ id: "pane_1", tabs: [], activeId: null, size: 100 }]));
  const paletteOpen = useStudio((s) => s.paletteOpen);
  const openTable = useStudio((s) => s.openTable);
  const togglePalette = useStudio((s) => s.togglePalette);
  const setPaletteOpen = useStudio((s) => s.setPaletteOpen);
  const resizePane = useStudio((s) => s.resizePane);
  const connectionsOverlayOpen = useConnectionsUI((s) => s.overlayOpen);
  const closeConnectionsOverlay = useConnectionsUI((s) => s.closeOverlay);

  const rootRef = useRef<HTMLDivElement>(null);
  const paneShellRef = useRef<HTMLDivElement>(null);
  const autoOpenedRef = useRef(false);
  const autoReconnectedRef = useRef(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarPreferenceReady, setSidebarPreferenceReady] = useState(false);
  const hasAnyTabs = panes.some((pane) => pane.tabs.length > 0);

  useEffect(() => {
    setSidebarOpen(readSidebarOpen());
    setSidebarPreferenceReady(true);
  }, []);

  useEffect(() => {
    if (!sidebarPreferenceReady) return;
    window.localStorage.setItem(SIDEBAR_OPEN_KEY, sidebarOpen ? "true" : "false");
  }, [sidebarOpen, sidebarPreferenceReady]);

  const setSidebarOpenPreference = (open: boolean) => {
    setSidebarOpen(open);
    window.localStorage.setItem(SIDEBAR_OPEN_KEY, open ? "true" : "false");
  };

  useEffect(() => {
    if (autoOpenedRef.current || models.length === 0 || hasAnyTabs) return;
    autoOpenedRef.current = true;
    openTable(models[0].name);
  }, [hasAnyTabs, models, openTable]);

  const downRef = useRef(false);
  useEffect(() => {
    if (noActiveConnection) {
      downRef.current = true;
    } else if (downRef.current && data?.success) {
      downRef.current = false;
      // The open tabs may be showing the error of a request made meanwhile, so let them load again.
      announceSchemaChange();
    }
  }, [announceSchemaChange, data, noActiveConnection]);

  // On a fresh page load every restored tab is reactivated in parallel
  // (ui/connections/ConnectionWorkspaces.tsx) while this /models request is already in
  // flight — so a tab can get CONNECTION_NOT_ACTIVE back purely because it
  // asked a moment too early, and would then sit on the reconnect card
  // until clicked. Retry once, automatically; a genuinely dead connection
  // still lands on the card, since the retry fails the same way.
  useEffect(() => {
    if (!noActiveConnection || !onReconnect || autoReconnectedRef.current) return;
    autoReconnectedRef.current = true;
    void retryConnect();
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Every open database has its own listener; only the one on screen acts.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && isOnScreen(rootRef.current)) {
        e.preventDefault();
        togglePalette();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePalette]);

  const reconnectCard = connection && noActiveConnection && (
    <ReconnectCard
      connection={connection}
      reason={data?.code}
      busy={reconnecting}
      error={reconnecting ? null : error}
      onRetry={() => void retryConnect()}
    />
  );

  // No connection mounted yet (or it's no longer live in this process,
  // e.g. after a restart) — the studio has nothing to browse until one is
  // (re)connected. Legacy single-connection mode shows the full connections
  // screen in place (there's only ever one slot); multi-connection mode
  // shows a compact retry card instead — the tab strip and every other open
  // connection stay exactly as they were (see ui/connections/ConnectionWorkspaces.tsx).
  // When a workspace that was already loaded loses its connection, that card
  // lies over it instead (at the end of this component), so
  // unsaved edits are still there after the reconnect.
  if (noActiveConnection && !(connection && loaded)) {
    return (
      <div
        className={cn(
          "quipu",
          theme === "dark" ? "studio-dark" : "studio-light",
          // Nested inside ConnectionWorkspaces.tsx's flex layout (alongside
          // the connection tab strip) in multi-connection mode — that
          // ancestor already resolves to a definite pixel height via
          // flexbox, so h-full correctly fills exactly the space left after
          // the tab strip. Standalone (legacy) mode has no such ancestor to
          // rely on, so it keeps the self-contained h-screen (100vh).
          connection ? "h-full" : "h-screen",
          "bg-[var(--st-bg)] text-[var(--st-fg)]",
        )}
      >
        {reconnectCard || (
          <ConnectionsView variant="full" reason={data?.code} onOpened={handleConnectionOpened} theme={theme} onToggleTheme={toggleTheme} version={version} />
        )}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={cn(
        "quipu",
        theme === "dark" ? "studio-dark" : "studio-light",
        // relative: the reconnect card is positioned inside this box.
        "relative flex flex-col overflow-hidden bg-[var(--st-bg)] text-[var(--st-fg)]",
        // Same reasoning as the noActiveConnection branch above: fill the
        // exact space ConnectionWorkspaces.tsx allocates below its tab
        // strip, rather than the full viewport, so bottom-docked content
        // (status footers, the SQL console's query-log bar) isn't pushed
        // past the bottom of that allocated space.
        connection ? "h-full" : "h-screen",
      )}
    >
      <TopBar connection={connection} onChangeWrites={onChangeWrites} connected={!error} onRefresh={announceSchemaChange} />
      <div className="flex min-h-0 flex-1">
        {sidebarOpen ? (
          <Sidebar models={models} connected={!error} latencyMs={durationMs} onClose={() => setSidebarOpenPreference(false)} />
        ) : (
          <CollapsedSidebar onOpen={() => setSidebarOpenPreference(true)} />
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {error && !noActiveConnection && (
            <div className="shrink-0 p-4">
              <StudioError msg={error} onRetry={() => announceSchemaChange()} />
            </div>
          )}
          {loading && !data && !loaded ? (
            <StudioLoading />
          ) : error && !data && !loaded ? null : (
            <div
              ref={paneShellRef}
              className={cn(
                "flex min-h-0 flex-1 bg-[var(--st-bg)]",
                splitLayout === "vertical" ? "flex-row" : "flex-col",
              )}
            >
              {panes.map((pane, index) => (
                <div key={pane.id} className="contents">
                  <PaneView pane={pane} paneIndex={index} canClosePane={panes.length > 1} />
                  {index < panes.length - 1 && (
                    <button
                      aria-label={`Resize pane ${index + 1}`}
                      title={`Drag to resize pane ${index + 1}`}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        const rect = paneShellRef.current?.getBoundingClientRect();
                        if (!rect) return;
                        const containerPx = splitLayout === "vertical" ? rect.width : rect.height;
                        startAxisResize(
                          splitLayout === "vertical" ? "x" : "y",
                          splitLayout === "vertical" ? e.clientX : e.clientY,
                          (delta) => resizePane(index, delta, containerPx),
                        );
                      }}
                      className={cn(
                        "shrink-0 bg-[var(--st-border)] transition-colors hover:bg-[var(--st-accent)]",
                        splitLayout === "vertical" ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize",
                      )}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {paletteOpen && <Palette models={models} />}
      {/* Legacy single-connection mode only — its endpoint IS the base, so this can render the overlay itself.
          In multi-connection mode this StudioApp instance's endpoint is scoped to ITS OWN connection
          (…/api/studio/<connectionId>/…), which doesn't serve /connections/* — ConnectionWorkspaces.tsx
          renders this overlay instead, from the un-scoped base provider, even though the button that
          opens it (TopBar's "Connections", or the tab strip's "+") lives inside a per-connection instance;
          `useConnectionsUI` is a single global store, so toggling it here is still seen there. */}
      {!connection && connectionsOverlayOpen && <ConnectionsView variant="overlay" onOpened={handleConnectionOpened} onClose={closeConnectionsOverlay} />}
      <StudioToast />
      {reconnectCard && <div className="absolute inset-0 z-40 bg-black/40 backdrop-blur-[2px]">{reconnectCard}</div>}
    </div>
  );
}

/** Multi-connection mode's fallback for one tab whose connection isn't live — every other open tab is unaffected. */
function ReconnectCard({
  connection,
  reason,
  busy,
  error,
  onRetry,
}: {
  connection: OpenDatabaseTab;
  reason?: string;
  busy: boolean;
  /** What the server said about the last try. */
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <div className="flex h-full w-full items-center justify-center px-4">
      <div className="w-[380px] max-w-[92vw] rounded-[12px] border border-[var(--st-border-s)] bg-[var(--st-panel)] p-5 text-center">
        <span className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--st-warn-bg)] text-[var(--st-warn)]">
          {connection.mode === "ssh" ? <KeyIcon size={18} /> : <ServerIcon size={18} />}
        </span>
        <h2 className="text-[14px] font-[680] text-[var(--st-fg)]">{connection.name}</h2>
        <p className="mt-1.5 text-[12.5px] text-[var(--st-fg-muted)]">
          {reason === "CONNECTION_NOT_ACTIVE" ? "This connection needs to be reconnected." : "Couldn't connect."}
        </p>
        {error && (
          <div role="alert" className="mt-3 break-words text-left">
            <StudioError msg={error} />
          </div>
        )}
        <button
          type="button"
          onClick={onRetry}
          disabled={busy}
          className="mt-4 inline-flex h-[32px] cursor-pointer items-center justify-center rounded-lg bg-[var(--st-accent)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:cursor-default disabled:opacity-60"
        >
          {busy ? "Reconnecting…" : "Reconnect"}
        </button>
      </div>
    </div>
  );
}

function CollapsedSidebar({ onOpen }: { onOpen: () => void }) {
  return (
    <aside className="flex w-[38px] shrink-0 flex-col items-center border-r border-[var(--st-border)] bg-[var(--st-sidebar)] py-2.5">
      <StudioTooltip label="Show table sidebar" side="right">
        <button
          onClick={onOpen}
          aria-label="Show table sidebar"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] text-[var(--st-fg-faint)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
        >
          <TableIcon size={15} />
        </button>
      </StudioTooltip>
    </aside>
  );
}

function tabContent(tab: StudioTab) {
  if (tab.kind === "table") return <TableView modelName={tab.table!} />;
  if (tab.kind === "sql") return <SqlView tabId={tab.id} />;
  return <ErdView />;
}

function PaneView({ pane, paneIndex, canClosePane }: { pane: StudioPane; paneIndex: number; canClosePane: boolean }) {
  const activePaneId = useStudio((s) => s.activePaneId);
  const setActivePane = useStudio((s) => s.setActivePane);
  const setPaletteOpen = useStudio((s) => s.setPaletteOpen);
  const openSpecial = useStudio((s) => s.openSpecial);
  const moveTabToPane = useStudio((s) => s.moveTabToPane);
  const store = useStudioStoreApi();
  const [dropOver, setDropOver] = useState(false);
  useEffect(() => {
    const reset = () => setDropOver(false);
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, []);

  const activeTab = pane.tabs.find((t) => t.id === pane.activeId) ?? pane.tabs[0] ?? null;
  const active = pane.id === activePaneId;

  return (
    <section
      // Read by ui/shared/keys.ts to decide which pane a key press is for.
      data-pane={active ? "active" : "idle"}
      onPointerDown={() => setActivePane(pane.id)}
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden border border-transparent bg-[var(--st-panel)]",
        active && "border-[var(--st-accent)]/45",
      )}
      style={{ flexBasis: `${pane.size}%`, flexGrow: 0, flexShrink: 0 }}
    >
      <TabStrip paneId={pane.id} paneIndex={paneIndex} canClosePane={canClosePane} />
      <div
        className="relative min-h-0 flex-1 bg-[var(--st-panel)]"
        // Capture phase so a tab drag is handled here before an editor inside the pane (CodeMirror) can treat it as a text drop.
        onDragOverCapture={(e) => {
          if (!isTabDrag(e, store)) return;
          const from = readTabDrag(e, store);
          if (from?.paneId === pane.id) return; // dropping on the tab's own content area is a no-op
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          setDropOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOver(false);
        }}
        onDropCapture={(e) => {
          if (!isTabDrag(e, store)) return;
          const from = readTabDrag(e, store);
          setDropOver(false);
          if (!from || from.paneId === pane.id) return;
          e.preventDefault();
          e.stopPropagation();
          endTabDrag();
          moveTabToPane(from.paneId, from.tabId, pane.id, null);
        }}
      >
        {dropOver && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-20 bg-[var(--st-accent-soft)] shadow-[inset_0_0_0_2px_var(--st-accent)]"
          />
        )}
        {pane.tabs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-[var(--st-fg-muted)]">
            <div className="flex gap-2">
              <StudioTooltip label="Choose a table to open in this empty pane">
                <button
                  onClick={() => setPaletteOpen(true)}
                  className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-[7px] border border-[var(--st-border)] px-3 text-xs text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
                >
                  <TableIcon size={14} />
                  <span>Open table</span>
                </button>
              </StudioTooltip>
              <StudioTooltip label="Create a SQL query tab in this empty pane">
                <button
                  onClick={() => openSpecial("sql", pane.id)}
                  className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-[7px] bg-[var(--st-accent)] px-3 text-xs font-semibold text-white hover:brightness-[1.08]"
                >
                  <SqlIcon size={14} />
                  <span>New SQL</span>
                </button>
              </StudioTooltip>
            </div>
          </div>
        ) : (
          pane.tabs.map((tab) => (
            <div key={tab.id} className={cn("h-full", activeTab?.id !== tab.id && "hidden")}>
              {tabContent(tab)}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
