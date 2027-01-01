"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import type { Diagram, Viewport } from "./types";
import { CARD_W } from "./layout";

export function minimapPointToWorld(clientX: number, clientY: number, diagram: Diagram, root: HTMLDivElement | null): { x: number; y: number } | null {
  const mini = root?.querySelector("[data-er-minimap]");
  const rect = mini?.getBoundingClientRect();
  if (!rect) return null;
  const pad = 10;
  const scale = Math.min((rect.width - pad * 2) / diagram.w, (rect.height - pad * 2) / diagram.h);
  const ox = (rect.width - diagram.w * scale) / 2;
  const oy = (rect.height - diagram.h * scale) / 2;
  // ox/oy locate world point (diagram.minX, diagram.minY) on the minimap,
  // not world (0, 0) — add the bounding box's origin back in, or clicking
  // the minimap of a diagram that grew into negative world space would
  // jump the main viewport to the wrong spot.
  return { x: (clientX - rect.left - ox) / scale + diagram.minX, y: (clientY - rect.top - oy) / scale + diagram.minY };
}

export function MiniMap({
  diagram,
  viewport,
  containerSize,
  onPointerDown,
}: {
  diagram: Diagram;
  viewport: Viewport;
  containerSize: { w: number; h: number };
  onPointerDown: (event: ReactPointerEvent) => void;
}) {
  const w = 220;
  const h = 150;
  const pad = 10;
  const scale = Math.min((w - pad * 2) / diagram.w, (h - pad * 2) / diagram.h);
  const ox = (w - diagram.w * scale) / 2;
  const oy = (h - diagram.h * scale) / 2;
  // Every world coordinate plotted on the minimap (cards, links, the
  // viewport rect below) is offset by diagram.minX/minY, since the
  // diagram's bounding box is no longer guaranteed to start at world (0, 0).
  const toMiniX = (worldX: number) => ox + (worldX - diagram.minX) * scale;
  const toMiniY = (worldY: number) => oy + (worldY - diagram.minY) * scale;
  const view = {
    x: toMiniX(-viewport.x / viewport.zoom),
    y: toMiniY(-viewport.y / viewport.zoom),
    w: (containerSize.w / viewport.zoom) * scale,
    h: (containerSize.h / viewport.zoom) * scale,
  };

  return (
    <div
      data-er-minimap
      data-er-control
      onPointerDown={onPointerDown}
      className="absolute bottom-4 right-4 z-30 cursor-crosshair overflow-hidden rounded-[9px] border border-[var(--st-border-s)] bg-[var(--st-sidebar)]/95 shadow-[var(--st-card-shadow)]"
      style={{ width: w, height: h }}
      aria-label="ER diagram minimap"
    >
      <svg width={w} height={h}>
        {diagram.links.map((l) => {
          const a = diagram.cards.find((c) => c.name === l.from);
          const b = diagram.cards.find((c) => c.name === l.to);
          if (!a || !b) return null;
          return (
            <line
              key={l.id}
              x1={toMiniX(a.x + CARD_W / 2)}
              y1={toMiniY(a.y + a.h / 2)}
              x2={toMiniX(b.x + CARD_W / 2)}
              y2={toMiniY(b.y + b.h / 2)}
              stroke="var(--st-er-line)"
              strokeWidth={0.75}
              strokeOpacity={0.45}
            />
          );
        })}
        {diagram.cards.map((c) => (
          <rect key={c.name} x={toMiniX(c.x)} y={toMiniY(c.y)} width={Math.max(3, CARD_W * scale)} height={Math.max(3, c.h * scale)} rx={2} fill="var(--st-accent-soft)" stroke="var(--st-border-s)" />
        ))}
        <rect x={view.x} y={view.y} width={view.w} height={view.h} fill="transparent" stroke="var(--st-accent)" strokeWidth={1.5} />
      </svg>
    </div>
  );
}
