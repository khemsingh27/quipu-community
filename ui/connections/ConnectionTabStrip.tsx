"use client";

import type { MouseEvent } from "react";
import { useStudioFetch } from "../api/transport";
import { useConnectionWorkspaces, type OpenDatabaseTab } from "./connectionWorkspaceStore";
import { useConnectionsUI } from "./connectionsStore";
import { ENGINE_LABELS } from "./model";
import { KeyIcon, PlusIcon, ServerIcon, XIcon } from "../shared/icons";
import { StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";

// The TablePlus-style row of open-database tabs — always visible above
// everything else in multi-connection mode (ui/connections/ConnectionWorkspaces.tsx),
// so which database is on screen is never in doubt. Each tab is one
// (connection, database) pair and shows BOTH names, since several tabs can
// belong to the same connection and would otherwise be indistinguishable.
// Distinct from ui/tabs/TabStrip.tsx, which is per-pane table/SQL/ER tabs
// *within* one workspace; this is one level up, switching between whole
// workspaces. Rendered outside any per-connection <StudioProvider>, so its
// fetches (activate/deactivate) always hit the base `/connections/*` API,
// never a specific connection's prefix.

export function ConnectionTabStrip() {
  const open = useConnectionWorkspaces((s) => s.open);
  const activeKey = useConnectionWorkspaces((s) => s.activeKey);
  const setActive = useConnectionWorkspaces((s) => s.setActive);
  const closeDatabase = useConnectionWorkspaces((s) => s.closeDatabase);
  const openOverlay = useConnectionsUI((s) => s.openOverlay);
  const studioFetch = useStudioFetch();

  function handleClose(tab: OpenDatabaseTab, e: MouseEvent) {
    e.stopPropagation();
    // The tab goes first: disconnecting can take a while when the server is
    // not answering. It closes just this database's pool; the connection's SSH
    // tunnel stays up for whichever of its other databases are still open.
    closeDatabase(tab.key);
    void studioFetch(
      `/connections/${encodeURIComponent(tab.connectionId)}/deactivate?database=${encodeURIComponent(tab.database)}`,
      { method: "POST" },
    ).catch(() => {});
  }

  if (open.length === 0) return null;

  return (
    <div className="flex h-[34px] shrink-0 items-stretch overflow-x-auto border-b border-[var(--st-border)] bg-[var(--st-sidebar)]">
      {open.map((tab) => {
        const active = tab.key === activeKey;
        const label = `${tab.name} / ${tab.database}`;
        return (
          <div
            key={tab.key}
            role="button"
            tabIndex={0}
            onClick={() => setActive(tab.key)}
            onKeyDown={(e) => {
              // Not when the key was pressed on the close button inside.
              if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                setActive(tab.key);
              }
            }}
            title={`Switch to ${label}`}
            className={cn(
              "group flex cursor-pointer items-center gap-[7px] whitespace-nowrap border-r border-[var(--st-border)] pl-3 pr-1.5 text-[12.5px]",
              active
                ? "bg-[var(--st-panel)] font-[650] text-[var(--st-fg)] shadow-[inset_0_2px_0_var(--st-accent)]"
                : "text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
            )}
          >
            {tab.mode === "ssh" ? <KeyIcon size={12} /> : <ServerIcon size={12} />}
            {/* Connection name is the quieter half: with several databases
                of one connection open it repeats, so the database name is
                what actually tells the tabs apart and gets the emphasis. */}
            <span className="max-w-[120px] overflow-hidden text-ellipsis whitespace-nowrap text-[var(--st-fg-muted)]">{tab.name}</span>
            <span className="text-[var(--st-fg-faint)]">/</span>
            <span className={cn("max-w-[140px] overflow-hidden text-ellipsis whitespace-nowrap", active ? "text-[var(--st-fg)]" : "text-[var(--st-fg)]/85")}>
              {tab.database}
            </span>
            <span className="st-mono text-[9.5px] text-[var(--st-fg-faint)]">{ENGINE_LABELS[tab.engine]}</span>
            <StudioTooltip label={`Close ${label} — disconnects this database`}>
              <button
                onClick={(e) => handleClose(tab, e)}
                aria-label={`Close ${label}`}
                className="ml-0.5 inline-flex h-[17px] w-[17px] cursor-pointer items-center justify-center rounded text-[var(--st-fg-faint)] opacity-0 hover:bg-[var(--st-border-s)] hover:text-[var(--st-fg)] group-hover:opacity-100"
              >
                <XIcon size={10} />
              </button>
            </StudioTooltip>
          </div>
        );
      })}
      <StudioTooltip label="Open another saved connection" className="shrink-0">
        <button
          onClick={openOverlay}
          aria-label="Open another connection"
          className="inline-flex w-[34px] shrink-0 cursor-pointer items-center justify-center text-[17px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
        >
          <PlusIcon size={13} />
        </button>
      </StudioTooltip>
    </div>
  );
}
