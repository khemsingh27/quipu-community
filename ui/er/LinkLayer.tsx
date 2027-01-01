"use client";

import type { Dispatch, PointerEvent as ReactPointerEvent, RefObject, SetStateAction } from "react";
import { cn } from "../shared/cn";
import type { Card, Diagram, Link, Viewport } from "./types";
import { linkPath, pathMidpoint, sanitizeId } from "./layout";
import { MAX_ZOOM, MIN_ZOOM, clamp } from "./zoom";

export function LinkLayer({
  diagram,
  renderedLinks,
  cardByName,
  activeLinks,
  activeTable,
  activeLinkId,
  panMode,
  spaceDown,
  startPan,
  handActive,
  handCursor,
  lastDragEndedAtRef,
  setSelectedLink,
  setSelectedTable,
  setContextMenu,
  closeSearch,
  viewport,
  setViewport,
  containerSize,
  setHoverLink,
  guide,
}: {
  diagram: Diagram;
  renderedLinks: Link[];
  cardByName: Map<string, Card>;
  activeLinks: Set<string>;
  activeTable: string | null;
  activeLinkId: string | null;
  panMode: boolean;
  spaceDown: boolean;
  startPan: (event: ReactPointerEvent) => void;
  handActive: boolean;
  handCursor: string;
  lastDragEndedAtRef: RefObject<number>;
  setSelectedLink: Dispatch<SetStateAction<string | null>>;
  setSelectedTable: Dispatch<SetStateAction<string | null>>;
  setContextMenu: Dispatch<SetStateAction<{ x: number; y: number; table: string } | null>>;
  closeSearch: (clearText?: boolean) => void;
  viewport: Viewport;
  setViewport: Dispatch<SetStateAction<Viewport>>;
  containerSize: { w: number; h: number };
  setHoverLink: Dispatch<SetStateAction<string | null>>;
  guide: { x?: number; y?: number } | null;
}) {
  return (
    <svg width={diagram.w} height={diagram.h} className="absolute inset-0 overflow-visible">
      <defs>
        <filter id="st-er-glow" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="0" stdDeviation="3" floodColor="rgb(91,108,255)" floodOpacity="0.55" />
        </filter>
      </defs>
      {renderedLinks.map((l) => {
        const a = cardByName.get(l.from);
        const b = cardByName.get(l.to);
        if (!a || !b) return null;
        const active = activeLinks.has(l.id);
        const faded = (activeTable || activeLinkId) && !active;
        const path = linkPath(a, b);
        const mid = pathMidpoint(a, b);
        const id = `er_path_${sanitizeId(l.id)}`;
        return (
          <g
            key={l.id}
            data-er-control
            onPointerDown={(event) => {
              if (panMode || spaceDown || event.button === 1) startPan(event);
              else event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (panMode || Date.now() - lastDragEndedAtRef.current < 250) return;
              setSelectedLink(l.id);
              setSelectedTable(null);
              setContextMenu(null);
              closeSearch();
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              const focusZoom = clamp(Math.max(viewport.zoom, 0.92), MIN_ZOOM, MAX_ZOOM);
              setViewport({
                zoom: focusZoom,
                x: containerSize.w / 2 - mid.x * focusZoom,
                y: containerSize.h / 2 - mid.y * focusZoom,
              });
            }}
            onMouseEnter={() => setHoverLink(l.id)}
            onMouseLeave={() => setHoverLink(null)}
            className={cn("cursor-pointer", handActive && handCursor)}
          >
            <path d={path} fill="none" stroke="transparent" strokeWidth={16} opacity={0} />
            <path
              id={id}
              d={path}
              fill="none"
              stroke={active ? "var(--st-accent)" : "var(--st-er-line)"}
              strokeWidth={active ? 3.1 : 1.5}
              opacity={faded ? 0.16 : active ? 1 : 0.82}
              filter={active ? "url(#st-er-glow)" : undefined}
              className={active ? "st-er-link-active" : "transition-all duration-200"}
            />
            <text
              x={mid.x}
              y={mid.y - 7}
              textAnchor="middle"
              className="st-mono pointer-events-none select-none fill-[var(--st-fg-faint)] text-[10px]"
              opacity={faded ? 0.18 : 0.9}
            >
              {l.cardinality}
            </text>
            {active && (
              <circle r="3.5" fill="var(--st-accent)" opacity="0.9">
                <animateMotion dur="1.25s" repeatCount="indefinite">
                  <mpath href={`#${id}`} />
                </animateMotion>
              </circle>
            )}
          </g>
        );
      })}
      {guide?.x != null && <line x1={guide.x} x2={guide.x} y1={diagram.minY} y2={diagram.minY + diagram.h} stroke="var(--st-accent)" strokeDasharray="4 5" opacity="0.55" />}
      {guide?.y != null && <line x1={diagram.minX} x2={diagram.minX + diagram.w} y1={guide.y} y2={guide.y} stroke="var(--st-accent)" strokeDasharray="4 5" opacity="0.55" />}
    </svg>
  );
}
