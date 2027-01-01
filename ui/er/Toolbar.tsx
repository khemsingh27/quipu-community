"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { HandIcon, SearchIcon } from "../shared/icons";
import { cn } from "../shared/cn";
import type { Diagram, LayoutMode, SearchResult, Viewport } from "./types";
import { ToolbarButton } from "./ToolbarButton";

export function Toolbar({
  searchWrapRef,
  searchRef,
  search,
  setSearch,
  searchOpen,
  setSearchOpen,
  searchResults,
  activeSearchIndex,
  setActiveSearchIndex,
  closeSearch,
  selectSearchResult,
  panMode,
  setPanMode,
  setZoomAt,
  viewport,
  setViewport,
  fitToScreen,
  requestFit,
  setPositions,
  hidden,
  setHidden,
  setExpanded,
  clearInteraction,
  layoutMode,
  setLayoutMode,
  diagram,
}: {
  searchWrapRef: RefObject<HTMLDivElement | null>;
  searchRef: RefObject<HTMLInputElement | null>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  searchOpen: boolean;
  setSearchOpen: Dispatch<SetStateAction<boolean>>;
  searchResults: SearchResult[];
  activeSearchIndex: number;
  setActiveSearchIndex: Dispatch<SetStateAction<number>>;
  closeSearch: (clearText?: boolean) => void;
  selectSearchResult: (result: SearchResult) => void;
  panMode: boolean;
  setPanMode: Dispatch<SetStateAction<boolean>>;
  setZoomAt: (nextZoom: number, clientX?: number, clientY?: number) => void;
  viewport: Viewport;
  setViewport: Dispatch<SetStateAction<Viewport>>;
  fitToScreen: () => void;
  /** Fit once the changes made in the same click are on the canvas. */
  requestFit: () => void;
  setPositions: Dispatch<SetStateAction<Record<string, { x: number; y: number }>>>;
  hidden: Set<string>;
  setHidden: Dispatch<SetStateAction<Set<string>>>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  clearInteraction: () => void;
  layoutMode: LayoutMode;
  setLayoutMode: Dispatch<SetStateAction<LayoutMode>>;
  diagram: Diagram;
}) {
  // overflow-x-auto: same laptop-width fallback as ui/shell/TopBar.tsx — every
  // control here is shrink-0 (search box, ToolbarButton, the layout
  // select) so the row scrolls instead of overlapping once it can't
  // all fit.
  return (
  <div className="relative z-20 flex h-[46px] shrink-0 items-center gap-2 overflow-x-auto border-b border-[var(--st-border)] bg-[var(--st-panel)] px-3">
    <div ref={searchWrapRef} className="relative w-[280px] shrink-0">
      <span className="pointer-events-none absolute left-[9px] top-1/2 -translate-y-1/2 text-[var(--st-fg-faint)]">
        <SearchIcon size={14} />
      </span>
      <input
        ref={searchRef}
        value={search}
        onFocus={() => setSearchOpen(true)}
        onChange={(event) => {
          setSearch(event.target.value);
          setSearchOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            closeSearch(true);
            event.currentTarget.blur();
          } else if (event.key === "Enter" && searchResults.length > 0) {
            event.preventDefault();
            selectSearchResult(searchResults[activeSearchIndex] ?? searchResults[0]);
          } else if (event.key === "ArrowDown" && searchResults.length > 0) {
            event.preventDefault();
            setSearchOpen(true);
            setActiveSearchIndex((current) => Math.min(searchResults.length - 1, current + 1));
          } else if (event.key === "ArrowUp" && searchResults.length > 0) {
            event.preventDefault();
            setActiveSearchIndex((current) => Math.max(0, current - 1));
          }
        }}
        placeholder="Search tables, columns, keys"
        className="h-[30px] w-full rounded-[7px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)] pl-[30px] pr-2.5 text-[12.5px] text-[var(--st-fg)] outline-none"
      />
      {searchOpen && search.trim() && (
        <div className="absolute left-0 top-[35px] z-50 max-h-[310px] w-[390px] overflow-y-auto rounded-[9px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] p-1.5 shadow-[var(--st-modal-shadow)]">
          {searchResults.length ? (
            searchResults.map((result, index) => (
              <button
                key={result.id}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveSearchIndex(index)}
                onClick={() => selectSearchResult(result)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-3 rounded-[7px] px-2.5 py-2 text-left hover:bg-[var(--st-accent-soft)]",
                  index === activeSearchIndex && "bg-[var(--st-accent-soft)]",
                )}
              >
                <span className="st-mono w-[58px] shrink-0 text-[10px] font-bold uppercase text-[var(--st-accent)]">{result.kind}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-[650] text-[var(--st-fg)]">{result.title}</span>
                  <span className="block truncate text-[11.5px] text-[var(--st-fg-muted)]">{result.subtitle}</span>
                </span>
              </button>
            ))
          ) : (
            <div className="px-2.5 py-2 text-[12px] text-[var(--st-fg-muted)]">No matches</div>
          )}
        </div>
      )}
    </div>
    <ToolbarButton
      onClick={() => setPanMode((current) => !current)}
      label={panMode ? "Hand pan is on. Drag anywhere to move the diagram. Shortcut: H" : "Hand pan. Drag anywhere to move the diagram. Shortcut: H"}
      active={panMode}
    >
      <span className="inline-flex items-center gap-1.5">
        <HandIcon size={14} />
        <span>Hand</span>
      </span>
    </ToolbarButton>
    <ToolbarButton onClick={() => setZoomAt(viewport.zoom * 1.14)} label="Zoom in">+</ToolbarButton>
    <ToolbarButton onClick={() => setZoomAt(viewport.zoom / 1.14)} label="Zoom out">-</ToolbarButton>
    <ToolbarButton onClick={fitToScreen} label="Fit screen">Fit</ToolbarButton>
    <ToolbarButton onClick={() => setViewport((v) => ({ ...v, zoom: 1 }))} label="100 percent">100%</ToolbarButton>
    <ToolbarButton
      onClick={() => {
        setPositions({});
        setHidden(new Set());
        setExpanded(new Set());
        clearInteraction();
        requestFit();
      }}
      label="Reset diagram"
    >
      Reset
    </ToolbarButton>
    <select
      value={layoutMode}
      onChange={(event) => {
        setLayoutMode(event.target.value as LayoutMode);
        setPositions({});
        clearInteraction();
      }}
      className="h-[30px] shrink-0 cursor-pointer rounded-[7px] border border-[var(--st-border)] bg-[var(--st-input-bg)] px-2 text-xs text-[var(--st-fg)] outline-none"
      aria-label="ER diagram layout"
    >
      <option value="hierarchical">Hierarchical</option>
      <option value="horizontal">Horizontal</option>
      <option value="vertical">Vertical</option>
      <option value="force">Force Directed</option>
      <option value="compact">Compact</option>
      <option value="grid">Grid</option>
    </select>
    <span className="flex-1" />
    {hidden.size > 0 && <ToolbarButton onClick={() => setHidden(new Set())} label="Show hidden tables">Show hidden ({hidden.size})</ToolbarButton>}
    <span className="st-mono shrink-0 text-[11.5px] text-[var(--st-fg-faint)]">{diagram.cards.length} tables · {Math.round(viewport.zoom * 100)}%</span>
  </div>

  );
}
