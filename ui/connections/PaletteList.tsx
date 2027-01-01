"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { PlusIcon, SearchIcon } from "../shared/icons";
import { StudioError as ErrorNote, StudioLoading } from "../shared/ui";
import { ENGINE_LABELS, type ConnectionEngine, type ConnectionProfile } from "./model";
import type { ConnectionsResponse, PaletteItem } from "./connectionsTypes";

// The scrollable list under the filter row. It shows the loading state, the
// error, the empty message, or its children (the rows). The rows are passed in
// so each row type keeps its own component.

export function PaletteList({
  cmdMode,
  loading,
  data,
  error,
  connections,
  items,
  clampedIndex,
  query,
  engineFilter,
  onNewConnection,
  children,
}: {
  cmdMode: boolean;
  loading: boolean;
  data: ConnectionsResponse | null;
  error: string | null;
  connections: ConnectionProfile[];
  items: PaletteItem[];
  clampedIndex: number;
  query: string;
  engineFilter: "all" | ConnectionEngine;
  onNewConnection: () => void;
  children: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the keyboard cursor visible: expanding a connection with a long
  // database list makes the list scrollable, and arrow-key selection would
  // otherwise walk off-screen invisibly.
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [clampedIndex, items.length]);

  return (
    <div ref={listRef} role="listbox" aria-label={cmdMode ? "Commands" : "Connections"} className="min-h-0 flex-1 overflow-y-auto pb-1">
      {loading && !data ? (
        <StudioLoading />
      ) : error && !connections.length ? (
        <ErrorNote msg={data?.message ?? error} />
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
          <span className="text-[var(--st-fg-faint)]">
            <SearchIcon size={30} />
          </span>
          <p className="text-[13px] text-[var(--st-fg-muted)]">
            {cmdMode
              ? "No command matches"
              : connections.length === 0
                ? "No saved connections yet"
                : query.trim()
                  ? `No connections match “${query.trim()}”`
                  : `No ${engineFilter === "all" ? "" : ENGINE_LABELS[engineFilter] + " "}connections`}
          </p>
          {!cmdMode && connections.length === 0 && (
            <button
              type="button"
              onClick={onNewConnection}
              className="mt-1 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--st-accent)] px-3 text-[12px] font-semibold text-white hover:brightness-[1.08]"
            >
              <PlusIcon size={12} />
              New connection
            </button>
          )}
        </div>
      ) : (
        children
      )}
    </div>
  );
}
