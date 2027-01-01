"use client";

import { useMemo, useRef, useState } from "react";
import { useStudioApi, useStudioConfig } from "../api/transport";
import { useConnectionsUI } from "./connectionsStore";
import { databasePath, useConnectionWorkspaces } from "./connectionWorkspaceStore";
import { ConnectionForm } from "./ConnectionForm";
import { DatabaseCreateDialog } from "./DatabaseCreateDialog";
import { DatabaseImportDialog } from "./DatabaseImportDialog";
import { StudioConfirm } from "../shared/ui";
import type { ConnectionEngine, ConnectionProfile } from "./model";
import type { ConnectionsResponse, PaletteItem } from "./connectionsTypes";
import { sqliteDatabaseName } from "./connectionList";
import { buildPaletteItems, rowKey } from "./paletteItems";
import { useToastMessage } from "./useToastMessage";
import { useDockerSuggestions } from "./useDockerSuggestions";
import { useRowMenu } from "./useRowMenu";
import { useConnectionActions } from "./useConnectionActions";
import { usePaletteKeyboard } from "./usePaletteKeyboard";
import { PaletteSearchBox } from "./PaletteSearchBox";
import { DockerSuggestions } from "./DockerSuggestions";
import { EngineFilterBar } from "./EngineFilterBar";
import { PaletteList } from "./PaletteList";
import { ConnectionRow } from "./ConnectionRow";
import { DatabaseRow } from "./DatabaseRow";
import { CommandRow } from "./CommandRow";
import { ConnectionRowMenu } from "./ConnectionRowMenu";
import { WelcomeScreen } from "./WelcomeScreen";
import { ConnectionsOverlay } from "./ConnectionsOverlay";

// The pre-studio "front door" — a single command-palette-style search box
// (per the provided design) rather than a plain list: one input searches
// connections AND (prefixed with ">") runs quick commands, sections group
// by whatever filter is active, arrow keys + Enter + ⌘1-9 drive it without
// touching the mouse. Two renders share the same palette body:
//  - "full": the actual welcome screen (nothing open yet) — centered,
//    full-screen, with the brand mark up top and a keyboard-hint footer.
//    None of TopBar.tsx's chrome (theme toggle, brand, palette) is mounted
//    at this point in ui/shell/StudioApp.tsx, so this screen carries its own
//    theme toggle (passed in as props — see the note on that below).
//  - "overlay": a compact modal from TopBar.tsx to open another connection
//    alongside one already open.
//
// What the rows show comes from the real API: `environment` (Production,
// Staging or Local, declared by the user) is rendered as a pill,
// ConnectionProfile.engine drives the engine filter pills,
// ConnectionProfile.updatedAt drives the relative-time stamp, and the
// "session open" dot comes from ui/connections/connectionWorkspaceStore.ts.
// The API reports neither live SSH reachability nor a "last opened" time, so
// the rows show neither. The only commands are New connection and Toggle theme.
//
// This file holds the screen's state and wires the parts together. The rows,
// the list, the two layouts and the context menu are the components next to
// it; the keyboard handling, the Docker suggestions, the toast, the row menu
// state and the calls to the connections API are the use*.ts hooks.

export function ConnectionsView({
  variant = "full",
  reason,
  onOpened,
  onClose,
  theme,
  onToggleTheme,
  version,
}: {
  variant?: "full" | "overlay";
  reason?: string;
  /** Called with the connection and the chosen database once it's confirmed live server-side — add/focus a tab, or (legacy single-connection mode) just refetch in place. `inBackground`: another database was picked since, so add the tab without showing it. */
  onOpened: (connection: ConnectionProfile, database: string, inBackground?: boolean) => void;
  onClose?: () => void;
  /**
   * Theme toggle for this screen — passed in, not read via `useStudio`,
   * because this component is mounted in two structurally different trees:
   * inside a per-connection <StudioStoreProvider> (ui/shell/StudioApp.tsx's
   * noActiveConnection branch, legacy single-connection mode) AND
   * completely outside any store provider (ui/connections/ConnectionWorkspaces.tsx's
   * zero-open-tabs branch, multi-connection mode — there's no connectionId
   * to scope a store to yet). Calling `useStudio` directly here would
   * throw in the second case. Both callers supply their own theme source;
   * if neither is given, the toggle command/control just doesn't render.
   */
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  version?: string;
}) {
  const { data, loading, error, refetch } = useStudioApi<ConnectionsResponse>("/connections");
  const { endpoint } = useStudioConfig();
  const { toast, showToast } = useToastMessage();
  const { dockerSuggestions, addingDockerId, addDockerSuggestion, dismissDocker } = useDockerSuggestions({ refetch, showToast });
  const formOpen = useConnectionsUI((s) => s.formOpen);
  const editingId = useConnectionsUI((s) => s.editingId);
  const openCreateForm = useConnectionsUI((s) => s.openCreateForm);
  const openEditForm = useConnectionsUI((s) => s.openEditForm);
  const closeForm = useConnectionsUI((s) => s.closeForm);
  const pendingId = useConnectionsUI((s) => s.pendingId);
  const expandedIds = useConnectionsUI((s) => s.expandedIds);
  const databases = useConnectionsUI((s) => s.databases);
  const setExpanded = useConnectionsUI((s) => s.setExpanded);
  const collapseAll = useConnectionsUI((s) => s.collapseAll);
  const setDatabases = useConnectionsUI((s) => s.setDatabases);
  const openTabs = useConnectionWorkspaces((s) => s.open);
  const activeTabKey = useConnectionWorkspaces((s) => s.activeKey);
  const refreshConnection = useConnectionWorkspaces((s) => s.refreshConnection);
  const dialogOpenRef = useRef(false);

  const { rowMenu, setRowMenu } = useRowMenu();
  const { openDatabase, loadDatabases, backup, deleteTarget, setDeleteTarget, confirmDelete } = useConnectionActions({
    onOpened,
    // A form or dialog opened while the database was still opening would close with the screen.
    onClose: () => {
      if (!dialogOpenRef.current) onClose?.();
    },
    refetch,
    showToast,
    setRowMenu,
  });
  const [createTarget, setCreateTarget] = useState<ConnectionProfile | null>(null);
  const [importTarget, setImportTarget] = useState<{ connection: ConnectionProfile; database: string } | null>(null);
  const dialogOpen = formOpen || !!createTarget || !!importTarget || !!deleteTarget;
  dialogOpenRef.current = dialogOpen;
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [engineFilter, setEngineFilter] = useState<"all" | ConnectionEngine>("all");

  const connections = data?.connections ?? [];
  const editing = editingId ? connections.find((c) => c.id === editingId) ?? null : null;
  const cmdMode = query.trimStart().startsWith(">");

  const { sectionLabel, items } = useMemo(
    () => buildPaletteItems({ cmdMode, query, engineFilter, connections, onToggleTheme, theme, expandedIds, databases }),
    [cmdMode, query, engineFilter, connections, onToggleTheme, theme, expandedIds, databases],
  );

  const clampedIndex = items.length === 0 ? 0 : Math.min(selectedIndex, items.length - 1);

  /** Makes a connection's open tabs, or only the one for `database`, load their tables and rows again. */
  function reloadTabs(connectionId: string, database?: string) {
    for (const tab of useConnectionWorkspaces.getState().open) {
      if (tab.connectionId !== connectionId || (database !== undefined && tab.database !== database)) continue;
      // The event ui/api/schemaEvents.ts listens for.
      window.dispatchEvent(new CustomEvent("iiq-quipu-schema-changed", { detail: { endpoint: endpoint + databasePath(tab) } }));
    }
  }

  function toggleConnection(connection: ConnectionProfile) {
    // SQLite is a single file, not a server — there is nothing to expand,
    // so its row opens directly.
    if (connection.engine === "sqlite") {
      void openDatabase(connection, sqliteDatabaseName(connection));
      return;
    }
    const willExpand = !expandedIds.includes(connection.id);
    setExpanded(connection.id, willExpand);
    if (willExpand) void loadDatabases(connection);
  }

  function runItem(item: PaletteItem) {
    if (item.kind === "command") {
      if (item.id === "new") openCreateForm();
      else if (item.id === "theme") onToggleTheme?.();
      setQuery("");
      return;
    }
    if (item.kind === "databaseNote") {
      void loadDatabases(item.connection, true);
      return;
    }
    if (item.kind === "database") {
      void openDatabase(item.connection, item.database);
      return;
    }
    toggleConnection(item.connection);
  }

  const onInputKeyDown = usePaletteKeyboard({
    items,
    clampedIndex,
    query,
    dialogOpen,
    variant,
    onClose,
    expandedIds,
    setExpanded,
    collapseAll,
    loadDatabases,
    runItem,
    setQuery,
    setSelectedIndex,
    setEngineFilter,
  });

  function renderRow(item: PaletteItem, index: number) {
    const selected = index === clampedIndex;
    const key = rowKey(item);

    if (item.kind === "database" || item.kind === "databaseNote") {
      return (
        <DatabaseRow
          key={key}
          item={item}
          index={index}
          selected={selected}
          openTabs={openTabs}
          activeTabKey={activeTabKey}
          onHover={setSelectedIndex}
          onRun={runItem}
          setRowMenu={setRowMenu}
        />
      );
    }

    if (item.kind === "command") {
      return <CommandRow key={key} item={item} index={index} selected={selected} theme={theme} onHover={setSelectedIndex} onRun={runItem} />;
    }

    return (
      <ConnectionRow
        key={key}
        item={item}
        index={index}
        selected={selected}
        openTabs={openTabs}
        activeTabKey={activeTabKey}
        expandedIds={expandedIds}
        pendingId={pendingId}
        rowMenu={rowMenu}
        setRowMenu={setRowMenu}
        onHover={setSelectedIndex}
        onRun={runItem}
        onToggle={toggleConnection}
      />
    );
  }

  const paletteBody = (
    <>
      <PaletteSearchBox
        query={query}
        cmdMode={cmdMode}
        items={items}
        connectionCount={connections.length}
        dialogOpen={dialogOpen}
        setQuery={setQuery}
        setSelectedIndex={setSelectedIndex}
        onKeyDown={onInputKeyDown}
      />

      {!cmdMode && dockerSuggestions.length > 0 && (
        <DockerSuggestions suggestions={dockerSuggestions} addingDockerId={addingDockerId} onAdd={addDockerSuggestion} onDismiss={dismissDocker} />
      )}

      {!cmdMode && (
        <EngineFilterBar
          sectionLabel={sectionLabel}
          engineFilter={engineFilter}
          connectionCount={connections.length}
          setEngineFilter={setEngineFilter}
          setSelectedIndex={setSelectedIndex}
          onNewConnection={openCreateForm}
        />
      )}

      <PaletteList
        cmdMode={cmdMode}
        loading={loading}
        data={data}
        error={error}
        connections={connections}
        items={items}
        clampedIndex={clampedIndex}
        query={query}
        engineFilter={engineFilter}
        onNewConnection={openCreateForm}
      >
        {items.map((item, i) => renderRow(item, i))}
      </PaletteList>
    </>
  );

  const toastEl = toast && (
    <div className="fixed bottom-[22px] left-1/2 z-[60] -translate-x-1/2 rounded-[11px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] px-4 py-2.5 text-[12.5px] text-[var(--st-fg)] shadow-[var(--st-modal-shadow)]">
      {toast}
    </div>
  );

  const forms = (
    <>
      {formOpen && (
        <ConnectionForm
          connection={editing}
          onCancel={closeForm}
          onSaved={(saved) => {
            closeForm();
            void refetch();
            // The edited connection may now point at a different server, so
            // its cached database list is no longer trustworthy — drop it and
            // refetch if the user still has the row expanded.
            if (saved?.id) {
              setDatabases(saved.id, { loading: false });
              if (expandedIds.includes(saved.id)) void loadDatabases(saved, true);
              refreshConnection(saved);
              reloadTabs(saved.id);
            }
          }}
        />
      )}
      <StudioConfirm
        open={!!deleteTarget}
        title={`Delete "${deleteTarget?.name}"?`}
        message="This removes the saved connection and its stored credentials. This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        busy={pendingId === deleteTarget?.id}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
      {createTarget && (
        <DatabaseCreateDialog
          connection={createTarget}
          onClose={() => setCreateTarget(null)}
          onCreated={(name) => {
            const connection = createTarget;
            setCreateTarget(null);
            showToast(`Created database “${name}”`);
            // Show it straight away in the expanded list rather than making
            // the user collapse and reopen to find what they just created.
            setExpanded(connection.id, true);
            void loadDatabases(connection, true);
          }}
        />
      )}
      {importTarget && (
        <DatabaseImportDialog
          connection={importTarget.connection}
          database={importTarget.database}
          onClose={() => setImportTarget(null)}
          onImported={() => {
            showToast(`Imported into “${importTarget.database}”`);
            reloadTabs(importTarget.connection.id, importTarget.database);
          }}
        />
      )}
      {rowMenu && (
        <ConnectionRowMenu
          rowMenu={rowMenu}
          setRowMenu={setRowMenu}
          openDatabase={openDatabase}
          openEditForm={openEditForm}
          backup={backup}
          setImportTarget={setImportTarget}
          setCreateTarget={setCreateTarget}
          setDeleteTarget={setDeleteTarget}
        />
      )}
    </>
  );

  if (variant === "overlay") {
    return (
      <>
        <ConnectionsOverlay reason={reason} onClose={onClose}>
          {paletteBody}
        </ConnectionsOverlay>
        {forms}
        {toastEl}
      </>
    );
  }

  return (
    <>
      <WelcomeScreen reason={reason} version={version} theme={theme} onToggleTheme={onToggleTheme}>
        {paletteBody}
      </WelcomeScreen>
      {forms}
      {toastEl}
    </>
  );
}
