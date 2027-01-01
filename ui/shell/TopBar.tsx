"use client";

import { useStudio } from "../state/store";
import { useStudioConfig } from "../api/transport";
import { useConnectionsUI } from "../connections/connectionsStore";
import { SearchIcon, SqlIcon, ErIcon, SunIcon, MoonIcon, SplitVerticalIcon, SplitHorizontalIcon, PlugIcon, KeyIcon, ServerIcon, QuipuMarkIcon, RefreshIcon } from "../shared/icons";
import { StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";
import { ENGINE_LABELS } from "../connections/model";
import type { OpenDatabaseTab } from "../connections/connectionWorkspaceStore";
import { WriteLock } from "./WriteLock";

// Top bar, per the reference design: brand block (live dot · product /
// environment · postgres badge) — jump-to-table — SQL / ER diagram —
// density — theme toggle. Heights, paddings and gaps are the prototype's
// exact pixel values.
//
// In multi-connection mode (ui/connections/ConnectionWorkspaces.tsx), `connection`
// carries which saved connection this particular workspace instance
// belongs to — rendered as an unmissable name + engine + mode badge, since
// with several tabs open at once (e.g. "UAT" and "Local") there must never
// be doubt about which one is on screen. Absent in the legacy
// single-connection mode, where the host's own brand/env/engine labels
// already say what's needed.

const barButton =
  "inline-flex h-[29px] cursor-pointer items-center gap-[7px] rounded-[7px] border border-[var(--st-border)] px-[11px] text-xs text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]";

export function TopBar({
  connection,
  onChangeWrites,
  connected = true,
  onRefresh,
}: {
  connection?: OpenDatabaseTab;
  onChangeWrites?: (allowed: boolean) => Promise<void>;
  /** False when the last table list failed to load. */
  connected?: boolean;
  onRefresh?: () => void;
} = {}) {
  const { brand = "Quipu", homeHref, envLabel, engineLabel } = useStudioConfig();
  const theme = useStudio((s) => s.theme);
  const density = useStudio((s) => s.density);
  const splitLayout = useStudio((s) => s.splitLayout);
  const paneCount = useStudio((s) => s.panes?.length ?? 1);
  const toggleTheme = useStudio((s) => s.toggleTheme);
  const toggleDensity = useStudio((s) => s.toggleDensity);
  const toggleSplitLayout = useStudio((s) => s.toggleSplitLayout);
  const splitActivePane = useStudio((s) => s.splitActivePane);
  const openSpecial = useStudio((s) => s.openSpecial);
  const setPaletteOpen = useStudio((s) => s.setPaletteOpen);
  const openConnectionsOverlay = useConnectionsUI((s) => s.openOverlay);
  const showToast = useStudio((s) => s.showToast);
  const splitLimitReached = paneCount >= 3;

  return (
    // Two zones. The left one (brand, connection/database pill, Connections,
    // refresh) is pinned and never scrolls or shrinks — it's what says which
    // database is on screen. The right one is the toolbar: when the bar gets
    // narrow its buttons drop their text labels (the .st-tb-* rules in
    // studio.css, keyed to this bar's own width so it also holds inside a
    // narrow split pane), and only as a last resort does that zone scroll —
    // on its own, without dragging the left zone with it.
    <header className="st-topbar flex h-[46px] shrink-0 items-center gap-3.5 overflow-hidden border-b border-[var(--st-border)] bg-[var(--st-bar)] pl-[15px] pr-3">
      <div className="st-tb-left flex shrink-0 items-center gap-3.5">
      <div className="flex shrink-0 items-center gap-[9px]">
        <QuipuMarkIcon size={16} />
        <StudioTooltip label={connected ? "Database connection is active" : "The database can't be reached"} className="shrink-0">
          <span
            className={cn(
              "h-[9px] w-[9px] rounded-full",
              connected ? "bg-[var(--st-green)] shadow-[0_0_0_3px_var(--st-ok-bg)]" : "bg-[var(--st-danger)] shadow-[0_0_0_3px_var(--st-danger-bg)]",
            )}
          />
        </StudioTooltip>
        {homeHref ? (
          <StudioTooltip label="Back to host app" className="shrink-0">
            <a href={homeHref} className="font-[680] tracking-[-0.01em] text-[var(--st-fg)]">
              {brand}
            </a>
          </StudioTooltip>
        ) : (
          <span className="font-[680] tracking-[-0.01em] text-[var(--st-fg)]">{brand}</span>
        )}
        {envLabel && (
          <span className="st-tb-badge flex items-center gap-[9px]">
            <span className="text-[var(--st-fg-faint)]">/</span>
            <span className="max-w-[140px] truncate text-[12.5px] text-[var(--st-fg-muted)]">{envLabel}</span>
          </span>
        )}
        {engineLabel && (
          <span className="st-tb-badge st-mono ml-0.5 shrink-0 rounded-[5px] border border-[var(--st-border)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--st-fg-faint)]">
            {engineLabel}
          </span>
        )}
      </div>
      {connection && (
        <StudioTooltip
          label={`Currently viewing database "${connection.database}" on "${connection.name}" — click Connections to open another`}
          className="shrink-0"
        >
          <div className="flex items-center gap-[7px] rounded-[7px] border border-[var(--st-accent)]/50 bg-[var(--st-accent-soft)] px-[10px] py-[5px]">
            {connection.mode === "ssh" ? <KeyIcon size={13} /> : <ServerIcon size={13} />}
            {/* Connection AND database, always both: several tabs can be
                open on the same connection, so the connection name alone no
                longer identifies what's on screen. */}
            <span className="max-w-[140px] truncate text-[13px] font-[600] text-[var(--st-fg-muted)]">{connection.name}</span>
            <span className="shrink-0 text-[var(--st-fg-faint)]">/</span>
            <span className="max-w-[170px] truncate text-[13px] font-[700] text-[var(--st-fg)]">{connection.database}</span>
            <span className="st-tb-badge st-mono shrink-0 rounded-[4px] border border-[var(--st-border)] bg-[var(--st-bg)]/40 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--st-fg-muted)]">
              {ENGINE_LABELS[connection.engine]}
            </span>
            <span className="st-tb-badge st-mono shrink-0 rounded-[4px] border border-[var(--st-border)] bg-[var(--st-bg)]/40 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--st-fg-muted)]">
              {connection.mode === "ssh" ? "SSH Tunnel" : "Direct"}
            </span>
          </div>
        </StudioTooltip>
      )}
      {connection && onChangeWrites && <WriteLock connection={connection} onChange={onChangeWrites} />}
      <StudioTooltip label="Open another saved connection" className="shrink-0">
        <button onClick={openConnectionsOverlay} aria-label="Open connections" className={cn(barButton, "st-tb-conn")}>
          <PlugIcon size={13} />
          <span className="st-tb-conn-label">Connections</span>
        </button>
      </StudioTooltip>
      {onRefresh && (
        <StudioTooltip label="Refresh the table list and schema from the database" className="shrink-0">
          <button
            onClick={() => {
              onRefresh();
              showToast("Schema refreshed");
            }}
            aria-label="Refresh schema"
            className={cn(barButton, "st-tb-square text-[var(--st-fg-muted)] hover:text-[var(--st-fg)]")}
          >
            <RefreshIcon size={13} />
          </button>
        </StudioTooltip>
      )}
      </div>
      <div className="st-tb-right flex min-w-0 flex-1 items-center gap-3.5 overflow-x-auto">
      <StudioTooltip label="Open the table picker. Shortcut: Command K" className="ml-auto shrink-0">
        <button
          onClick={() => setPaletteOpen(true)}
          aria-label="Open table picker"
          className="st-tb-jump inline-flex h-[29px] min-w-[190px] shrink-0 cursor-pointer items-center gap-[9px] rounded-[7px] border border-[var(--st-border)] bg-[var(--st-input-bg)] pl-[11px] pr-2.5 text-xs text-[var(--st-fg-muted)] hover:border-[var(--st-border-s)]"
        >
          <span className="inline-flex">
            <SearchIcon />
          </span>
          <span className="st-tb-jump-text">Jump to table…</span>
          <span className="flex-1" />
          <span className="st-mono rounded border border-[var(--st-border)] px-[5px] py-px text-[11px]">⌘K</span>
        </button>
      </StudioTooltip>
      <div className="h-[22px] w-px shrink-0 bg-[var(--st-border)]" />
      <StudioTooltip label="Open a new SQL query tab in the active pane" className="shrink-0">
        <button onClick={() => openSpecial("sql")} aria-label="New SQL query tab" className={cn(barButton, "st-tb-btn")}>
          <SqlIcon />
          <span className="st-tb-label">New SQL</span>
        </button>
      </StudioTooltip>
      <StudioTooltip label="Open the database relationship diagram" className="shrink-0">
        <button onClick={() => openSpecial("er")} aria-label="ER diagram" className={cn(barButton, "st-tb-btn")}>
          <ErIcon />
          <span className="st-tb-label">ER diagram</span>
        </button>
      </StudioTooltip>
      <div className="h-[22px] w-px shrink-0 bg-[var(--st-border)]" />
      <StudioTooltip label={splitLimitReached ? "Maximum 3 split panes reached" : "Split the active pane. Maximum 3 panes"} className="shrink-0">
        <button
          onClick={splitActivePane}
          disabled={splitLimitReached}
          aria-label={splitLimitReached ? "Maximum 3 split panes reached" : "Split active pane"}
          className={cn(barButton, "st-tb-btn", splitLimitReached && "cursor-default opacity-45 hover:bg-transparent")}
        >
          {splitLayout === "vertical" ? <SplitVerticalIcon /> : <SplitHorizontalIcon />}
          <span className="st-tb-label">{splitLimitReached ? "Max 3" : "Split"}</span>
        </button>
      </StudioTooltip>
      <StudioTooltip label={`Switch split panes to ${splitLayout === "vertical" ? "horizontal" : "vertical"} layout`} className="shrink-0">
        <button
          onClick={toggleSplitLayout}
          aria-label={`Switch split panes to ${splitLayout === "vertical" ? "horizontal" : "vertical"} layout`}
          className={cn(barButton, "st-tb-btn text-[var(--st-fg-muted)] hover:text-[var(--st-fg)]")}
        >
          {splitLayout === "vertical" ? <SplitHorizontalIcon /> : <SplitVerticalIcon />}
          <span className="st-tb-label">{splitLayout === "vertical" ? "Horizontal" : "Vertical"}</span>
        </button>
      </StudioTooltip>
      <div className="h-[22px] w-px shrink-0 bg-[var(--st-border)]" />
      <StudioTooltip label={`Switch rows to ${density === "compact" ? "comfortable" : "compact"} density`} className="shrink-0">
        <button
          onClick={toggleDensity}
          aria-label={`Switch rows to ${density === "compact" ? "comfortable" : "compact"} density`}
          className={cn(barButton, "st-tb-btn text-[var(--st-fg-muted)] hover:text-[var(--st-fg)]")}
        >
          <span aria-hidden="true">{density === "compact" ? "⊟" : "⊞"}</span>
          <span className="st-tb-label">{density === "compact" ? "Compact" : "Comfortable"}</span>
        </button>
      </StudioTooltip>
      <StudioTooltip label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} className="shrink-0">
        <button
          onClick={toggleTheme}
          aria-label="Toggle Database Studio theme"
          className="inline-flex h-[29px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] border border-[var(--st-border)] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
        >
          {theme === "dark" ? <SunIcon /> : <MoonIcon />}
        </button>
      </StudioTooltip>
      </div>
    </header>
  );
}
