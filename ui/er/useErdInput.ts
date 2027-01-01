"use client";

import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { useEffect } from "react";
import type { Card } from "./types";
import { isKeyPressFor } from "../shared/keys";
import { minimapPointToWorld } from "./MiniMap";
import type { ErdState } from "./useErdState";
import type { ErdDerived } from "./useErdDerived";
import type { ErdActions } from "./useErdActions";

// Pointer, wheel and keyboard input for the ER canvas. The pointer handlers
// are plain functions (new each render, as before); the keyboard listener is
// the last effect ErdView registers, exactly as when it was inline.
export function useErdInput(st: ErdState, derived: ErdDerived, actions: ErdActions) {
  const {
    rootRef, searchRef, spaceDown, setSpaceDown, panMode, setPanMode, viewport, setViewport, containerSize,
    locked, drag, setDrag, setGuide, setPositions, setHidden, setHoverTable, setSearchOpen, selectedTable,
    dragMovedRef, lastDragEndedAtRef,
  } = st;
  const { diagram } = derived;
  const { selectTable, snapPosition, setZoomAt, fitToScreen, clearInteraction, closeSearch } = actions;

  const startPan = (event: ReactPointerEvent) => {
    if (event.button !== 1 && !spaceDown && !(panMode && event.button === 0)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragMovedRef.current = false;
    setDrag({ type: "pan", startX: event.clientX, startY: event.clientY, originX: viewport.x, originY: viewport.y });
    event.preventDefault();
    event.stopPropagation();
  };

  const startTableDrag = (event: ReactPointerEvent, card: Card) => {
    if (panMode || spaceDown || event.button === 1) {
      startPan(event);
      return;
    }
    if (event.button !== 0 || locked.has(card.name)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragMovedRef.current = false;
    selectTable(card.name);
    setDrag({ type: "table", name: card.name, startX: event.clientX, startY: event.clientY, originX: card.x, originY: card.y });
    event.stopPropagation();
  };

  const handlePointerMove = (event: ReactPointerEvent) => {
    if (!drag) return;
    // The button was let go outside the canvas, where no pointerup reached it.
    if (event.buttons === 0) {
      handlePointerUp();
      return;
    }
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 3) dragMovedRef.current = true;
    if (drag.type === "table" && drag.name) {
      const dx = (event.clientX - drag.startX) / viewport.zoom;
      const dy = (event.clientY - drag.startY) / viewport.zoom;
      // No floor here on purpose: the canvas has no edge. A table dragged
      // above/left of wherever the diagram happens to start today must be
      // free to land at a negative x/y — buildDiagram's bounding box
      // (minX/minY) grows to include it, and the diagram wrapper/SVG below
      // render with unclipped overflow, so nothing about this is currently
      // truncated except this artificial clamp.
      const snapped = snapPosition(drag.name, drag.originX + dx, drag.originY + dy);
      setPositions((current) => ({ ...current, [drag.name!]: snapped }));
    } else if (drag.type === "pan") {
      setViewport((current) => ({ ...current, x: drag.originX + event.clientX - drag.startX, y: drag.originY + event.clientY - drag.startY }));
    } else if (drag.type === "minimap") {
      const point = minimapPointToWorld(event.clientX, event.clientY, diagram, rootRef.current);
      if (point) {
        setViewport((current) => ({
          ...current,
          x: containerSize.w / 2 - point.x * current.zoom,
          y: containerSize.h / 2 - point.y * current.zoom,
        }));
      }
    }
  };

  const handlePointerUp = () => {
    if (dragMovedRef.current) lastDragEndedAtRef.current = Date.now();
    setDrag(null);
    setGuide(null);
  };

  const handleWheel = (event: ReactWheelEvent) => {
    event.preventDefault();
    const factor = event.deltaY > 0 ? 0.9 : 1.1;
    setZoomAt(viewport.zoom * factor, event.clientX, event.clientY);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isKeyPressFor(rootRef.current, event) || document.body.classList.contains("st-menu-open")) return;
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.isContentEditable) || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "");
      // Single-key shortcuts: not while typing, and not with ⌘/Ctrl/Alt, which belong to the browser.
      const plain = !typing && !event.metaKey && !event.ctrlKey && !event.altKey;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchRef.current?.focus();
        setSearchOpen(true);
      } else if ((event.metaKey || event.ctrlKey) && event.key === "0") {
        event.preventDefault();
        fitToScreen();
      } else if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        clearInteraction();
        setHoverTable(null);
        closeSearch(true);
        searchRef.current?.blur();
        setPanMode(false);
        setSpaceDown(false);
      } else if (plain && event.key === "Delete" && selectedTable) {
        setHidden((current) => new Set(current).add(selectedTable));
        clearInteraction();
      } else if (plain && event.key === " " && !target?.closest("button")) {
        event.preventDefault();
        setSpaceDown(true);
      } else if (plain && event.key.toLowerCase() === "h") {
        event.preventDefault();
        setPanMode((current) => !current);
      } else if (plain && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        const step = event.shiftKey ? 90 : 36;
        setViewport((current) => ({
          ...current,
          x: current.x + (event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0),
          y: current.y + (event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0),
        }));
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " ") setSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [clearInteraction, closeSearch, fitToScreen, selectedTable]);

  return { startPan, startTableDrag, handlePointerMove, handlePointerUp, handleWheel };
}
