import type { DragEvent } from "react";
import type { StoreApi } from "zustand";

/**
 * Tab drag-and-drop between panes (HTML5 drag events, no library).
 *
 * The dragged tab travels as `{ paneId, tabId }` JSON under a custom MIME type.
 * During `dragover` browsers only expose `dataTransfer.types` (never the data),
 * so a strip/pane recognises a tab drag by that type, and the drop handler
 * reads the payload. `active` remembers which workspace store the drag started
 * in, so a drag from another connection's workspace (its own store) is ignored
 * while hovering. The payload is validated against the target store on drop too.
 */
export const TAB_DRAG_MIME = "application/x-quipu-tab";

export interface TabDragPayload {
  paneId: string;
  tabId: string;
}

interface PaneLike {
  panes: { id: string; tabs: { id: string }[] }[];
}

let active: (TabDragPayload & { store: unknown }) | null = null;

export function beginTabDrag(e: DragEvent, store: unknown, payload: TabDragPayload) {
  active = { ...payload, store };
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData(TAB_DRAG_MIME, JSON.stringify(payload));
}

export function endTabDrag() {
  active = null;
}

/** True when the drag carries a tab (works in `dragover`, where only `types` is readable). */
export function isTabDrag(e: DragEvent, store: unknown): boolean {
  if (!Array.from(e.dataTransfer?.types ?? []).includes(TAB_DRAG_MIME)) return false;
  return !active || active.store === store;
}

/** The dragged tab, only if it exists in THIS store; otherwise null. */
export function readTabDrag<S extends PaneLike>(e: DragEvent, store: StoreApi<S>): TabDragPayload | null {
  if (!isTabDrag(e, store)) return null;
  let payload: TabDragPayload | null = active && active.store === store ? { paneId: active.paneId, tabId: active.tabId } : null;
  try {
    const raw = e.dataTransfer.getData(TAB_DRAG_MIME);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TabDragPayload>;
      if (typeof parsed.paneId === "string" && typeof parsed.tabId === "string") payload = { paneId: parsed.paneId, tabId: parsed.tabId };
    }
  } catch {
    /* fall back to the in-memory payload */
  }
  if (!payload) return null;
  const pane = store.getState().panes.find((p) => p.id === payload!.paneId);
  return pane?.tabs.some((t) => t.id === payload!.tabId) ? payload : null;
}

if (typeof window !== "undefined") {
  // The source element is often unmounted by the drop itself, so its own
  // dragend may never fire; a window listener (plus explicit calls in the
  // drop handlers) keeps `active` from going stale.
  window.addEventListener("dragend", endTabDrag);
  window.addEventListener("drop", endTabDrag);
}
