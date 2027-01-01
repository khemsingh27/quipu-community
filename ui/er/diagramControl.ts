// Cards, links, the minimap and the context menu carry data-er-control; the
// canvas ignores presses that start on them.
export function hasDiagramControl(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest("[data-er-control]"));
}
