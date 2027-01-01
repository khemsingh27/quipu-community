"use client";

import { useEffect, type KeyboardEvent } from "react";
import type { ConnectionEngine, ConnectionProfile } from "./model";
import type { PaletteItem } from "./connectionsTypes";

/**
 * Keyboard control of the connections screen: the search box's key handler
 * (arrows, Enter, Tab, Escape) and the window-level ⌘1-⌘9 shortcuts.
 * Returns the handler to put on the search box.
 */
export function usePaletteKeyboard({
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
}: {
  items: PaletteItem[];
  clampedIndex: number;
  query: string;
  dialogOpen: boolean;
  variant: "full" | "overlay";
  onClose?: () => void;
  expandedIds: string[];
  setExpanded: (id: string, expanded: boolean) => void;
  collapseAll: () => void;
  loadDatabases: (connection: ConnectionProfile, force?: boolean) => Promise<void>;
  runItem: (item: PaletteItem) => void;
  setQuery: (query: string) => void;
  setSelectedIndex: (index: number) => void;
  setEngineFilter: (filter: "all" | ConnectionEngine) => void;
}) {
  function onInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const current = items[clampedIndex];
    // Both move from `clampedIndex`, not the raw stored index: collapsing a
    // connection shrinks the list, and stepping from a stale out-of-range
    // index would look like several dead key presses before anything moved.
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex(Math.min(clampedIndex + 1, Math.max(0, items.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex(Math.max(0, clampedIndex - 1));
    } else if (e.key === "ArrowRight" && current?.kind === "connection" && current.connection.engine !== "sqlite") {
      // Only claimed when it would actually expand something — otherwise
      // Right/Left must stay available for moving the caret in the search box.
      if (!expandedIds.includes(current.connection.id)) {
        e.preventDefault();
        setExpanded(current.connection.id, true);
        void loadDatabases(current.connection);
      }
    } else if (e.key === "ArrowLeft" && current) {
      if (current.kind === "connection" && expandedIds.includes(current.connection.id)) {
        e.preventDefault();
        setExpanded(current.connection.id, false);
      } else if (current.kind === "database" || current.kind === "databaseNote") {
        // Jump back up to the parent connection row and collapse it.
        e.preventDefault();
        const parentIndex = items.findIndex((it) => it.kind === "connection" && it.connection.id === current.connection.id);
        if (parentIndex >= 0) setSelectedIndex(parentIndex);
        setExpanded(current.connection.id, false);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (current) runItem(current);
    } else if (e.key === "Tab") {
      e.preventDefault();
      setQuery("> ");
      setSelectedIndex(0);
    } else if (e.key === "Escape") {
      if (query || expandedIds.length > 0) {
        setQuery("");
        setSelectedIndex(0);
        setEngineFilter("all");
        collapseAll();
      } else if (variant === "overlay") {
        onClose?.();
      }
    }
  }

  // ⌘1-⌘9 jump straight to that row and run it — scoped to a window
  // listener (not just the input's onKeyDown) so it works even if the
  // input has lost focus, matching the provided design. Off while a dialog is
  // open on top: opening a connection would throw away what was typed there.
  useEffect(() => {
    if (dialogOpen) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !/^[1-9]$/.test(e.key)) return;
      e.preventDefault();
      const idx = Number(e.key) - 1;
      if (items[idx]) runItem(items[idx]);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, dialogOpen]);

  return onInputKeyDown;
}
