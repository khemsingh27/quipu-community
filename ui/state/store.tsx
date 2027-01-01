"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { storage } from "../shared/storage";

export type TabKind = "table" | "sql" | "er";
export type SplitLayout = "vertical" | "horizontal";

export interface StudioTab {
  id: string;
  kind: TabKind;
  table?: string;
  title?: string;
  pinned?: boolean;
}

export interface StudioPane {
  id: string;
  tabs: StudioTab[];
  activeId: string | null;
  size: number;
}

export interface SqlResult {
  success: boolean;
  statementKind?: "READ" | "MUTATING";
  columns?: string[];
  rows?: Record<string, unknown>[];
  rowsAffected?: number;
  /** Only the first rows came back (a read-only Production connection). */
  truncated?: boolean;
  requiresConfirmation?: boolean;
  message?: string;
  normalizedSql?: string;
}

export interface SqlLogEntry {
  time: string;
  sql: string;
  status: "ok" | "blocked" | "error";
  detail: string;
}

export interface SqlStats {
  runs: number;
  lastRunAt: string | null;
  lastDurationMs: number | null;
  lastRows: number | null;
  lastRowsAffected: number | null;
}

export interface SqlTabState {
  sql: string;
  result: SqlResult | null;
  error: string | null;
  lastMs: number | null;
  log: SqlLogEntry[];
  logOpen: boolean;
  stats: SqlStats;
}

interface ClosedTab {
  tab: StudioTab;
  paneId: string;
  sqlState?: SqlTabState;
}

interface StudioState {
  theme: "dark" | "light";
  density: "comfortable" | "compact";
  splitLayout: SplitLayout;
  panes: StudioPane[];
  activePaneId: string;
  sqlTabs: Record<string, SqlTabState>;
  closedTabs: ClosedTab[];
  paletteOpen: boolean;
  toast: string | null;
  /**
   * A query typed into one table's own SQL panel (ui/table/TableSqlPanel.tsx)
   * that turned out to target a DIFFERENT single table — set right after
   * calling openTable() for that other table, so whichever TableSqlPanel
   * instance is (or is about to be) mounted for it can pick this up, run
   * the query itself, and clear it. Ephemeral hand-off, not real state —
   * excluded from persist()'s partialize below on purpose.
   */
  pendingTableQuery: { table: string; sql: string } | null;
  setPendingTableQuery: (value: { table: string; sql: string } | null) => void;
  /**
   * Tables the user has explicitly clicked through a warning dialog for —
   * "this table has no primary key, editing it risks touching more than
   * one row if any of them are identical; edit it anyway" (ui/table/TableView.tsx).
   * Deliberately NOT persisted: the risk gets re-acknowledged each fresh
   * session rather than silently staying unlocked across app restarts.
   */
  riskAcceptedTables: Set<string>;
  setRiskAccepted: (table: string, accepted: boolean) => void;
  /** Database engine of this connection ("postgres", "mysql", …), set by StudioApp. Decides how names are quoted. Not persisted. */
  engine: string | null;
  setEngine: (engine: string | null) => void;
  /**
   * Rows added (+) or deleted (-) per table since the table list was last
   * loaded. Keeps the sidebar's counts right without counting every table
   * again after each write. Not persisted.
   */
  rowCountChanges: Record<string, number>;
  changeRowCount: (table: string, by: number) => void;
  clearRowCountChanges: () => void;
  toggleTheme: () => void;
  toggleDensity: () => void;
  toggleSplitLayout: () => void;
  setActivePane: (paneId: string) => void;
  splitActivePane: () => void;
  closePane: (paneId: string) => void;
  resizePane: (dividerIndex: number, deltaPx: number, containerPx: number) => void;
  openTable: (name: string, paneId?: string) => void;
  replaceTableName: (oldName: string, newName: string) => void;
  closeTableTabs: (name: string) => void;
  openSpecial: (kind: "sql" | "er", paneId?: string) => string;
  closeTab: (paneId: string, tabId: string) => void;
  duplicateTab: (paneId: string, tabId: string) => void;
  renameTab: (paneId: string, tabId: string, title: string) => void;
  togglePinTab: (paneId: string, tabId: string) => void;
  moveTab: (paneId: string, draggedId: string, targetId: string) => void;
  /** Move a tab to another pane (before `beforeTabId`, or at the end). Closes the source pane if it ends up empty. */
  moveTabToPane: (fromPaneId: string, tabId: string, toPaneId: string, beforeTabId?: string | null) => void;
  /** "Open in split screen": move/copy a tab into the next pane (wraps), or a new pane after the source when there is only one. */
  splitTab: (paneId: string, tabId: string, mode: "move" | "copy") => void;
  reopenClosedTab: (paneId?: string) => void;
  setActive: (paneId: string, tabId: string) => void;
  updateSqlTab: (tabId: string, patch: Partial<SqlTabState>) => void;
  setPaletteOpen: (open: boolean) => void;
  togglePalette: () => void;
  showToast: (text: string) => void;
}

const MAX_CLOSED_TABS = 12;
const MAX_PANES = 3;
const MIN_PANE_SIZE = 14;

let idCounter = 0;

function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

function makeSqlState(sql = ""): SqlTabState {
  return {
    sql,
    result: null,
    error: null,
    lastMs: null,
    log: [],
    logOpen: false,
    stats: { runs: 0, lastRunAt: null, lastDurationMs: null, lastRows: null, lastRowsAffected: null },
  };
}

function initialPane(): StudioPane {
  return { id: "pane_1", tabs: [], activeId: null, size: 100 };
}

function panesOf(s: Pick<StudioState, "panes">): StudioPane[] {
  return s.panes?.length ? s.panes.slice(0, MAX_PANES) : [initialPane()];
}

function activePane(s: StudioState, paneId?: string): StudioPane {
  const panes = panesOf(s);
  return panes.find((p) => p.id === (paneId ?? s.activePaneId)) ?? panes[0];
}

function defaultTabTitle(tab: StudioTab): string {
  if (tab.kind === "sql") return "SQL query";
  if (tab.kind === "er") return "ER diagram";
  return tab.table ?? "Table";
}

function titleForCopy(tab: StudioTab): string {
  return `${tab.title?.trim() || defaultTabTitle(tab)} copy`;
}

/** Point a table tab at the table's new name. A title made from the old name ("orders", "orders copy") follows; a title the user typed stays. */
function withTableRenamed(tab: StudioTab, oldName: string, newName: string): StudioTab {
  if (tab.kind !== "table" || tab.table !== oldName) return tab;
  const rest = tab.title?.startsWith(oldName) ? tab.title.slice(oldName.length) : null;
  const title = rest !== null && /^( copy)*$/.test(rest) ? newName + rest : tab.title;
  return { ...tab, table: newName, title };
}

function normalizePaneSizes(panes: StudioPane[]): StudioPane[] {
  const capped = panes.slice(0, MAX_PANES);
  if (capped.length === 0) return [initialPane()];
  const total = capped.reduce((sum, p) => sum + p.size, 0) || capped.length;
  return capped.map((p) => ({ ...p, size: (p.size / total) * 100 }));
}

/** Take a tab out of a pane; the pane's activeId follows the same neighbour rule as closeTab. */
function withoutTab(pane: StudioPane, tabId: string): StudioPane {
  const idx = pane.tabs.findIndex((t) => t.id === tabId);
  const tabs = pane.tabs.filter((t) => t.id !== tabId);
  let activeId = pane.activeId;
  if (activeId === tabId || (activeId && !tabs.some((t) => t.id === activeId))) {
    activeId = tabs.length ? (tabs[Math.max(0, idx - 1)] ?? tabs[0]).id : null;
  }
  return { ...pane, tabs, activeId };
}

/** Insert a tab before `beforeId` (or append when missing) and make it the pane's active tab. */
function withTabInserted(pane: StudioPane, tab: StudioTab, beforeId?: string | null): StudioPane {
  const at = beforeId ? pane.tabs.findIndex((t) => t.id === beforeId) : -1;
  const tabs = [...pane.tabs];
  tabs.splice(at === -1 ? tabs.length : at, 0, tab);
  return { ...pane, tabs, activeId: tab.id };
}

/** Drop `paneId` when it is empty and other panes remain (same size normalisation as closePane). sqlTabs are never touched. */
function dropPaneIfEmpty(panes: StudioPane[], paneId: string): StudioPane[] {
  const pane = panes.find((p) => p.id === paneId);
  if (!pane || pane.tabs.length > 0 || panes.length <= 1) return panes;
  return normalizePaneSizes(panes.filter((p) => p.id !== paneId));
}

function sanitizeSqlState(tab: SqlTabState): SqlTabState {
  return { ...tab, result: null, error: null, lastMs: null };
}

// ── per-connection store instances ───────────────────────────────────────
// One studio workspace (tabs/panes/theme/…) per open connection, so
// switching between e.g. "UAT" and "Local" never loses either one's state —
// each gets its own zustand store instance (and its own localStorage key)
// rather than sharing one global store. A host that only ever has a single,
// fixed connection (no connections/ layer at all) gets exactly today's
// behavior via SINGLE_CONNECTION_ID, whose persisted key is unchanged from
// before this existed — no migration, no behavior change for that case.
//
// Every existing call site (`useStudio((s) => s.theme)`, etc.) keeps
// working unmodified: `useStudio` now reads through React context instead
// of closing over one fixed store, but its signature is identical.

export const SINGLE_CONNECTION_ID = "__single__";

export function createStudioStore(connectionId: string): StoreApi<StudioState> {
  const persistName = connectionId === SINGLE_CONNECTION_ID ? "iiq-quipu-workspace-v1" : `iiq-quipu-workspace-v1.${connectionId}`;
  // One timer per store: with a shared one, a toast in another workspace would stop this one from hiding.
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  return createStore<StudioState>()(
    persist(
      (set, get) => ({
        theme: "dark",
        density: "comfortable",
        splitLayout: "vertical",
        panes: [initialPane()],
        activePaneId: "pane_1",
        sqlTabs: {},
        closedTabs: [],
        paletteOpen: false,
        toast: null,
        pendingTableQuery: null,
        riskAcceptedTables: new Set(),
        engine: null,
        rowCountChanges: {},

        toggleTheme: () => set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" })),
        toggleDensity: () => set((s) => ({ density: s.density === "compact" ? "comfortable" : "compact" })),
        toggleSplitLayout: () => set((s) => ({ splitLayout: s.splitLayout === "vertical" ? "horizontal" : "vertical" })),

        setActivePane: (paneId) => set((s) => (panesOf(s).some((p) => p.id === paneId) ? { activePaneId: paneId, panes: panesOf(s) } : {})),

        splitActivePane: () =>
          set((s) => {
            const source = activePane(s);
            const activeTab = source.tabs.find((t) => t.id === source.activeId);
            const newPaneId = makeId("pane");
            let newTab: StudioTab | null = null;
            const sqlTabs = { ...s.sqlTabs };
            const currentPanes = panesOf(s);
            if (currentPanes.length >= MAX_PANES) return { panes: currentPanes };

            if (activeTab) {
              const newId = makeId(activeTab.kind);
              newTab = { ...activeTab, id: newId, title: activeTab.kind === "sql" ? titleForCopy(activeTab) : activeTab.title };
              if (newTab.kind === "sql") sqlTabs[newId] = makeSqlState(s.sqlTabs[activeTab.id]?.sql ?? "");
            }

            const insertAt = Math.max(0, currentPanes.findIndex((p) => p.id === source.id)) + 1;
            const evenSize = 100 / (currentPanes.length + 1);
            const panes = [
              ...currentPanes.slice(0, insertAt),
              { id: newPaneId, tabs: newTab ? [newTab] : [], activeId: newTab?.id ?? null, size: evenSize },
              ...currentPanes.slice(insertAt),
            ].map((p) => ({ ...p, size: evenSize }));
            return { panes, activePaneId: newPaneId, sqlTabs };
          }),

        closePane: (paneId) =>
          set((s) => {
            const currentPanes = panesOf(s);
            if (currentPanes.length <= 1) return { panes: currentPanes };
            const idx = currentPanes.findIndex((p) => p.id === paneId);
            if (idx === -1) return {};
            const removed = currentPanes[idx];
            const sqlTabs = { ...s.sqlTabs };
            const closed = removed.tabs.map((tab) => ({
              tab,
              paneId,
              sqlState: tab.kind === "sql" ? sqlTabs[tab.id] : undefined,
            }));
            for (const tab of removed.tabs) if (tab.kind === "sql") delete sqlTabs[tab.id];
            const panes = normalizePaneSizes(currentPanes.filter((p) => p.id !== paneId));
            const activePaneId = s.activePaneId === paneId ? (panes[Math.max(0, idx - 1)] ?? panes[0]).id : s.activePaneId;
            return { panes, activePaneId, sqlTabs, closedTabs: [...closed, ...s.closedTabs].slice(0, MAX_CLOSED_TABS) };
          }),

        resizePane: (dividerIndex, deltaPx, containerPx) =>
          set((s) => {
            const currentPanes = panesOf(s);
            if (!containerPx || dividerIndex < 0 || dividerIndex >= currentPanes.length - 1) return { panes: currentPanes };
            const delta = (deltaPx / containerPx) * 100;
            const panes = currentPanes.map((p) => ({ ...p }));
            const left = panes[dividerIndex];
            const right = panes[dividerIndex + 1];
            const pairTotal = left.size + right.size;
            const nextLeft = Math.min(pairTotal - MIN_PANE_SIZE, Math.max(MIN_PANE_SIZE, left.size + delta));
            left.size = nextLeft;
            right.size = pairTotal - nextLeft;
            return { panes };
          }),

        openTable: (name, paneId) =>
          set((s) => {
            const target = activePane(s, paneId);
            const existing = target.tabs.find((t) => t.kind === "table" && t.table === name);
            const tab = existing ?? { id: makeId("table"), kind: "table" as const, table: name };
            const panes = panesOf(s).map((p) =>
              p.id === target.id
                ? { ...p, tabs: existing ? p.tabs : [...p.tabs, tab], activeId: tab.id }
                : p,
            );
            return { panes, activePaneId: target.id, paletteOpen: false };
          }),

        replaceTableName: (oldName, newName) =>
          set((s) => ({
            panes: panesOf(s).map((pane) => ({
              ...pane,
              tabs: pane.tabs.map((tab) => withTableRenamed(tab, oldName, newName)),
            })),
            closedTabs: s.closedTabs.map((entry) => ({ ...entry, tab: withTableRenamed(entry.tab, oldName, newName) })),
          })),

        closeTableTabs: (name) =>
          set((s) => ({
            panes: panesOf(s).map((pane) => {
              const idx = pane.tabs.findIndex((tab) => tab.kind === "table" && tab.table === name);
              const tabs = pane.tabs.filter((tab) => !(tab.kind === "table" && tab.table === name));
              let activeId = pane.activeId;
              if (pane.activeId && !tabs.some((tab) => tab.id === pane.activeId)) {
                activeId = tabs.length ? (tabs[Math.max(0, idx - 1)] ?? tabs[0]).id : null;
              }
              return { ...pane, tabs, activeId };
            }),
            closedTabs: s.closedTabs.filter((entry) => !(entry.tab.kind === "table" && entry.tab.table === name)),
          })),

        openSpecial: (kind, paneId) => {
          let newTabId = "";
          set((s) => {
            const target = activePane(s, paneId);
            const sqlTabs = { ...s.sqlTabs };
            let tab: StudioTab;
            let tabs = target.tabs;

            if (kind === "sql") {
              const id = makeId("sql");
              tab = { id, kind, title: `SQL query ${Object.keys(sqlTabs).length + 1}` };
              sqlTabs[id] = makeSqlState();
              tabs = [...target.tabs, tab];
            } else {
              const existing = target.tabs.find((t) => t.kind === "er");
              tab = existing ?? { id: makeId("er"), kind };
              tabs = existing ? target.tabs : [...target.tabs, tab];
            }

            newTabId = tab.id;
            return {
              panes: panesOf(s).map((p) => (p.id === target.id ? { ...p, tabs, activeId: tab.id } : p)),
              activePaneId: target.id,
              sqlTabs,
            };
          });
          return newTabId;
        },

        closeTab: (paneId, tabId) =>
          set((s) => {
            const currentPanes = panesOf(s);
            const pane = currentPanes.find((p) => p.id === paneId);
            if (!pane) return {};
            const idx = pane.tabs.findIndex((t) => t.id === tabId);
            if (idx === -1) return {};
            const tab = pane.tabs[idx];
            const tabs = pane.tabs.filter((t) => t.id !== tabId);
            let activeId = pane.activeId;
            if (activeId === tabId) activeId = tabs.length ? (tabs[Math.max(0, idx - 1)] ?? tabs[0]).id : null;
            const sqlTabs = { ...s.sqlTabs };
            const sqlState = tab.kind === "sql" ? sqlTabs[tab.id] : undefined;
            if (tab.kind === "sql") delete sqlTabs[tab.id];
            return {
              panes: currentPanes.map((p) => (p.id === paneId ? { ...p, tabs, activeId } : p)),
              sqlTabs,
              closedTabs: [{ tab, paneId, sqlState }, ...s.closedTabs].slice(0, MAX_CLOSED_TABS),
            };
          }),

        duplicateTab: (paneId, tabId) =>
          set((s) => {
            const currentPanes = panesOf(s);
            const pane = currentPanes.find((p) => p.id === paneId);
            const source = pane?.tabs.find((t) => t.id === tabId);
            if (!pane || !source) return {};
            const duplicate = { ...source, id: makeId(source.kind), title: titleForCopy(source), pinned: false };
            const insertAt = pane.tabs.findIndex((t) => t.id === tabId) + 1;
            const tabs = [...pane.tabs.slice(0, insertAt), duplicate, ...pane.tabs.slice(insertAt)];
            const sqlTabs = { ...s.sqlTabs };
            if (duplicate.kind === "sql") sqlTabs[duplicate.id] = { ...(s.sqlTabs[source.id] ?? makeSqlState()), result: null, error: null, lastMs: null };
            return {
              panes: currentPanes.map((p) => (p.id === paneId ? { ...p, tabs, activeId: duplicate.id } : p)),
              activePaneId: paneId,
              sqlTabs,
            };
          }),

        renameTab: (paneId, tabId, title) =>
          set((s) => ({
            panes: panesOf(s).map((p) =>
              p.id === paneId
                ? { ...p, tabs: p.tabs.map((t) => (t.id === tabId ? { ...t, title: title.trim() || undefined } : t)) }
                : p,
            ),
          })),

        togglePinTab: (paneId, tabId) =>
          set((s) => ({
            panes: panesOf(s).map((p) =>
              p.id === paneId
                ? { ...p, tabs: p.tabs.map((t) => (t.id === tabId ? { ...t, pinned: !t.pinned } : t)) }
                : p,
            ),
          })),

        moveTab: (paneId, draggedId, targetId) =>
          set((s) => {
            const currentPanes = panesOf(s);
            const pane = currentPanes.find((p) => p.id === paneId);
            if (!pane || draggedId === targetId) return {};
            const from = pane.tabs.findIndex((t) => t.id === draggedId);
            const to = pane.tabs.findIndex((t) => t.id === targetId);
            if (from === -1 || to === -1) return {};
            const tabs = [...pane.tabs];
            const [tab] = tabs.splice(from, 1);
            tabs.splice(to, 0, tab);
            return { panes: currentPanes.map((p) => (p.id === paneId ? { ...p, tabs } : p)) };
          }),

        moveTabToPane: (fromPaneId, tabId, toPaneId, beforeTabId) =>
          set((s) => {
            if (fromPaneId === toPaneId) return {};
            const currentPanes = panesOf(s);
            const from = currentPanes.find((p) => p.id === fromPaneId);
            const to = currentPanes.find((p) => p.id === toPaneId);
            const tab = from?.tabs.find((t) => t.id === tabId);
            if (!from || !to || !tab) return {};
            const moved = currentPanes.map((p) =>
              p.id === fromPaneId ? withoutTab(p, tabId) : p.id === toPaneId ? withTabInserted(p, tab, beforeTabId) : p,
            );
            return { panes: dropPaneIfEmpty(moved, fromPaneId), activePaneId: toPaneId };
          }),

        splitTab: (paneId, tabId, mode) =>
          set((s) => {
            const currentPanes = panesOf(s);
            const srcIdx = currentPanes.findIndex((p) => p.id === paneId);
            const source = currentPanes[srcIdx];
            const tab = source?.tabs.find((t) => t.id === tabId);
            if (!source || !tab) return {};

            let panes = currentPanes;
            let targetId: string;
            if (currentPanes.length > 1) {
              targetId = currentPanes[(srcIdx + 1) % currentPanes.length].id;
            } else {
              if (mode === "move" && source.tabs.length <= 1) return {};
              if (currentPanes.length >= MAX_PANES) return {};
              targetId = makeId("pane");
              const evenSize = 100 / (currentPanes.length + 1);
              panes = [
                ...currentPanes.slice(0, srcIdx + 1),
                { id: targetId, tabs: [], activeId: null, size: evenSize },
                ...currentPanes.slice(srcIdx + 1),
              ].map((p) => ({ ...p, size: evenSize }));
            }

            const sqlTabs = { ...s.sqlTabs };
            let placed = tab;
            if (mode === "copy") {
              placed = { ...tab, id: makeId(tab.kind), pinned: false, title: tab.kind === "sql" ? titleForCopy(tab) : tab.title };
              if (placed.kind === "sql") sqlTabs[placed.id] = { ...(s.sqlTabs[tab.id] ?? makeSqlState()), result: null, error: null, lastMs: null };
            }

            const next = panes.map((p) => {
              if (p.id === targetId) return withTabInserted(p, placed);
              if (mode === "move" && p.id === paneId) return withoutTab(p, tabId);
              return p;
            });
            return { panes: mode === "move" ? dropPaneIfEmpty(next, paneId) : next, activePaneId: targetId, sqlTabs };
          }),

        reopenClosedTab: (paneId) =>
          set((s) => {
            const closed = s.closedTabs[0];
            if (!closed) return {};
            const target = activePane(s, paneId ?? closed.paneId);
            const tab = { ...closed.tab };
            const sqlTabs = { ...s.sqlTabs };
            if (tab.kind === "sql") sqlTabs[tab.id] = closed.sqlState ?? makeSqlState();
            return {
              panes: panesOf(s).map((p) => (p.id === target.id ? { ...p, tabs: [...p.tabs, tab], activeId: tab.id } : p)),
              activePaneId: target.id,
              sqlTabs,
              closedTabs: s.closedTabs.slice(1),
            };
          }),

        setActive: (paneId, tabId) =>
          set((s) => ({
            panes: panesOf(s).map((p) => (p.id === paneId && p.tabs.some((t) => t.id === tabId) ? { ...p, activeId: tabId } : p)),
            activePaneId: paneId,
          })),

        updateSqlTab: (tabId, patch) => set((s) => ({ sqlTabs: { ...s.sqlTabs, [tabId]: { ...(s.sqlTabs[tabId] ?? makeSqlState()), ...patch } } })),
        setPendingTableQuery: (value) => set({ pendingTableQuery: value }),
        setRiskAccepted: (table, accepted) =>
          set((s) => {
            const next = new Set(s.riskAcceptedTables);
            if (accepted) next.add(table);
            else next.delete(table);
            return { riskAcceptedTables: next };
          }),
        setEngine: (engine) => set({ engine }),
        changeRowCount: (table, by) =>
          set((s) => ({ rowCountChanges: { ...s.rowCountChanges, [table]: (s.rowCountChanges[table] ?? 0) + by } })),
        clearRowCountChanges: () => set({ rowCountChanges: {} }),
        setPaletteOpen: (open) => set({ paletteOpen: open }),
        togglePalette: () => set((s) => ({ paletteOpen: !s.paletteOpen })),

        showToast: (text) => {
          set({ toast: text });
          if (toastTimer) clearTimeout(toastTimer);
          toastTimer = setTimeout(() => set({ toast: null }), 2300);
        },
      }),
      {
        name: persistName,
        storage: createJSONStorage(storage),
        partialize: (s) => ({
          theme: s.theme,
          density: s.density,
          splitLayout: s.splitLayout,
          panes: panesOf(s),
          activePaneId: s.activePaneId,
          sqlTabs: Object.fromEntries(Object.entries(s.sqlTabs).map(([id, tab]) => [id, sanitizeSqlState(tab)])),
          closedTabs: s.closedTabs.map((entry) => ({
            ...entry,
            sqlState: entry.sqlState ? sanitizeSqlState(entry.sqlState) : undefined,
          })),
        }),
        merge: (persisted, current) => {
          const p = persisted as Partial<StudioState> | undefined;
          const panes = normalizePaneSizes(p?.panes?.length ? p.panes : current.panes);
          const activePaneId = panes.some((pane) => pane.id === p?.activePaneId) ? p!.activePaneId! : panes[0].id;
          return { ...current, ...p, panes, activePaneId, paletteOpen: false, toast: null };
        },
      },
    ),
  );
}

const storeCache = new Map<string, StoreApi<StudioState>>();

function getOrCreateStore(connectionId: string): StoreApi<StudioState> {
  let store = storeCache.get(connectionId);
  if (!store) {
    store = createStudioStore(connectionId);
    storeCache.set(connectionId, store);
  }
  return store;
}

const StudioStoreContext = createContext<StoreApi<StudioState> | null>(null);

/**
 * Scopes every `useStudio()` call beneath it to one connection's own tabs/
 * panes/theme — mount one of these per open connection (see
 * ui/connections/ConnectionWorkspaces.tsx) so switching connections never loses either
 * one's state. `Studio.tsx` always provides one, including in the legacy
 * single-connection case (with `SINGLE_CONNECTION_ID`), so no other file
 * needs to know this exists.
 */
export function StudioStoreProvider({ connectionId, children }: { connectionId: string; children: ReactNode }) {
  const store = useMemo(() => getOrCreateStore(connectionId), [connectionId]);
  return <StudioStoreContext.Provider value={store}>{children}</StudioStoreContext.Provider>;
}

export function useStudio<T>(selector: (state: StudioState) => T): T {
  const store = useContext(StudioStoreContext);
  if (!store) {
    throw new Error("useStudio must be used within <StudioStoreProvider> (Studio.tsx provides this automatically)");
  }
  return useStore(store, selector);
}

/** The raw store instance (not a selector hook) — for the rare case a component needs to read state imperatively right after an action, e.g. to find the tab an openSpecial() call just created. */
export function useStudioStoreApi(): StoreApi<StudioState> {
  const store = useContext(StudioStoreContext);
  if (!store) {
    throw new Error("useStudioStoreApi must be used within <StudioStoreProvider> (Studio.tsx provides this automatically)");
  }
  return store;
}
