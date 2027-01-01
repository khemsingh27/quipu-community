"use client";

import type { Dispatch, SetStateAction } from "react";
import { MoreIcon, TableIcon } from "../shared/icons";
import { StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";
import { workspaceKey, type OpenDatabaseTab } from "./connectionWorkspaceStore";
import type { PaletteItem, RowMenuState } from "./connectionsTypes";
import { rowHeight } from "./paletteItems";
import { Pill } from "./Pill";

// A database listed under its connection, or the status note that stands in
// for the list (loading, error, empty). Indented under the connection and
// deliberately quieter than it: this is a tree, and the connection is the
// thing being grouped by.

export function DatabaseRow({
  item,
  index,
  selected,
  openTabs,
  activeTabKey,
  onHover,
  onRun,
  setRowMenu,
}: {
  item: Extract<PaletteItem, { kind: "database" | "databaseNote" }>;
  index: number;
  selected: boolean;
  openTabs: OpenDatabaseTab[];
  activeTabKey: string | null;
  onHover: (index: number) => void;
  onRun: (item: PaletteItem) => void;
  setRowMenu: Dispatch<SetStateAction<RowMenuState>>;
}) {
  const c = item.connection;
  const isNote = item.kind === "databaseNote";
  const tabKey = isNote ? "" : workspaceKey(c.id, item.database);
  const isOpen = !isNote && openTabs.some((o) => o.key === tabKey);
  const isActiveTab = !isNote && activeTabKey === tabKey;
  return (
    <div
      role="option"
      aria-selected={selected}
      onMouseEnter={() => onHover(index)}
      onClick={() => onRun(item)}
      className={cn(
        "group mb-1 ml-[26px] flex items-center gap-2.5 rounded-[9px] border-l border-[var(--st-border)] pl-3.5 pr-3.5",
        !isNote && "cursor-pointer",
        isNote && item.tone === "danger" && "cursor-pointer",
        selected && "bg-[var(--st-accent-soft)] shadow-[inset_2px_0_0_var(--st-accent)]",
      )}
      style={{ height: rowHeight(item) }}
    >
      {isNote ? (
        <span className={cn("truncate text-[12px]", item.tone === "danger" ? "text-[var(--st-danger)]" : "text-[var(--st-fg-faint)]")}>
          {item.text}
          {item.tone === "danger" && <span className="ml-2 text-[var(--st-fg-faint)]">— click to retry</span>}
        </span>
      ) : (
        <>
          <span className="shrink-0 text-[var(--st-fg-faint)]">
            <TableIcon size={13} />
          </span>
          <span className={cn("truncate text-[13px] text-[var(--st-fg)]", selected ? "font-semibold" : "font-medium")}>{item.database}</span>
          {item.isCurrent && <Pill>default</Pill>}
          {isActiveTab ? (
            <Pill tone="accent">● Active</Pill>
          ) : isOpen ? (
            <span className="h-[6px] w-[6px] shrink-0 rounded-full bg-[var(--st-ok)]" title="Open in another tab" />
          ) : null}
          <span className="flex-1" />
          <div className="hidden shrink-0 items-center group-hover:flex">
            <StudioTooltip label={`Backup or import “${item.database}”`}>
              <button
                type="button"
                aria-label={`More actions for ${item.database}`}
                aria-haspopup="menu"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  setRowMenu((m) =>
                    m?.connection.id === c.id && m?.database === item.database
                      ? null
                      : { connection: c, database: item.database, x: rect.right - 190, y: rect.bottom + 4 },
                  );
                }}
                className="inline-flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
              >
                <MoreIcon size={13} />
              </button>
            </StudioTooltip>
          </div>
          {selected && (
            <span className="st-mono shrink-0 rounded-[5px] border border-[var(--st-accent)]/40 px-1.5 py-0.5 text-[10px] text-[var(--st-accent)] group-hover:hidden">
              ⏎ open
            </span>
          )}
        </>
      )}
    </div>
  );
}
