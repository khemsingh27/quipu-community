// Who gets a key press. Every open database and every tab stays mounted while
// hidden, so a window key listener also runs in the ones nobody is looking at.

/** False for anything inside a display:none parent (a hidden tab, pane or workspace). */
export function isOnScreen(el: Element | null): boolean {
  return el !== null && el.getClientRects().length > 0;
}

/**
 * Is this key press meant for `el`? It must be on screen, and the focus must be
 * in its own pane. With the focus outside every pane (a toolbar button, or
 * nowhere) the active pane gets it, but a text field there keeps its own keys.
 */
export function isKeyPressFor(el: HTMLElement | null, e: KeyboardEvent): boolean {
  if (!isOnScreen(el)) return false;
  const pane = el!.closest("[data-pane]");
  if (!pane) return true;
  const target = e.target instanceof Element ? e.target : null;
  const focusedPane = target?.closest("[data-pane]");
  if (focusedPane) return focusedPane === pane;
  if (target?.matches("input, textarea, select, [contenteditable='true']")) return false;
  return pane.getAttribute("data-pane") === "active";
}

/**
 * Same, for closing `el` with Escape. Skipped when a dialog or menu already took
 * the key, and when the focus is inside another panel that closes on Escape
 * (marked data-escape-scope), so one press closes one thing.
 */
export function isEscapeFor(el: HTMLElement | null, e: KeyboardEvent): boolean {
  if (e.key !== "Escape" || e.defaultPrevented || document.body.classList.contains("st-menu-open")) return false;
  if (!isKeyPressFor(el, e)) return false;
  const scope = e.target instanceof Element ? e.target.closest("[data-escape-scope]") : null;
  return !scope || scope === el;
}
