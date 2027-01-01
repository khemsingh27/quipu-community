// Shared pointer-drag helper for horizontal resize handles — table column
// borders and split-pane dividers both just need "report the running delta
// from where the drag started until pointerup."
export function startDragResize(startX: number, onDelta: (deltaX: number) => void): void {
  const handleMove = (e: PointerEvent) => onDelta(e.clientX - startX);
  const handleUp = () => {
    window.removeEventListener("pointermove", handleMove);
    window.removeEventListener("pointerup", handleUp);
  };
  window.addEventListener("pointermove", handleMove);
  window.addEventListener("pointerup", handleUp);
}

export function startAxisResize(axis: "x" | "y", start: number, onDelta: (delta: number) => void): void {
  const handleMove = (e: PointerEvent) => onDelta((axis === "x" ? e.clientX : e.clientY) - start);
  const handleUp = () => {
    window.removeEventListener("pointermove", handleMove);
    window.removeEventListener("pointerup", handleUp);
  };
  window.addEventListener("pointermove", handleMove);
  window.addEventListener("pointerup", handleUp);
}
