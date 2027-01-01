"use client";

import type { Dispatch, SetStateAction } from "react";
import { ChevronUpIcon, MoreIcon } from "../shared/icons";
import { StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";
import { hexA } from "../shared/color";
import { ENGINE_LABELS, ENVIRONMENT_COLORS, ENVIRONMENT_LABELS, type ConnectionProfile } from "./model";
import type { OpenDatabaseTab } from "./connectionWorkspaceStore";
import type { PaletteItem, RowMenuState } from "./connectionsTypes";
import { ENGINE_BADGE, relativeTime } from "./connectionList";
import { rowHeight } from "./paletteItems";
import { Pill } from "./Pill";

// One saved connection in the list: engine badge, name, engine/environment/mode
// pills, where it points, when it changed, and its "More actions" button.

export function ConnectionRow({
  item,
  index,
  selected,
  openTabs,
  activeTabKey,
  expandedIds,
  pendingId,
  rowMenu,
  setRowMenu,
  onHover,
  onRun,
  onToggle,
}: {
  item: Extract<PaletteItem, { kind: "connection" }>;
  index: number;
  selected: boolean;
  openTabs: OpenDatabaseTab[];
  activeTabKey: string | null;
  expandedIds: string[];
  pendingId: string | null;
  rowMenu: RowMenuState;
  setRowMenu: Dispatch<SetStateAction<RowMenuState>>;
  onHover: (index: number) => void;
  onRun: (item: PaletteItem) => void;
  onToggle: (connection: ConnectionProfile) => void;
}) {
  const c = item.connection;
  const badge = ENGINE_BADGE[c.engine];
  const openHere = openTabs.filter((o) => o.connectionId === c.id);
  const isActiveTab = openHere.some((o) => o.key === activeTabKey);
  const expandable = c.engine !== "sqlite";
  const expanded = expandedIds.includes(c.id);
  const sub =
    c.engine === "sqlite"
      ? c.filePath
      : `${c.direct?.host}:${c.direct?.port}/${c.direct?.database}${c.mode === "ssh" && c.ssh ? ` via ${c.ssh.username}@${c.ssh.host}:${c.ssh.port}` : ""}`;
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
      {/* Expander — stopPropagation so it toggles instead of
          running the row. SQLite gets a spacer: it's a single
          file, so there is nothing under it to expand. */}
      {expandable ? (
        <StudioTooltip label={expanded ? "Hide databases" : "Show databases on this server"}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? `Hide databases on ${c.name}` : `Show databases on ${c.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(c);
            }}
            className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--st-fg-faint)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
          >
            <span className={cn("inline-flex transition-transform duration-150", expanded ? "rotate-180" : "rotate-90")}>
              <ChevronUpIcon size={13} />
            </span>
          </button>
        </StudioTooltip>
      ) : (
        <span className="w-5 shrink-0" />
      )}
      <span
        className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] text-[11px] font-bold"
        style={{ background: hexA(badge.color, 0.16), color: badge.color }}
      >
        {badge.label}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className={cn("truncate text-[14px] text-[var(--st-fg)]", selected ? "font-semibold" : "font-medium")}>{c.name}</span>
          <Pill>{ENGINE_LABELS[c.engine]}</Pill>
          <span
            className="inline-flex h-[19px] shrink-0 items-center rounded-[5px] px-1.5 text-[9.5px] font-semibold"
            style={{ background: hexA(ENVIRONMENT_COLORS[c.environment], 0.15), color: ENVIRONMENT_COLORS[c.environment] }}
          >
            {ENVIRONMENT_LABELS[c.environment]}
          </span>
          <Pill tone={c.mode === "ssh" ? "accent" : "neutral"}>{c.mode === "ssh" ? "SSH" : "Direct"}</Pill>
          {isActiveTab ? (
            <Pill tone="accent">● Active</Pill>
          ) : openHere.length > 0 ? (
            <span
              className="h-[6px] w-[6px] shrink-0 rounded-full bg-[var(--st-ok)]"
              title={`${openHere.length} database${openHere.length === 1 ? "" : "s"} open in another tab`}
            />
          ) : null}
          {openHere.length > 1 && <Pill>{openHere.length} open</Pill>}
          {pendingId === c.id && <span className="st-mono text-[10.5px] text-[var(--st-fg-faint)]">Opening…</span>}
        </div>
        <p className="st-mono mt-0.5 truncate text-[11px] text-[var(--st-fg-faint)]">{sub}</p>
      </div>
      <span className="st-mono shrink-0 text-[10.5px] text-[var(--st-fg-faint)] group-hover:hidden">{relativeTime(c.updatedAt)}</span>
      <div className="hidden shrink-0 items-center group-hover:flex">
        <StudioTooltip label="More actions">
          <button
            type="button"
            aria-label={`More actions for ${c.name}`}
            aria-haspopup="menu"
            onClick={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              setRowMenu((m) =>
                m?.connection.id === c.id && !m.database ? null : { connection: c, x: rect.right - 190, y: rect.bottom + 4 },
              );
            }}
            className={cn(
              "inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]",
              rowMenu?.connection.id === c.id && !rowMenu.database && "bg-[var(--st-row-hover)] text-[var(--st-fg)]",
            )}
          >
            <MoreIcon size={14} />
          </button>
        </StudioTooltip>
      </div>
      {index < 9 && (
        <span className="st-mono shrink-0 rounded-[5px] border border-[var(--st-border)] px-1.5 py-0.5 text-[10.5px] text-[var(--st-fg-faint)] group-hover:hidden">
          ⌘{index + 1}
        </span>
      )}
    </div>
  );
}
