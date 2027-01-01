"use client";

import { useEffect, useState } from "react";
import { useStudioApi } from "../api/transport";
import { useStudio } from "../state/store";
import { CheckIcon, PlusIcon, SearchIcon, TableIcon, TrashIcon, XIcon } from "../shared/icons";
import { SchemaDesigner } from "../structure/SchemaDesigner";
import type { SchemaResponse } from "../shared/schema";
import { StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";

// Persistent left rail: filter input, TABLES header with count, the table
// list (active row gets the accent-soft background + inset accent bar), and
// the Connected footer with live fetch latency — all per the reference
// design's exact measurements (246px wide, 30px rows).

export interface ModelSummary {
  name: string;
  rowCount: number | null;
}

type ContextMenuState = { tableName: string; x: number; y: number } | null;
type StructureInitialView = "columns" | "renameTable" | "dropTable";
type StructureLaunch = { tableName: string; initialView?: StructureInitialView } | null;

export function Sidebar({
  models,
  connected,
  latencyMs,
  onClose,
}: {
  models: ModelSummary[];
  /** False when the last table list failed to load. */
  connected: boolean;
  latencyMs: number | null;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [creatingTable, setCreatingTable] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [structureLaunch, setStructureLaunch] = useState<StructureLaunch>(null);
  const structureSchema = useStudioApi<SchemaResponse>(
    structureLaunch ? `/${encodeURIComponent(structureLaunch.tableName)}/schema` : null,
  );
  const panes = useStudio((s) => (s.panes?.length ? s.panes : [{ id: "pane_1", tabs: [], activeId: null, size: 100 }]));
  const activePaneId = useStudio((s) => s.activePaneId);
  const openTable = useStudio((s) => s.openTable);
  const replaceTableName = useStudio((s) => s.replaceTableName);
  const closeTableTabs = useStudio((s) => s.closeTableTabs);
  const showToast = useStudio((s) => s.showToast);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const activeTab = activePane?.tabs.find((t) => t.id === activePane.activeId);
  const activeModel = activeTab?.kind === "table" ? activeTab.table : null;
  const filtered = models.filter((m) => m.name.toLowerCase().includes(q.toLowerCase()));
  const structureModel =
    structureLaunch && structureSchema.data?.model?.name === structureLaunch.tableName ? structureSchema.data.model : null;

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    // Capture, so the menu gets Escape before the panels behind it.
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (structureLaunch && structureSchema.error && !structureSchema.data?.model) {
      showToast(structureSchema.error);
      setStructureLaunch(null);
    }
  }, [showToast, structureLaunch, structureSchema.data, structureSchema.error]);

  const openContextMenu = (tableName: string, x: number, y: number) => {
    const width = 184;
    const height = 202;
    const margin = 8;
    const maxX = window.innerWidth - width - margin;
    const maxY = window.innerHeight - height - margin;
    setContextMenu({
      tableName,
      x: Math.max(margin, Math.min(x, Math.max(margin, maxX))),
      y: Math.max(margin, Math.min(y, Math.max(margin, maxY))),
    });
  };

  const launchStructure = (tableName: string, initialView: StructureInitialView = "columns") => {
    setContextMenu(null);
    setStructureLaunch({ tableName, initialView });
  };

  const copyTableName = async (tableName: string) => {
    setContextMenu(null);
    try {
      await navigator.clipboard.writeText(tableName);
      showToast(`Copied ${tableName}`);
    } catch {
      showToast("Could not copy table name");
    }
  };

  const handleStructureDone = (targetName: string, action?: string) => {
    const originalName = structureLaunch?.tableName;
    if (!originalName) return;
    if (action === "dropTable") {
      closeTableTabs(originalName);
      setStructureLaunch(null);
      return;
    }
    if (action === "renameTable" && targetName !== originalName) {
      replaceTableName(originalName, targetName);
      openTable(targetName, activePaneId);
      setStructureLaunch(null);
      return;
    }
    void structureSchema.refetch({ silent: true });
  };

  return (
    // w-[clamp(...)]: same reasoning as ui/table/Inspector.tsx's panel — keeps
    // today's exact 246px at normal/large widths, only narrows (down to a
    // 200px floor) once the viewport gets tight, so it and the inspector
    // don't together squeeze the grid to an unusable sliver at laptop
    // widths.
    <div className="flex w-[clamp(200px,22vw,246px)] shrink-0 flex-col border-r border-[var(--st-border)] bg-[var(--st-sidebar)]">
      <div className="relative shrink-0 px-2.5 pb-2 pt-2.5">
        <span className="pointer-events-none absolute left-[19px] top-1/2 inline-flex -translate-y-1/2 text-[var(--st-fg-faint)]">
          <SearchIcon />
        </span>
        <input
          value={q}
          title="Filter the table list"
          aria-label="Filter the table list"
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter tables"
          className="h-[30px] w-full rounded-[7px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)] pl-[30px] pr-2.5 text-[12.5px] text-[var(--st-fg)] outline-none"
        />
      </div>
      <div className="flex shrink-0 items-center justify-between px-[15px] pb-1.5 pt-1">
        <span className="text-[10.5px] font-bold tracking-[0.07em] text-[var(--st-fg-faint)]">TABLES</span>
        <div className="flex items-center gap-1.5">
          <span className="st-mono text-[11px] text-[var(--st-fg-faint)]">{models.length}</span>
          <StudioTooltip label="Create table" side="right">
            <button
              onClick={() => setCreatingTable(true)}
              aria-label="Create table"
              className="inline-flex h-[21px] w-[21px] cursor-pointer items-center justify-center rounded-[5px] text-[var(--st-fg-faint)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
            >
              <PlusIcon size={13} />
            </button>
          </StudioTooltip>
          <StudioTooltip label="Close table sidebar" side="right">
            <button
              onClick={onClose}
              aria-label="Close table sidebar"
              className="inline-flex h-[21px] w-[21px] cursor-pointer items-center justify-center rounded-[5px] text-[var(--st-fg-faint)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
            >
              <XIcon size={12} />
            </button>
          </StudioTooltip>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2.5">
        {filtered.map((m) => {
          const active = m.name === activeModel;
          return (
            <button
              key={m.name}
              onClick={() => openTable(m.name, activePaneId)}
              onContextMenu={(e) => {
                e.preventDefault();
                openContextMenu(m.name, e.clientX, e.clientY);
              }}
              onKeyDown={(e) => {
                if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  openContextMenu(m.name, rect.left + 18, rect.bottom + 2);
                }
              }}
              title={`Open the ${m.name} table in the active pane`}
              className={cn(
                "flex h-[30px] w-full cursor-pointer items-center gap-[9px] rounded-md px-[9px] text-left text-[12.5px]",
                active
                  ? "bg-[var(--st-accent-soft)] font-[650] text-[var(--st-fg)] shadow-[inset_2px_0_0_var(--st-accent)]"
                  : "text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
              )}
            >
              <span className={cn("inline-flex shrink-0", active ? "text-[var(--st-accent)]" : "text-[var(--st-fg-faint)]")}>
                <TableIcon />
              </span>
              <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{m.name}</span>
              <span className={cn("st-mono text-[11px]", active ? "text-[var(--st-accent)]" : "text-[var(--st-fg-faint)]")}>
                {m.rowCount ?? "—"}
              </span>
            </button>
          );
        })}
      </div>
      <div
        title="Database connection status and latest schema fetch latency"
        className="flex shrink-0 items-center gap-2 border-t border-[var(--st-border)] px-3.5 py-[9px] text-[11.5px] text-[var(--st-fg-muted)]"
      >
        <span className={cn("h-[7px] w-[7px] rounded-full", connected ? "bg-[var(--st-green)]" : "bg-[var(--st-danger)]")} />
        <span>{connected ? "Connected" : "Not connected"}</span>
        <span className="flex-1" />
        {connected && latencyMs != null && <span className="st-mono text-[var(--st-fg-faint)]">{latencyMs}&nbsp;ms</span>}
      </div>
      <SchemaDesigner
        mode="create"
        open={creatingTable}
        onClose={() => setCreatingTable(false)}
        onDone={(targetName) => openTable(targetName, activePaneId)}
      />
      <SchemaDesigner
        mode="alter"
        open={Boolean(structureLaunch && structureModel)}
        model={structureModel}
        initialView={structureLaunch?.initialView}
        onClose={() => setStructureLaunch(null)}
        onDone={handleStructureDone}
      />
      {contextMenu && (
        <div
          role="menu"
          aria-label={`${contextMenu.tableName} table actions`}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-[70] w-[184px] overflow-hidden rounded-lg border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] py-1 shadow-[var(--st-modal-shadow)]"
        >
          <button
            role="menuitem"
            onClick={() => {
              openTable(contextMenu.tableName, activePaneId);
              setContextMenu(null);
            }}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-[12.5px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
          >
            <TableIcon size={14} />
            <span>Open table</span>
          </button>
          <button
            role="menuitem"
            onClick={() => launchStructure(contextMenu.tableName)}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-[12.5px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
          >
            <TableIcon size={14} />
            <span>Edit structure</span>
          </button>
          <button
            role="menuitem"
            onClick={() => launchStructure(contextMenu.tableName, "renameTable")}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-[12.5px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
          >
            <CheckIcon size={14} />
            <span>Rename table</span>
          </button>
          <button
            role="menuitem"
            onClick={() => void copyTableName(contextMenu.tableName)}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-[12.5px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
          >
            <span className="st-mono inline-flex w-[14px] justify-center text-[10px] text-[var(--st-fg-faint)]">Aa</span>
            <span>Copy name</span>
          </button>
          <div className="my-1 h-px bg-[var(--st-border)]" />
          <button
            role="menuitem"
            onClick={() => launchStructure(contextMenu.tableName, "dropTable")}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 px-3 text-left text-[12.5px] text-[var(--st-danger)] hover:bg-[var(--st-danger-bg)]"
          >
            <TrashIcon size={14} />
            <span>Delete table</span>
          </button>
        </div>
      )}
    </div>
  );
}
