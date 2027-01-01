"use client";

import { useCallback, useRef, useState } from "react";
import type { DragState, LayoutMode, Viewport } from "./types";
import { storageReadFor } from "./storage";

// Every ref and piece of state the ER diagram owns, in the order ErdView
// declared them. ErdView calls this before any memo or effect, so React sees
// the same hook sequence as when these lines lived inline.
export function useErdState(endpoint: string) {
  const rootRef = useRef<HTMLDivElement>(null);
  // The canvas root only renders once the schema has finished loading (the
  // component returns early for the loading/error states, before this ref's
  // div exists) — so a plain mount-time effect would capture rootRef.current
  // as null forever. This flips true the moment the ref callback below
  // actually attaches a node, letting the ResizeObserver effect depend on it
  // and re-run once there's a real element to measure.
  const [rootReady, setRootReady] = useState(false);
  const attachRootRef = useCallback((node: HTMLDivElement | null) => {
    rootRef.current = node;
    if (node) setRootReady(true);
  }, []);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("hierarchical");
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>(() => storageReadFor(endpoint, "positions", {}));
  const [locked, setLocked] = useState<Set<string>>(() => new Set(storageReadFor<string[]>(endpoint, "locked", [])));
  const [pinned, setPinned] = useState<Set<string>>(() => new Set(storageReadFor<string[]>(endpoint, "pinned", [])));
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 });
  const [hoverTable, setHoverTable] = useState<string | null>(null);
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [selectedLink, setSelectedLink] = useState<string | null>(null);
  const [highlightField, setHighlightField] = useState<{ table: string; field: string } | null>(null);
  const [fieldHover, setFieldHover] = useState<{ table: string; field: string; refTable: string; refColumn: string; linkId: string; constraint: string; x: number; y: number } | null>(null);
  const [flashTable, setFlashTable] = useState<string | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [guide, setGuide] = useState<{ x?: number; y?: number } | null>(null);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const [spaceDown, setSpaceDown] = useState(false);
  const [panMode, setPanMode] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; table: string } | null>(null);
  const fittedRef = useRef(false);
  // Goes up when Reset asks for a fit; the fit has to wait for the diagram that Reset leaves behind.
  const [fitRequest, setFitRequest] = useState(0);
  const dragMovedRef = useRef(false);
  const lastDragEndedAtRef = useRef(0);

  return {
    rootRef, rootReady, attachRootRef, searchWrapRef, searchRef,
    layoutMode, setLayoutMode, positions, setPositions, locked, setLocked, pinned, setPinned,
    hidden, setHidden, expanded, setExpanded, viewport, setViewport, containerSize, setContainerSize,
    hoverTable, setHoverTable, hoverLink, setHoverLink, selectedTable, setSelectedTable, selectedLink, setSelectedLink,
    highlightField, setHighlightField, fieldHover, setFieldHover, flashTable, setFlashTable,
    panelCollapsed, setPanelCollapsed, drag, setDrag, guide, setGuide,
    search, setSearch, searchOpen, setSearchOpen, activeSearchIndex, setActiveSearchIndex,
    spaceDown, setSpaceDown, panMode, setPanMode, contextMenu, setContextMenu,
    fittedRef, fitRequest, setFitRequest, dragMovedRef, lastDragEndedAtRef,
  };
}

export type ErdState = ReturnType<typeof useErdState>;
