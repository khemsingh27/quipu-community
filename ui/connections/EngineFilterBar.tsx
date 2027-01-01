"use client";

import { PlusIcon } from "../shared/icons";
import { cn } from "../shared/cn";
import { hexA } from "../shared/color";
import type { ConnectionEngine } from "./model";
import { ENGINE_BADGE, ENGINE_FILTERS } from "./connectionList";

// The row between the search box and the list: the section label, the engine
// filter pills and the "New connection" button.

export function EngineFilterBar({
  sectionLabel,
  engineFilter,
  connectionCount,
  setEngineFilter,
  setSelectedIndex,
  onNewConnection,
}: {
  sectionLabel: string;
  engineFilter: "all" | ConnectionEngine;
  connectionCount: number;
  setEngineFilter: (filter: "all" | ConnectionEngine) => void;
  setSelectedIndex: (index: number) => void;
  onNewConnection: () => void;
}) {
  return (
    <div className="mb-3 flex shrink-0 items-center gap-2 px-1">
      <span className="st-mono shrink-0 text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--st-fg-faint)]">{sectionLabel}</span>
      <span className="h-px flex-1 bg-[var(--st-border)]" />
      {ENGINE_FILTERS.map((f) => {
        const on = engineFilter === f.id;
        const color = f.id === "all" ? "var(--st-accent)" : ENGINE_BADGE[f.id].color;
        return (
          <button
            key={f.id}
            type="button"
            onClick={() => {
              setEngineFilter(f.id);
              setSelectedIndex(0);
            }}
            style={on ? { background: f.id === "all" ? "var(--st-accent-soft)" : hexA(ENGINE_BADGE[f.id].color, 0.16), borderColor: hexA(f.id === "all" ? "#5b6cff" : ENGINE_BADGE[f.id].color, 0.4), color } : undefined}
            className={cn(
              "h-[23px] shrink-0 cursor-pointer rounded-md border px-2.5 text-[10.5px] font-semibold transition-colors",
              !on && "border-[var(--st-border)] text-[var(--st-fg-muted)] hover:text-[var(--st-fg)]",
            )}
          >
            {f.label}
          </button>
        );
      })}
      {/* The filter row is the one piece of chrome that is always on
          screen, so creating a connection hangs off it. The empty-state
          button below only exists while there is nothing saved, and the
          palette command (Tab) is keyboard-only — without this there is no
          visible way in once you have your first connection. */}
      {connectionCount > 0 && (
        <>
          <span className="mx-0.5 h-[15px] w-px shrink-0 bg-[var(--st-border)]" />
          <button
            type="button"
            onClick={onNewConnection}
            className="inline-flex h-[23px] shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--st-accent)] px-2 text-[10.5px] font-semibold text-white transition-[filter] hover:brightness-[1.08]"
          >
            <PlusIcon size={11} />
            New connection
          </button>
        </>
      )}
    </div>
  );
}
