"use client";

import { useCallback, useEffect } from "react";
import type { SearchResult } from "./types";
import { CARD_W } from "./layout";
import { MAX_ZOOM, MIN_ZOOM, clamp } from "./zoom";
import { storageKey, storageWrite } from "./storage";
import type { ErdState } from "./useErdState";
import type { ErdDerived } from "./useErdDerived";

// The container size observer, the storage writes, and the callbacks for
// search, selection, fit, centring, zoom and snapping. The effects and
// callbacks are in the same order and keep the same dependencies as when
// they lived inline in ErdView.
export function useErdActions(st: ErdState, derived: ErdDerived, endpoint: string, loading: boolean, showToast: (msg: string) => void) {
  const {
    rootRef, rootReady, setContainerSize, positions, locked, pinned, search, setActiveSearchIndex,
    setSearchOpen, setSearch, setSelectedTable, setSelectedLink, setHighlightField, setFieldHover, setHoverLink,
    setContextMenu, setPanelCollapsed, setExpanded, containerSize, selectedTable, panelCollapsed, setViewport,
    fittedRef, fitRequest, setFlashTable, viewport, setGuide,
  } = st;
  const { models, diagram, cardByName, searchResults } = derived;

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setContainerSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [rootReady]);

  useEffect(() => storageWrite(storageKey(endpoint, "positions"), positions), [endpoint, positions]);
  useEffect(() => storageWrite(storageKey(endpoint, "locked"), [...locked]), [endpoint, locked]);
  useEffect(() => storageWrite(storageKey(endpoint, "pinned"), [...pinned]), [endpoint, pinned]);
  useEffect(() => setActiveSearchIndex(0), [search, searchResults.length]);

  const closeSearch = useCallback((clearText = false) => {
    setSearchOpen(false);
    setActiveSearchIndex(0);
    if (clearText) setSearch("");
  }, []);

  const clearInteraction = useCallback(() => {
    setSelectedTable(null);
    setSelectedLink(null);
    setHighlightField(null);
    setFieldHover(null);
    setHoverLink(null);
    setContextMenu(null);
    closeSearch();
  }, [closeSearch]);

  const selectTable = useCallback((name: string) => {
    setSelectedTable(name);
    setSelectedLink(null);
    setPanelCollapsed(false);
    setExpanded((current) => new Set(current).add(name));
    closeSearch();
  }, [closeSearch]);

  const fitToScreen = useCallback(() => {
    if (!containerSize.w || !containerSize.h) return;
    const panelW = selectedTable && !panelCollapsed ? 328 : 0;
    const usableW = Math.max(220, containerSize.w - panelW);
    const zoom = clamp(Math.min(usableW / (diagram.w + 80), containerSize.h / (diagram.h + 80)), MIN_ZOOM, 1.1);
    // diagram.minX/minY is the diagram's true top-left in world space — it's
    // 0 only when every table happens to sit at a non-negative coordinate.
    // Centering has to offset by it, or a diagram that grew to the
    // left/above origin (now allowed — see handlePointerMove) would frame
    // wrong once "Fit" is pressed.
    setViewport({
      zoom,
      x: (usableW - diagram.w * zoom) / 2 + 20 - diagram.minX * zoom,
      y: (containerSize.h - diagram.h * zoom) / 2 - diagram.minY * zoom,
    });
  }, [containerSize.h, containerSize.w, diagram.h, diagram.w, diagram.minX, diagram.minY, panelCollapsed, selectedTable]);

  useEffect(() => {
    if (!loading && models.length > 0 && containerSize.w && !fittedRef.current) {
      fittedRef.current = true;
      fitToScreen();
    }
  }, [containerSize.w, fitToScreen, loading, models.length]);

  useEffect(() => {
    if (fitRequest > 0) fitToScreen();
    // Only on a request: fitToScreen also changes when a card is dragged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRequest]);

  const centerTable = useCallback(
    (name: string, preferredZoom?: number) => {
      const card = cardByName.get(name);
      if (!card || !containerSize.w || !containerSize.h) return;
      const panelW = selectedTable && !panelCollapsed ? 328 : 0;
      const zoom = clamp(preferredZoom ?? Math.max(viewport.zoom, 0.92), MIN_ZOOM, MAX_ZOOM);
      const usableW = Math.max(220, containerSize.w - panelW);
      setViewport({
        zoom,
        x: usableW / 2 - (card.x + CARD_W / 2) * zoom,
        y: containerSize.h / 2 - (card.y + card.h / 2) * zoom,
      });
    },
    [cardByName, containerSize.h, containerSize.w, panelCollapsed, selectedTable, viewport.zoom],
  );

  const focusTable = useCallback(
    (name: string, zoom = 1.05) => {
      selectTable(name);
      setFlashTable(name);
      centerTable(name, zoom);
      window.setTimeout(() => setFlashTable((value) => (value === name ? null : value)), 900);
    },
    [centerTable, selectTable],
  );

  const selectSearchResult = useCallback(
    (result: SearchResult) => {
      closeSearch();
      setHighlightField(result.field ? { table: result.table, field: result.field } : null);
      setExpanded((current) => new Set(current).add(result.table));
      focusTable(result.table, 1.15);
      window.setTimeout(() => setHighlightField(null), 1400);
    },
    [closeSearch, focusTable],
  );

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(`Copied ${label}`);
      } catch {
        showToast(`Could not copy ${label}`);
      }
    },
    [showToast],
  );

  const setZoomAt = useCallback((nextZoom: number, clientX?: number, clientY?: number) => {
    setViewport((current) => {
      const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
      if (clientX == null || clientY == null || !rootRef.current) return { ...current, zoom };
      const rect = rootRef.current.getBoundingClientRect();
      const wx = (clientX - rect.left - current.x) / current.zoom;
      const wy = (clientY - rect.top - current.y) / current.zoom;
      return { zoom, x: clientX - rect.left - wx * zoom, y: clientY - rect.top - wy * zoom };
    });
  }, []);

  const snapPosition = useCallback(
    (name: string, x: number, y: number) => {
      const threshold = 10;
      let nx = x;
      let ny = y;
      const nextGuide: { x?: number; y?: number } = {};
      for (const c of diagram.cards) {
        if (c.name === name) continue;
        if (Math.abs(c.x - nx) < threshold) {
          nx = c.x;
          nextGuide.x = c.x;
        }
        if (Math.abs(c.y - ny) < threshold) {
          ny = c.y;
          nextGuide.y = c.y;
        }
      }
      const overlap = diagram.cards.find((c) => c.name !== name && nx < c.x + CARD_W && nx + CARD_W > c.x && ny < c.y + c.h && ny + 110 > c.y);
      if (overlap) ny = overlap.y + overlap.h + 14;
      setGuide(Object.keys(nextGuide).length ? nextGuide : null);
      return { x: nx, y: ny };
    },
    [diagram.cards],
  );

  return { closeSearch, clearInteraction, selectTable, fitToScreen, centerTable, focusTable, selectSearchResult, copyText, setZoomAt, snapPosition };
}

export type ErdActions = ReturnType<typeof useErdActions>;
