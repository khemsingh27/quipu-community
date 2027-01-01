"use client";

import { useSchemaChanged } from "../api/schemaEvents";
import { useStudioApi, useStudioConfig } from "../api/transport";
import { useStudio } from "../state/store";
import { StudioLoading, StudioError } from "../shared/ui";
import { cn } from "../shared/cn";
import type { SchemaModel } from "./types";
import { CARD_W } from "./layout";
import { scalarFields } from "./modelFields";
import { createTableSql } from "./sql";
import { hasDiagramControl } from "./diagramControl";
import { MiniMap, minimapPointToWorld } from "./MiniMap";
import { SidePanel } from "./SidePanel";
import { ContextMenu } from "./ContextMenu";
import { Toolbar } from "./Toolbar";
import { LinkLayer } from "./LinkLayer";
import { TableCard } from "./TableCard";
import { useErdState } from "./useErdState";
import { useErdDerived } from "./useErdDerived";
import { useErdActions } from "./useErdActions";
import { useErdInput } from "./useErdInput";

// Interactive ER diagram viewer. The visual language is intentionally the same
// as the original studio: table cards, PK/FK tags, accent-soft headers, and
// muted bezier links. This file only upgrades navigation and discoverability.
// State, derived data, callbacks and input handling live in the useErd* hooks,
// called below in the same order the inline hooks used to run.

interface SchemaAllResponse {
  models: SchemaModel[];
}

export function ErdView() {
  const { endpoint } = useStudioConfig();
  const { data, loading, error, refetch } = useStudioApi<SchemaAllResponse>("/schema");
  useSchemaChanged(() => void refetch({ silent: true }));
  const openTable = useStudio((s) => s.openTable);
  const showToast = useStudio((s) => s.showToast);
  const engine = useStudio((s) => s.engine);

  const st = useErdState(endpoint);
  const derived = useErdDerived(data, st);
  const actions = useErdActions(st, derived, endpoint, loading, showToast);
  const { startPan, startTableDrag, handlePointerMove, handlePointerUp, handleWheel } = useErdInput(st, derived, actions);

  const {
    rootRef, attachRootRef, searchWrapRef, searchRef, layoutMode, setLayoutMode, setPositions, locked, setLocked,
    pinned, setPinned, hidden, setHidden, setExpanded, viewport, setViewport, containerSize, hoverTable, setHoverTable,
    setHoverLink, selectedTable, setSelectedTable, setSelectedLink, highlightField, fieldHover, setFieldHover, flashTable,
    panelCollapsed, setPanelCollapsed, drag, setDrag, guide, search, setSearch, searchOpen, setSearchOpen,
    activeSearchIndex, setActiveSearchIndex, spaceDown, panMode, setPanMode, contextMenu, setContextMenu, lastDragEndedAtRef, setFitRequest,
  } = st;
  const { modelByName, diagram, cardByName, linksById, selectedModel, activeLinkId, activeTable, connectedTables, activeLinks, searchResults } = derived;
  const { closeSearch, clearInteraction, selectTable, fitToScreen, focusTable, selectSearchResult, copyText, setZoomAt } = actions;

  if (loading) return <StudioLoading />;
  if (error && !data?.models)
    return (
      <div className="p-4">
        <StudioError msg={error} />
      </div>
    );

  const visibleWorld = {
    x: -viewport.x / viewport.zoom - 400,
    y: -viewport.y / viewport.zoom - 400,
    w: (containerSize.w || 1200) / viewport.zoom + 800,
    h: (containerSize.h || 800) / viewport.zoom + 800,
  };
  const renderedCards = diagram.cards.filter((c) => {
    const important = selectedTable === c.name || hoverTable === c.name || connectedTables.has(c.name) || pinned.has(c.name);
    return important || (c.x < visibleWorld.x + visibleWorld.w && c.x + CARD_W > visibleWorld.x && c.y < visibleWorld.y + visibleWorld.h && c.y + c.h > visibleWorld.y);
  });
  const renderedCardNames = new Set(renderedCards.map((c) => c.name));
  const renderedLinks = diagram.links.filter((l) => renderedCardNames.has(l.from) || renderedCardNames.has(l.to) || activeLinks.has(l.id));
  const handActive = panMode || spaceDown || drag?.type === "pan";
  const handCursor = drag?.type === "pan" ? "cursor-grabbing" : "cursor-grab";

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-[var(--st-panel)]"
      onPointerDownCapture={(event) => {
        if (searchWrapRef.current && event.target instanceof Node && !searchWrapRef.current.contains(event.target)) closeSearch();
      }}
    >
      <Toolbar
        searchWrapRef={searchWrapRef}
        searchRef={searchRef}
        search={search}
        setSearch={setSearch}
        searchOpen={searchOpen}
        setSearchOpen={setSearchOpen}
        searchResults={searchResults}
        activeSearchIndex={activeSearchIndex}
        setActiveSearchIndex={setActiveSearchIndex}
        closeSearch={closeSearch}
        selectSearchResult={selectSearchResult}
        panMode={panMode}
        setPanMode={setPanMode}
        setZoomAt={setZoomAt}
        viewport={viewport}
        setViewport={setViewport}
        fitToScreen={fitToScreen}
        requestFit={() => setFitRequest((n) => n + 1)}
        setPositions={setPositions}
        hidden={hidden}
        setHidden={setHidden}
        setExpanded={setExpanded}
        clearInteraction={clearInteraction}
        layoutMode={layoutMode}
        setLayoutMode={setLayoutMode}
        diagram={diagram}
      />
      <div className="flex min-h-0 flex-1">
        <div
          ref={attachRootRef}
          className={cn("relative min-w-0 flex-1 overflow-hidden bg-[var(--st-er-bg)] outline-none", handActive && handCursor)}
          tabIndex={0}
          onPointerDown={(event) => {
            const control = hasDiagramControl(event.target);
            if (!control) {
              clearInteraction();
            } else {
              setContextMenu(null);
            }
            if (!control && (event.button === 1 || panMode || spaceDown)) {
              startPan(event);
            }
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          onContextMenu={(event) => {
            if (!hasDiagramControl(event.target)) {
              event.preventDefault();
              clearInteraction();
            }
          }}
          onDoubleClick={(event) => {
            if (!hasDiagramControl(event.target)) setZoomAt(viewport.zoom * 1.24, event.clientX, event.clientY);
          }}
          aria-label="Interactive ER diagram canvas"
        >
          <div
            className="absolute left-0 top-0"
            style={{
              width: diagram.w,
              height: diagram.h,
              transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
              transformOrigin: "0 0",
            }}
          >
            <LinkLayer
              diagram={diagram}
              renderedLinks={renderedLinks}
              cardByName={cardByName}
              activeLinks={activeLinks}
              activeTable={activeTable}
              activeLinkId={activeLinkId}
              panMode={panMode}
              spaceDown={spaceDown}
              startPan={startPan}
              handActive={handActive}
              handCursor={handCursor}
              lastDragEndedAtRef={lastDragEndedAtRef}
              setSelectedLink={setSelectedLink}
              setSelectedTable={setSelectedTable}
              setContextMenu={setContextMenu}
              closeSearch={closeSearch}
              viewport={viewport}
              setViewport={setViewport}
              containerSize={containerSize}
              setHoverLink={setHoverLink}
              guide={guide}
            />

            {renderedCards.map((c) => {
              const selected = selectedTable === c.name;
              const related = connectedTables.has(c.name) || pinned.has(c.name);
              const dimmed = (activeTable || activeLinkId) && !related && !selected;
              const isDragging = drag?.type === "table" && drag.name === c.name;
              return (
                <TableCard
                  key={c.name}
                  c={c}
                  selected={selected}
                  related={related}
                  dimmed={dimmed}
                  isDragging={isDragging}
                  startTableDrag={startTableDrag}
                  panMode={panMode}
                  lastDragEndedAtRef={lastDragEndedAtRef}
                  selectTable={selectTable}
                  focusTable={focusTable}
                  closeSearch={closeSearch}
                  setContextMenu={setContextMenu}
                  setHoverTable={setHoverTable}
                  handCursor={handCursor}
                  flashTable={flashTable}
                  pinned={pinned}
                  locked={locked}
                  fieldHover={fieldHover}
                  setFieldHover={setFieldHover}
                  highlightField={highlightField}
                  drag={drag}
                  linksById={linksById}
                  setExpanded={setExpanded}
                />
              );
            })}
          </div>

          <MiniMap
            diagram={diagram}
            viewport={viewport}
            containerSize={containerSize}
            onPointerDown={(event) => {
              event.stopPropagation();
              const point = minimapPointToWorld(event.clientX, event.clientY, diagram, rootRef.current);
              if (point) {
                setViewport((current) => ({
                  ...current,
                  x: containerSize.w / 2 - point.x * current.zoom,
                  y: containerSize.h / 2 - point.y * current.zoom,
                }));
              }
              setDrag({ type: "minimap", startX: event.clientX, startY: event.clientY, originX: viewport.x, originY: viewport.y });
            }}
          />

          {fieldHover && (
            <div
              className="pointer-events-none fixed z-[70] max-w-[260px] rounded-[7px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] px-3 py-2 text-[11.5px] text-[var(--st-fg)] shadow-[var(--st-card-shadow)]"
              style={{ left: fieldHover.x + 14, top: fieldHover.y + 14 }}
            >
              <div className="font-[700] text-[var(--st-fk)]">Foreign key</div>
              <div className="mt-1 text-[var(--st-fg-muted)]">References {fieldHover.refTable}.{fieldHover.refColumn}</div>
              <div className="st-mono mt-1 text-[10.5px] text-[var(--st-fg-faint)]">{fieldHover.constraint}</div>
            </div>
          )}

          {contextMenu && (
            <ContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              table={contextMenu.table}
              locked={locked.has(contextMenu.table)}
              pinned={pinned.has(contextMenu.table)}
              onClose={() => setContextMenu(null)}
              onAction={(action) => {
                const table = contextMenu.table;
                const model = modelByName.get(table);
                if (action === "open") openTable(table);
                if (action === "copy-name") void copyText(table, "table name");
                if (action === "copy-ddl" && model) void copyText(createTableSql(model, modelByName, engine), "CREATE TABLE");
                if (action === "copy-columns" && model) void copyText(scalarFields(model).map((f) => f.name).join(", "), "column list");
                if (action === "relationships") focusTable(table, 1.08);
                if (action === "dependencies") focusTable(table, 1.08);
                if (action === "focus") focusTable(table, 1.15);
                if (action === "hide") {
                  setHidden((current) => new Set(current).add(table));
                  setSelectedTable(null);
                }
                if (action === "pin") setPinned((current) => toggleSet(current, table));
                if (action === "lock") setLocked((current) => toggleSet(current, table));
                setContextMenu(null);
              }}
            />
          )}
        </div>

        {selectedModel && (
          <SidePanel
            model={selectedModel}
            links={diagram.links}
            modelByName={modelByName}
            collapsed={panelCollapsed}
            onCollapse={() => setPanelCollapsed((x) => !x)}
            onClearSelection={clearInteraction}
            onOpenData={() => openTable(selectedModel.name)}
            onFocusTable={focusTable}
          />
        )}
      </div>
    </div>
  );
}

function toggleSet<T>(current: Set<T>, value: T): Set<T> {
  const next = new Set(current);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}
