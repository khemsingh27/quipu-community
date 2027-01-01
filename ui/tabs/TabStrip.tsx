"use client";

import { useEffect, useState } from "react";
import { useStudio, useStudioStoreApi, type StudioTab } from "../state/store";
import { TabContextMenu, type TabContextMenuItem } from "./TabContextMenu";
import { beginTabDrag, endTabDrag, isTabDrag, readTabDrag } from "./tabDrag";
import { CopyIcon, PinIcon, ReopenIcon, XIcon } from "../shared/icons";
import { StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";

function tabLabel(t: StudioTab): string {
  if (t.title?.trim()) return t.title.trim();
  if (t.kind === "sql") return "SQL query";
  if (t.kind === "er") return "ER diagram";
  return t.table ?? "";
}

export function TabStrip({ paneId, paneIndex, canClosePane }: { paneId: string; paneIndex: number; canClosePane: boolean }) {
  const pane = useStudio((s) => s.panes?.find((p) => p.id === paneId));
  const activePaneId = useStudio((s) => s.activePaneId);
  const closedTabs = useStudio((s) => s.closedTabs.length);
  const setActive = useStudio((s) => s.setActive);
  const setActivePane = useStudio((s) => s.setActivePane);
  const closeTab = useStudio((s) => s.closeTab);
  const duplicateTab = useStudio((s) => s.duplicateTab);
  const renameTab = useStudio((s) => s.renameTab);
  const togglePinTab = useStudio((s) => s.togglePinTab);
  const moveTab = useStudio((s) => s.moveTab);
  const moveTabToPane = useStudio((s) => s.moveTabToPane);
  const splitTab = useStudio((s) => s.splitTab);
  const paneCount = useStudio((s) => s.panes?.length ?? 1);
  const store = useStudioStoreApi();
  const reopenClosedTab = useStudio((s) => s.reopenClosedTab);
  const closePane = useStudio((s) => s.closePane);
  const setPaletteOpen = useStudio((s) => s.setPaletteOpen);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  // Where a dragged tab would land: `beforeId` null = end of the strip; `side` is which edge of that tab shows the line.
  const [dropAt, setDropAt] = useState<{ beforeId: string | null; side: "left" | "right" } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; tabId: string; anchor: HTMLElement } | null>(null);

  useEffect(() => {
    const reset = () => {
      setDraggedId(null);
      setDropAt(null);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, []);

  if (!pane) return null;

  const menuTab = menu ? pane.tabs.find((t) => t.id === menu.tabId) : undefined;
  const menuItems: TabContextMenuItem[] = menuTab
    ? [
        {
          key: "move",
          label: "Open in split screen",
          hint: "Open another tab first",
          disabled: paneCount <= 1 && pane.tabs.length <= 1,
          onSelect: () => splitTab(paneId, menuTab.id, "move"),
        },
        {
          key: "copy",
          label: "Open duplicate in split screen",
          onSelect: () => splitTab(paneId, menuTab.id, "copy"),
        },
      ]
    : [];

  const dropOnTab = (e: React.DragEvent, target: StudioTab) => {
    e.preventDefault();
    e.stopPropagation();
    const from = readTabDrag(e, store);
    setDropAt(null);
    setDraggedId(null);
    endTabDrag();
    if (!from) return;
    if (from.paneId === paneId) moveTab(paneId, from.tabId, target.id);
    else moveTabToPane(from.paneId, from.tabId, paneId, target.id);
  };

  const dropOnStrip = (e: React.DragEvent) => {
    if (!isTabDrag(e, store)) return;
    e.preventDefault();
    const from = readTabDrag(e, store);
    setDropAt(null);
    setDraggedId(null);
    endTabDrag();
    if (from && from.paneId !== paneId) moveTabToPane(from.paneId, from.tabId, paneId, null);
  };

  const activePane = activePaneId === paneId;
  const commitRename = () => {
    if (!editingId) return;
    renameTab(paneId, editingId, draft);
    setEditingId(null);
    setDraft("");
  };

  return (
    <div
      onClick={() => setActivePane(paneId)}
      onDragOver={(e) => {
        if (!isTabDrag(e, store)) return;
        const from = readTabDrag(e, store);
        // Same-pane drops on empty strip space stay a no-op; only another pane's tab can be appended here.
        if (from?.paneId === paneId) {
          setDropAt(null);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDropAt((cur) => (cur?.beforeId === null ? cur : { beforeId: null, side: "right" }));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null);
      }}
      onDrop={dropOnStrip}
      className={cn(
        "flex h-[38px] shrink-0 items-stretch overflow-x-auto border-b border-[var(--st-border)] bg-[var(--st-bar)]",
        activePane && "shadow-[inset_0_1px_0_var(--st-accent)]",
        dropAt && pane.tabs.length === 0 && "bg-[var(--st-accent-soft)]",
      )}
    >
      <StudioTooltip label={`Make pane ${paneIndex + 1} active`} className="shrink-0">
        <button
          onClick={() => setActivePane(paneId)}
          className={cn(
            "st-mono flex w-[42px] shrink-0 cursor-pointer items-center justify-center border-r border-[var(--st-border)] text-[10.5px] font-bold",
            activePane
              ? "bg-[var(--st-accent-soft)] text-[var(--st-accent)]"
              : "text-[var(--st-fg-faint)] hover:bg-[var(--st-row-hover)]",
          )}
        >
          P{paneIndex + 1}
        </button>
      </StudioTooltip>
      {pane.tabs.map((t) => {
        const active = t.id === pane.activeId;
        const label = tabLabel(t);
        const dot =
          t.kind === "sql"
            ? "bg-[var(--st-purple)]"
            : t.kind === "er"
              ? "bg-[var(--st-green)]"
              : active
                ? "bg-[var(--st-accent)]"
                : "bg-[var(--st-fg-faint)]";
        return (
          <div
            key={t.id}
            role="button"
            tabIndex={0}
            draggable
            title={`Open ${label}. Drag to reorder or onto another pane. Right-click for more. Double-click the name to rename.`}
            onDragStart={(e) => {
              setDraggedId(t.id);
              beginTabDrag(e, store, { paneId, tabId: t.id });
            }}
            onDragOver={(e) => {
              if (!isTabDrag(e, store)) return;
              const from = readTabDrag(e, store);
              if (from?.tabId === t.id) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "move";
              let side: "left" | "right" = "left";
              if (from?.paneId === paneId) {
                // Same-pane reorder lands the dragged tab at the target's index: left edge when moving left, right edge when moving right.
                const fromIdx = pane.tabs.findIndex((x) => x.id === from.tabId);
                const toIdx = pane.tabs.findIndex((x) => x.id === t.id);
                side = fromIdx !== -1 && fromIdx < toIdx ? "right" : "left";
              }
              setDropAt((cur) => (cur?.beforeId === t.id && cur.side === side ? cur : { beforeId: t.id, side }));
            }}
            onDrop={(e) => dropOnTab(e, t)}
            onDragEnd={() => {
              setDraggedId(null);
              setDropAt(null);
              endTabDrag();
            }}
            onContextMenu={(e) => {
              if (editingId === t.id) return;
              e.preventDefault();
              e.stopPropagation();
              setMenu({ x: e.clientX, y: e.clientY, tabId: t.id, anchor: e.currentTarget });
            }}
            onClick={() => setActive(paneId, t.id)}
            onKeyDown={(e) => {
              if (editingId === t.id) return;
              // Not when the key was pressed on a button inside the tab.
              if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                setActive(paneId, t.id);
              } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                setMenu({ x: rect.left, y: rect.bottom, tabId: t.id, anchor: e.currentTarget });
              }
            }}
            className={cn(
              "group relative flex cursor-pointer items-center gap-2 whitespace-nowrap border-r border-[var(--st-border)] pl-[13px] pr-2 text-[12.5px]",
              active
                ? "bg-[var(--st-panel)] font-[650] text-[var(--st-fg)] shadow-[inset_0_2px_0_var(--st-accent)]"
                : "text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
              draggedId === t.id && "opacity-50",
            )}
          >
            {dropAt && (dropAt.beforeId === t.id || (dropAt.beforeId === null && t.id === pane.tabs[pane.tabs.length - 1]?.id)) && (
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute inset-y-0 z-10 w-[2px] bg-[var(--st-accent)]",
                  dropAt.beforeId !== null && dropAt.side === "left" ? "left-0" : "right-0",
                )}
              />
            )}
            <span className={cn("h-[7px] w-[7px] shrink-0 rounded-[2px]", dot)} />
            {editingId === t.id ? (
              <input
                autoFocus
                value={draft}
                title="Rename this tab"
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitRename}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename();
                  if (e.key === "Escape") {
                    setEditingId(null);
                    setDraft("");
                  }
                }}
                className="h-6 w-[138px] rounded border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-1.5 text-xs text-[var(--st-fg)] outline-none"
              />
            ) : (
              <StudioTooltip label="Click to open. Drag to reorder or move to another pane. Right-click for more. Double-click to rename." className="min-w-0">
                <span
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingId(t.id);
                    setDraft(label);
                  }}
                  className="max-w-[170px] overflow-hidden text-ellipsis whitespace-nowrap"
                >
                  {label}
                </span>
              </StudioTooltip>
            )}
            {t.pinned && (
              <span title="Pinned tabs stay open until unpinned" className="st-mono text-[10px] text-[var(--st-accent)]">
                PIN
              </span>
            )}
            <StudioTooltip label={`${t.pinned ? "Unpin" : "Pin"} this tab`}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  togglePinTab(paneId, t.id);
                }}
                aria-label={`${t.pinned ? "Unpin" : "Pin"} ${label} tab`}
                className="ml-0.5 inline-flex h-[17px] w-[17px] cursor-pointer items-center justify-center rounded text-[var(--st-fg-faint)] opacity-0 hover:bg-[var(--st-border-s)] hover:text-[var(--st-fg)] group-hover:opacity-100"
              >
                <PinIcon />
              </button>
            </StudioTooltip>
            <StudioTooltip label="Duplicate this tab with the same state">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  duplicateTab(paneId, t.id);
                }}
                aria-label={`Duplicate ${label} tab`}
                className="inline-flex h-[17px] w-[17px] cursor-pointer items-center justify-center rounded text-[var(--st-fg-faint)] opacity-0 hover:bg-[var(--st-border-s)] hover:text-[var(--st-fg)] group-hover:opacity-100"
              >
                <CopyIcon />
              </button>
            </StudioTooltip>
            {!t.pinned && (
              <StudioTooltip label="Close this tab">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(paneId, t.id);
                  }}
                  aria-label={`Close ${label} tab`}
                  className="inline-flex h-[17px] w-[17px] cursor-pointer items-center justify-center rounded text-[var(--st-fg-faint)] hover:bg-[var(--st-border-s)] hover:text-[var(--st-fg)]"
                >
                  <XIcon />
                </button>
              </StudioTooltip>
            )}
          </div>
        );
      })}
      <StudioTooltip label="Open a table in this pane" className="shrink-0">
        <button
          onClick={(e) => {
            e.stopPropagation();
            setActivePane(paneId);
            setPaletteOpen(true);
          }}
          aria-label="Open a table in this pane"
          className="inline-flex w-[34px] shrink-0 cursor-pointer items-center justify-center text-[17px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
        >
          +
        </button>
      </StudioTooltip>
      <StudioTooltip label={closedTabs === 0 ? "No closed tabs to reopen" : "Reopen the last closed tab"} className="shrink-0">
        <button
          onClick={(e) => {
            e.stopPropagation();
            reopenClosedTab(paneId);
          }}
          disabled={closedTabs === 0}
          aria-label="Reopen last closed tab"
          className="inline-flex w-[34px] shrink-0 cursor-pointer items-center justify-center text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)] disabled:cursor-default disabled:opacity-40"
        >
          <ReopenIcon />
        </button>
      </StudioTooltip>
      <span className="flex-1" />
      {canClosePane && (
        <StudioTooltip label={`Close pane ${paneIndex + 1}`} className="shrink-0">
          <button
            onClick={(e) => {
              e.stopPropagation();
              closePane(paneId);
            }}
            aria-label={`Close pane ${paneIndex + 1}`}
            className="inline-flex w-[34px] shrink-0 cursor-pointer items-center justify-center border-l border-[var(--st-border)] text-[var(--st-fg-faint)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
          >
            <XIcon />
          </button>
        </StudioTooltip>
      )}
      {menu && menuTab && (
        <TabContextMenu x={menu.x} y={menu.y} items={menuItems} anchor={menu.anchor} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}
