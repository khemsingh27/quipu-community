"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { downloadFile } from "../api/download";
import { latestOnly } from "../api/latest";
import { useStudioFetch } from "../api/transport";
import { useConnectionsUI } from "./connectionsStore";
import { useConnectionWorkspaces } from "./connectionWorkspaceStore";
import type { DatabasesResponse, RowMenuState } from "./connectionsTypes";
import { defaultDatabaseOf } from "./connectionList";
import type { ConnectionProfile } from "./model";

// Module level: a database can still be opening after this screen closed.
const startOpening = latestOnly();

/**
 * What the connections screen does to a connection through the API: open one
 * of its databases, list its databases, download a backup, delete it. Failures
 * are shown with `showToast`.
 *
 * `onOpened` and `onClose` are the screen's own callbacks. When a second
 * database is picked before the first one is open, the last pick is the one
 * shown: the other is passed to `onOpened` with `inBackground`. `refetch` reloads
 * the saved connections list after a delete. `setRowMenu` closes the row menu
 * when a backup starts.
 */
export function useConnectionActions({
  onOpened,
  onClose,
  refetch,
  showToast,
  setRowMenu,
}: {
  onOpened: (connection: ConnectionProfile, database: string, inBackground?: boolean) => void;
  onClose?: () => void;
  refetch: () => Promise<void>;
  showToast: (msg: string, ms?: number) => void;
  setRowMenu: Dispatch<SetStateAction<RowMenuState>>;
}) {
  const studioFetch = useStudioFetch();
  const setPendingId = useConnectionsUI((s) => s.setPendingId);
  const setDatabases = useConnectionsUI((s) => s.setDatabases);
  const closeConnectionTabs = useConnectionWorkspaces((s) => s.closeConnection);
  const [deleteTarget, setDeleteTarget] = useState<ConnectionProfile | null>(null);

  /** Opens ONE database on a connection as its own workspace tab. */
  async function openDatabase(connection: ConnectionProfile, database: string) {
    const isNewest = startOpening();
    setPendingId(connection.id);
    try {
      const res = await studioFetch(
        `/connections/${encodeURIComponent(connection.id)}/activate?database=${encodeURIComponent(database)}`,
        { method: "POST" },
      );
      const body = await res.json();
      if (!body.success) throw new Error(body.message ?? "Could not open this database");
      onOpened(connection, database, !isNewest());
      if (isNewest()) onClose?.();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      if (isNewest()) setPendingId(null);
    }
  }

  /**
   * Loads a connection's databases each time it's expanded (and on demand
   * for a retry), so ones added or dropped elsewhere show up. The names from
   * last time stay on screen while it loads. Listing needs the connection live, which the
   * server handles — and undoes again if nothing else was using it, so
   * merely browsing doesn't leave pools and SSH tunnels open.
   */
  async function loadDatabases(connection: ConnectionProfile, force = false) {
    if (connection.engine === "sqlite") return;
    const existing = useConnectionsUI.getState().databases[connection.id];
    if (!force && existing?.loading) return;
    setDatabases(connection.id, { ...existing, loading: true, error: undefined });
    try {
      const res = await studioFetch(`/connections/${encodeURIComponent(connection.id)}/databases`);
      const body = (await res.json()) as DatabasesResponse;
      if (!body.success) throw new Error(body.message ?? "Could not list databases");
      setDatabases(connection.id, { loading: false, names: body.databases ?? [], current: body.current });
    } catch (err) {
      setDatabases(connection.id, { loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  async function backup(connection: ConnectionProfile, database?: string) {
    setRowMenu(null);
    const target = database ?? defaultDatabaseOf(connection);
    // Stays until the file is ready: a large database takes minutes.
    showToast(`Backing up “${target}”…`, 60 * 60_000);
    const saved = await downloadFile(
      studioFetch,
      `/connections/${encodeURIComponent(connection.id)}/backup?database=${encodeURIComponent(target)}`,
    );
    if (saved.ok) showToast(`Backup saved as ${saved.fileName}`);
    else showToast(saved.message, 10_000);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setPendingId(deleteTarget.id);
    try {
      const res = await studioFetch(`/connections/${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE" });
      const body = await res.json().catch(() => ({ success: false }));
      // Only discard the tabs if the connection really is gone — closing
      // them on a failed delete would strand workspaces for a profile that
      // still exists and still works.
      if (!body.success) throw new Error(body.message ?? "Could not delete this connection");
      closeConnectionTabs(deleteTarget.id);
      setDeleteTarget(null);
      void refetch();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingId(null);
    }
  }

  return { openDatabase, loadDatabases, backup, deleteTarget, setDeleteTarget, confirmDelete };
}
