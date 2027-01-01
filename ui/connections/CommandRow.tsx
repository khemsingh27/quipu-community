"use client";

import { MoonIcon, PlusIcon, SunIcon } from "../shared/icons";
import { cn } from "../shared/cn";
import type { PaletteItem } from "./connectionsTypes";
import { rowHeight } from "./paletteItems";

// A quick command in the ">" list (New connection, Toggle theme).

export function CommandRow({
  item,
  index,
  selected,
  theme,
  onHover,
  onRun,
}: {
  item: Extract<PaletteItem, { kind: "command" }>;
  index: number;
  selected: boolean;
  theme?: "dark" | "light";
  onHover: (index: number) => void;
  onRun: (item: PaletteItem) => void;
}) {
  return (
    <div
      role="option"
      aria-selected={selected}
      onMouseEnter={() => onHover(index)}
      onClick={() => onRun(item)}
      className={cn(
        "group mb-1 flex cursor-pointer items-center gap-3 rounded-[11px] px-3.5",
        selected && "bg-[var(--st-accent-soft)] shadow-[inset_2px_0_0_var(--st-accent)]",
      )}
      style={{ height: rowHeight(item) }}
    >
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-[var(--st-accent-soft)] text-[var(--st-accent)]">
        {item.id === "new" ? <PlusIcon size={14} /> : theme === "dark" ? <SunIcon size={14} /> : <MoonIcon size={14} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium text-[var(--st-fg)]">{item.label}</div>
        <div className="truncate text-[11px] text-[var(--st-fg-faint)]">{item.description}</div>
      </div>
      {selected && (
        <span className="st-mono shrink-0 rounded-[5px] border border-[var(--st-accent)]/40 px-1.5 py-0.5 text-[10.5px] text-[var(--st-accent)]">⏎</span>
      )}
    </div>
  );
}
