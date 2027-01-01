// Small, single-purpose color helper — split out of ui/connections/ConnectionsView.tsx
// (where it started as a private helper for the engine badge) once a second
// place (the environment pill/picker) needed the same thing.

/** Hex color + alpha → an rgba() string, for overlaying a fixed brand/risk color onto a themed background (badges, pills, segmented pickers) without a dedicated CSS variable per color. */
export function hexA(hex: string, alpha: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
