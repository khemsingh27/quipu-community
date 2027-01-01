"use client";

import { create } from "zustand";

// Ephemeral UI-only state for the connections screen — deliberately a
// separate, non-persisted store from ./store.ts. That store's `persist`
// middleware writes its entire tree to localStorage; connection state
// (least of all secrets, which never reach here anyway — see
// ConnectionForm.tsx) must never end up there. Whether a connection is
// actually active is inferred server-side from the /models response, not
// tracked here at all.

/** One connection's expandable list of databases, as fetched from GET /connections/:id/databases. */
export interface DatabaseListState {
  loading: boolean;
  error?: string;
  names?: string[];
  /** The database the connection profile itself points at — shown as its default. */
  current?: string;
}

export type WriteState = "locked" | "allowed" | undefined;

interface ConnectionsUIState {
  /** Overlay shown over an already-active session to switch connections (see TopBar.tsx). */
  overlayOpen: boolean;
  formOpen: boolean;
  editingId: string | null;
  pendingId: string | null;
  /**
   * Which connections are expanded to show their databases, and what that
   * listing returned — kept HERE rather than in ConnectionsView's own
   * useState because the overlay variant is conditionally mounted
   * (ConnectionWorkspaces.tsx unmounts it on close), which would otherwise
   * throw away both the expansion and its fetched list every time the user
   * closes and reopens it. Non-persisted like everything else in this store.
   */
  expandedIds: string[];
  databases: Record<string, DatabaseListState>;
  /** Per connection: "locked" or "allowed" for a Production one, undefined for the rest. The server decides; this is what it last said. */
  writes: Record<string, WriteState>;
  setWrites: (connectionId: string, writes: WriteState) => void;
  /** Docker suggestions the user has dismissed this session — not persisted, so they resurface next launch if still undetected/unadded. */
  dismissedDockerIds: string[];
  dismissDocker: (containerId: string) => void;
  openOverlay: () => void;
  closeOverlay: () => void;
  openCreateForm: () => void;
  openEditForm: (id: string) => void;
  closeForm: () => void;
  setPendingId: (id: string | null) => void;
  toggleExpanded: (id: string) => void;
  setExpanded: (id: string, expanded: boolean) => void;
  collapseAll: () => void;
  setDatabases: (id: string, state: DatabaseListState) => void;
}

export const useConnectionsUI = create<ConnectionsUIState>((set) => ({
  overlayOpen: false,
  formOpen: false,
  editingId: null,
  pendingId: null,
  expandedIds: [],
  databases: {},
  writes: {},
  setWrites: (connectionId, writes) => set((s) => (s.writes[connectionId] === writes ? {} : { writes: { ...s.writes, [connectionId]: writes } })),
  dismissedDockerIds: [],
  dismissDocker: (containerId) => set((s) => ({ dismissedDockerIds: [...s.dismissedDockerIds, containerId] })),
  openOverlay: () => set({ overlayOpen: true }),
  closeOverlay: () => set({ overlayOpen: false }),
  openCreateForm: () => set({ formOpen: true, editingId: null }),
  openEditForm: (id) => set({ formOpen: true, editingId: id }),
  closeForm: () => set({ formOpen: false, editingId: null }),
  setPendingId: (id) => set({ pendingId: id }),
  toggleExpanded: (id) =>
    set((s) => ({ expandedIds: s.expandedIds.includes(id) ? s.expandedIds.filter((x) => x !== id) : [...s.expandedIds, id] })),
  setExpanded: (id, expanded) =>
    set((s) => {
      const has = s.expandedIds.includes(id);
      if (has === expanded) return {};
      return { expandedIds: expanded ? [...s.expandedIds, id] : s.expandedIds.filter((x) => x !== id) };
    }),
  collapseAll: () => set({ expandedIds: [] }),
  setDatabases: (id, state) => set((s) => ({ databases: { ...s.databases, [id]: state } })),
}));
