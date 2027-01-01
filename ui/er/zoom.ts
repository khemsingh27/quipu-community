// Zoom limits of the ER canvas and the clamp used with them.

// Lowered from 0.22 so "Fit to screen" can still frame a large, spread-out
// diagram (tables dragged far apart across the now-unbounded canvas)
// without hitting the zoom-out ceiling before everything is in view.
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 2.4;

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
