"use client";

import type { Dispatch, PointerEvent as ReactPointerEvent, RefObject, SetStateAction } from "react";
import { cn } from "../shared/cn";
import type { Card, DragState, Link } from "./types";
import { CARD_W } from "./layout";

type FieldHover = { table: string; field: string; refTable: string; refColumn: string; linkId: string; constraint: string; x: number; y: number };

export function TableCard({
  c,
  selected,
  related,
  dimmed,
  isDragging,
  startTableDrag,
  panMode,
  lastDragEndedAtRef,
  selectTable,
  focusTable,
  closeSearch,
  setContextMenu,
  setHoverTable,
  handCursor,
  flashTable,
  pinned,
  locked,
  fieldHover,
  setFieldHover,
  highlightField,
  drag,
  linksById,
  setExpanded,
}: {
  c: Card;
  selected: boolean;
  related: boolean;
  dimmed: boolean | string | null;
  isDragging: boolean;
  startTableDrag: (event: ReactPointerEvent, card: Card) => void;
  panMode: boolean;
  lastDragEndedAtRef: RefObject<number>;
  selectTable: (name: string) => void;
  focusTable: (name: string, zoom?: number) => void;
  closeSearch: (clearText?: boolean) => void;
  setContextMenu: Dispatch<SetStateAction<{ x: number; y: number; table: string } | null>>;
  setHoverTable: Dispatch<SetStateAction<string | null>>;
  handCursor: string;
  flashTable: string | null;
  pinned: Set<string>;
  locked: Set<string>;
  fieldHover: FieldHover | null;
  setFieldHover: Dispatch<SetStateAction<FieldHover | null>>;
  highlightField: { table: string; field: string } | null;
  drag: DragState | null;
  linksById: Map<string, Link>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
}) {
  return (
    <div
      data-er-control
      role="button"
      tabIndex={0}
      onPointerDown={(event) => startTableDrag(event, c)}
      onClick={(event) => {
        event.stopPropagation();
        if (panMode || Date.now() - lastDragEndedAtRef.current < 250) return;
        selectTable(c.name);
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (!panMode) focusTable(c.name, 1.08);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectTable(c.name);
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        selectTable(c.name);
        closeSearch();
        setContextMenu({ x: event.clientX, y: event.clientY, table: c.name });
      }}
      onMouseEnter={() => setHoverTable(c.name)}
      onMouseLeave={() => setHoverTable(null)}
      title={`${c.name}. Click to select, double-click to focus.`}
      aria-label={`Focus ${c.name} table`}
      className={cn(
        "absolute overflow-hidden rounded-[9px] border bg-[var(--st-sidebar)] shadow-[var(--st-card-shadow)] transition-[border-color,box-shadow,opacity,transform,left,top] duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--st-accent)]",
        panMode ? handCursor : "cursor-pointer",
        selected ? "border-[var(--st-accent)] shadow-[0_0_0_1px_var(--st-accent),var(--st-card-shadow)]" : "border-[var(--st-border-s)] hover:border-[var(--st-accent)]",
        flashTable === c.name && "st-er-table-flash",
      )}
      style={{
        left: c.x,
        top: c.y,
        width: CARD_W,
        opacity: dimmed ? 0.3 : 1,
        zIndex: selected ? 30 : related ? 18 : 5,
        transitionDuration: isDragging ? "0ms" : undefined,
      }}
    >
      <div className="flex items-center gap-2 border-b border-[var(--st-border)] bg-[var(--st-accent-soft)] px-[11px] py-2 text-[12.5px] font-[680] text-[var(--st-fg)]">
        <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{c.name}</span>
        {pinned.has(c.name) && <span className="st-mono text-[9px] text-[var(--st-accent)]">PIN</span>}
        {locked.has(c.name) && <span className="st-mono text-[9px] text-[var(--st-fg-faint)]">LOCK</span>}
      </div>
      {c.fields.map((f) => {
        const fkActive = fieldHover?.table === c.name && fieldHover.field === f.name;
        const refPkActive = fieldHover?.refTable === c.name && fieldHover.refColumn === f.name;
        const searchMatch = highlightField?.table === c.name && highlightField.field === f.name;
        return (
          <div
            key={f.name}
            onPointerDown={(event) => {
              if (!panMode && f.relationTo) event.stopPropagation();
            }}
            onMouseEnter={(event) => {
              if (panMode || drag?.type === "pan") return;
              if (!f.relationTo || !f.referencedColumn || !f.linkId) return;
              setFieldHover({
                table: c.name,
                field: f.name,
                refTable: f.relationTo,
                refColumn: f.referencedColumn,
                linkId: f.linkId,
                constraint: linksById.get(f.linkId)?.constraintName ?? `${c.name}_${f.name}_fkey`,
                x: event.clientX,
                y: event.clientY,
              });
            }}
            onMouseMove={(event) => {
              if (fieldHover?.table === c.name && fieldHover.field === f.name) {
                setFieldHover((current) => (current ? { ...current, x: event.clientX, y: event.clientY } : current));
              }
            }}
            onMouseLeave={() => setFieldHover(null)}
            onClick={(event) => {
              if (panMode) {
                event.stopPropagation();
                return;
              }
              if (f.relationTo) {
                event.stopPropagation();
                focusTable(f.relationTo, 1.1);
              }
            }}
            className={cn(
              "st-mono flex items-center gap-2 border-b border-[var(--st-border)] px-[11px] py-[5px] text-[11.5px] last:border-b-0",
              panMode ? handCursor : f.relationTo && "cursor-pointer hover:bg-[var(--st-row-hover)]",
              (fkActive || refPkActive || searchMatch) && "bg-[var(--st-accent-soft)]",
            )}
          >
            <span className={cn("w-[22px] text-[9px] font-bold", f.tag === "PK" ? "text-[var(--st-pk)]" : "text-[var(--st-fk)]")}>{f.tag}</span>
            <span className={cn(f.tag === "PK" ? "text-[var(--st-pk)]" : f.tag === "FK" ? "text-[var(--st-fk)]" : "text-[var(--st-fg-muted)]")}>
              {f.name}
            </span>
            {f.isUnique && <span className="ml-auto text-[9px] text-[var(--st-fg-faint)]">UQ</span>}
          </div>
        );
      })}
      {c.more > 0 && (
        <button
          onPointerDown={(event) => {
            if (!panMode) event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
            if (panMode) return;
            setExpanded((current) => new Set(current).add(c.name));
          }}
          className={cn("st-mono w-full px-[11px] py-[5px] text-left text-[11px] text-[var(--st-fg-faint)] hover:bg-[var(--st-row-hover)]", panMode ? handCursor : "cursor-pointer")}
        >
          +{c.more} more...
        </button>
      )}
    </div>
  );
}
