"use client";

import { TickIcon } from "../shared/icons";
import { startDragResize } from "../shared/dragResize";
import { cn } from "../shared/cn";
import type { CellSpec } from "../shared/cells";

// The reference design's data grid: a CSS grid (not a <table>) with a 36px
// checkbox column, a sticky header row, right-hand cell separators, and
// row-level selection/hover treatments — recreated to the pixel. Column
// resize handles (a kept feature; invisible at rest so the grid is
// indistinguishable from the reference) straddle each header cell's right
// border.

export interface GridColumn {
  key: string;
  label: string;
  width: number;
  justify: "start" | "end";
  sortable?: boolean;
  sortDir?: "asc" | "desc" | null;
  onSort?: () => void;
}

const MIN_COLUMN_WIDTH = 48;

export function StudioCheckbox({ checked, onToggle, label }: { checked: boolean; onToggle: () => void; label: string }) {
  return (
    <span
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={label}
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          onToggle();
        }
      }}
      className={cn(
        "inline-flex h-[15px] w-[15px] cursor-pointer items-center justify-center rounded-[4px] border-[1.5px] text-white",
        checked ? "border-[var(--st-accent)] bg-[var(--st-accent)]" : "border-[var(--st-input-border)] bg-transparent",
      )}
    >
      {checked && <TickIcon />}
    </span>
  );
}

export function StudioGrid({
  columns,
  cells,
  checkbox,
  rowHeight,
  headerHeight = 34,
  selectedRow,
  onRowClick,
  rowClickTitle,
  onColumnResize,
  empty,
  rowState,
}: {
  columns: GridColumn[];
  cells: CellSpec[][];
  checkbox?: { all: boolean; onAll: () => void; checked: boolean[]; onToggle: (i: number) => void } | null;
  rowHeight: number;
  headerHeight?: number;
  selectedRow?: number | null;
  onRowClick?: (i: number) => void;
  /** Row-hover title when onRowClick is set — defaults to "Open this row in the inspector", since that's what it does for every caller except ui/table/TableView.tsx's keyless-table risk-dialog entry point. */
  rowClickTitle?: string;
  onColumnResize?: (key: string, width: number) => void;
  empty?: React.ReactNode;
  // Optional, backward-compatible: per-row "match"/"dim" treatment driven by
  // ui/table/TableSqlPanel.tsx's row-highlighting feature. Undefined (the default,
  // and the only value every other caller ever passes) means every row
  // renders exactly as it did before this prop existed.
  rowState?: ("match" | "dim" | undefined)[];
}) {
  const template = `${checkbox ? "36px " : ""}${columns.map((c) => `${c.width}px`).join(" ")}`;
  const minWidth = (checkbox ? 36 : 0) + columns.reduce((sum, c) => sum + c.width, 0);

  return (
    <div className="h-full overflow-auto" role="grid" aria-rowcount={cells.length}>
      <div style={{ minWidth }}>
        {/* header */}
        <div
          role="row"
          className="sticky top-0 z-[3] grid border-b border-[var(--st-border-s)] bg-[var(--st-bar-solid)]"
          style={{ gridTemplateColumns: template, height: headerHeight }}
        >
          {checkbox && (
            <div className="flex items-center justify-center border-r border-[var(--st-border)]">
              <StudioCheckbox checked={checkbox.all} onToggle={checkbox.onAll} label="Select all rows on this page" />
            </div>
          )}
          {columns.map((c) => (
            <div
              key={c.key}
              role="columnheader"
              onClick={c.sortable ? c.onSort : undefined}
              title={c.sortable ? `Sort by ${c.label}` : undefined}
              className={cn(
                "relative flex min-w-0 select-none items-center gap-[5px] border-r border-[var(--st-border)] px-3 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[var(--st-fg-muted)]",
                c.justify === "end" && "flex-row-reverse justify-start",
                c.sortable && "cursor-pointer hover:text-[var(--st-fg)]",
              )}
            >
              <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{c.label}</span>
              {c.sortDir && <span className="text-[9px] text-[var(--st-accent)]">{c.sortDir === "asc" ? "▲" : "▼"}</span>}
              {onColumnResize && (
                <span
                  onClick={(e) => e.stopPropagation()}
                  title={`Drag to resize ${c.label}`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const startWidth = c.width;
                    startDragResize(e.clientX, (dx) => onColumnResize(c.key, Math.max(MIN_COLUMN_WIDTH, Math.round(startWidth + dx))));
                  }}
                  className="absolute -right-1.5 top-0 z-10 h-full w-3 cursor-col-resize touch-none select-none hover:bg-[var(--st-accent)]/50 active:bg-[var(--st-accent)]/70"
                />
              )}
            </div>
          ))}
        </div>

        {/* rows */}
        {cells.length === 0
          ? empty && (
              <div className="flex flex-col items-center justify-center gap-2 px-5 py-[70px] text-[var(--st-fg-faint)]">{empty}</div>
            )
          : cells.map((row, i) => {
              const selected = selectedRow === i;
              const state = rowState?.[i];
              return (
                <div
                  key={i}
                  role="row"
                  onClick={onRowClick ? () => onRowClick(i) : undefined}
                  title={onRowClick ? (rowClickTitle ?? "Open this row in the inspector") : undefined}
                  className={cn(
                    "grid border-b border-[var(--st-border)] transition-opacity duration-150",
                    onRowClick && "cursor-pointer",
                    selected
                      ? "bg-[var(--st-sel)] shadow-[inset_2px_0_0_var(--st-accent)]"
                      : state === "match"
                        ? "bg-[var(--st-accent-soft)] shadow-[inset_2px_0_0_var(--st-accent)]"
                        : onRowClick && "hover:bg-[var(--st-row-hover)]",
                  )}
                  style={{ gridTemplateColumns: template, height: rowHeight, opacity: !selected && state === "dim" ? 0.35 : undefined }}
                >
                  {checkbox && (
                    <div className="flex items-center justify-center" role="gridcell">
                      <StudioCheckbox checked={checkbox.checked[i]} onToggle={() => checkbox.onToggle(i)} label={`Select row ${i + 1}`} />
                    </div>
                  )}
                  {row.map((cell, j) => (
                    <div
                      key={j}
                      role="gridcell"
                      title={cell.title || undefined}
                      className={cn(
                        "flex min-w-0 items-center overflow-hidden border-r border-[var(--st-border)] px-3 text-[12.5px]",
                        cell.justify === "end" ? "justify-end" : "justify-start",
                      )}
                    >
                      {cell.node}
                    </div>
                  ))}
                </div>
              );
            })}
      </div>
    </div>
  );
}
