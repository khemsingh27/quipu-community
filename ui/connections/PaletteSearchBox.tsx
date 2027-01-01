"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { CommandIcon, SearchIcon } from "../shared/icons";
import { cn } from "../shared/cn";
import type { PaletteItem } from "./connectionsTypes";

// The one search box at the top of the connections screen. Plain text
// searches connections; a leading ">" switches it to commands.

export function PaletteSearchBox({
  query,
  cmdMode,
  items,
  connectionCount,
  dialogOpen,
  setQuery,
  setSelectedIndex,
  onKeyDown,
}: {
  query: string;
  cmdMode: boolean;
  items: PaletteItem[];
  connectionCount: number;
  /** A form or question is open on top of this screen. */
  dialogOpen: boolean;
  setQuery: (query: string) => void;
  setSelectedIndex: (index: number) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  // All the keys of this screen are handled by this box, so it takes the focus
  // back when a dialog closes.
  useEffect(() => {
    if (!dialogOpen) inputRef.current?.focus();
  }, [dialogOpen]);

  return (
    <div className="relative mb-2.5 flex shrink-0 items-center">
      <span className="pointer-events-none absolute left-[17px] inline-flex text-[var(--st-fg-faint)]">
        {cmdMode ? <CommandIcon size={17} /> : <SearchIcon size={17} />}
      </span>
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setSelectedIndex(0);
        }}
        onKeyDown={onKeyDown}
        placeholder="Search connections, or type a command…"
        aria-label="Search connections"
        className={cn(
          "h-14 w-full rounded-[14px] border bg-[var(--st-input-bg)]/95 pl-12 pr-[100px] text-[16px] text-[var(--st-fg)] outline-none transition-[border-color,box-shadow] duration-150",
          cmdMode ? "border-[var(--st-accent)]/45 shadow-[0_0_0_4px_var(--st-accent-soft)]" : "border-[var(--st-input-border)] shadow-[var(--st-card-shadow)]",
        )}
      />
      <span className="absolute right-[15px] flex shrink-0 items-center gap-1.5">
        <span className="st-mono text-[10.5px] text-[var(--st-fg-faint)]">
          {/* Counts CONNECTIONS, not rows — expanded database children
              would otherwise push this past the total ("12 of 3"). */}
          {cmdMode ? `${items.length} commands` : `${items.filter((i) => i.kind === "connection").length} of ${connectionCount}`}
        </span>
        <span className="st-mono rounded-[5px] border border-[var(--st-border)] px-1.5 py-0.5 text-[10.5px] text-[var(--st-fg-faint)]">
          {cmdMode ? "esc" : "⇥ cmds"}
        </span>
      </span>
    </div>
  );
}
