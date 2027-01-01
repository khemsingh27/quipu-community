"use client";

import { useRef, useState } from "react";
import { useStudio } from "../state/store";
import { SearchIcon, TableIcon } from "../shared/icons";
import { useBackdropClose, useEscapeToClose } from "../shared/ui";
import type { ModelSummary } from "./Sidebar";

// ⌘K command palette, per the reference design: blurred backdrop at 14vh,
// a 520px panel with a 15px search input and an `esc` kbd hint, and
// accent-soft hover rows showing each table's row count.

export function Palette({ models }: { models: ModelSummary[] }) {
  const [q, setQ] = useState("");
  const activePaneId = useStudio((s) => s.activePaneId);
  const openTable = useStudio((s) => s.openTable);
  const setPaletteOpen = useStudio((s) => s.setPaletteOpen);

  const rootRef = useRef<HTMLDivElement>(null);
  const close = () => setPaletteOpen(false);
  const backdrop = useBackdropClose(close);
  useEscapeToClose(true, rootRef, close);

  const filtered = models.filter((m) => m.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[14vh] backdrop-blur-[2px]"
      {...backdrop}
    >
      <div
        className="w-[520px] max-w-[92vw] overflow-hidden rounded-[13px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] shadow-[var(--st-modal-shadow)]"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--st-border)] px-[15px] py-[13px]">
          <span className="inline-flex text-[var(--st-fg-muted)]">
            <SearchIcon />
          </span>
          <input
            autoFocus
            value={q}
            title="Search for a table to open"
            aria-label="Search for a table to open"
            onChange={(e) => setQ(e.target.value)}
            placeholder="Jump to a table…"
            className="flex-1 bg-transparent text-[15px] text-[var(--st-fg)] outline-none"
          />
          <span className="st-mono rounded border border-[var(--st-border)] px-1.5 py-0.5 text-[11px] text-[var(--st-fg-faint)]">
            esc
          </span>
        </div>
        <div className="max-h-[340px] overflow-y-auto p-1.5">
          {filtered.length === 0 && <p className="px-3 py-3 text-[13px] text-[var(--st-fg-muted)]">No matching tables</p>}
          {filtered.map((m) => (
            <button
              key={m.name}
              onClick={() => openTable(m.name, activePaneId)}
              title={`Open the ${m.name} table in the active pane`}
              className="flex w-full cursor-pointer items-center gap-[11px] rounded-lg px-[11px] py-[9px] text-left text-[var(--st-fg)] hover:bg-[var(--st-accent-soft)]"
            >
              <span className="inline-flex text-[var(--st-accent)]">
                <TableIcon />
              </span>
              <span className="min-w-0 flex-1 truncate text-[13.5px]">{m.name}</span>
              <span className="st-mono shrink-0 text-[11px] text-[var(--st-fg-faint)]">{m.rowCount ?? "—"} rows</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
