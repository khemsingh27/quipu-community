"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../shared/cn";

export interface TabContextMenuItem {
  key: string;
  label: string;
  /** Short note shown on the right, e.g. why the item is disabled. */
  hint?: string;
  disabled?: boolean;
  onSelect: () => void;
}

const MARGIN = 8;

/**
 * Small generic context menu: opens at a viewport point, clamps itself inside
 * the viewport, and closes on Escape / outside click / scroll / resize / blur
 * or after an item is chosen. Rendered inside the nearest `.quipu` root so
 * the `--st-*` theme tokens apply (a body portal would lose them).
 */
export function TabContextMenu({
  x,
  y,
  items,
  anchor,
  onClose,
}: {
  x: number;
  y: number;
  items: TabContextMenuItem[];
  /** Element the menu was opened from; used to find the theme root and to restore focus. */
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const root = anchor?.closest<HTMLElement>(".quipu-community") ?? null;

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN)),
      top: Math.max(MARGIN, Math.min(y, window.innerHeight - height - MARGIN)),
    });
  }, [x, y, items.length]);

  useEffect(() => {
    document.body.classList.add("st-menu-open");
    return () => document.body.classList.remove("st-menu-open");
  }, []);

  // Focus only once the menu is visible (a hidden element can't take focus).
  const placed = pos !== null;
  useEffect(() => {
    if (!placed) return;
    const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])');
    (first ?? menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]'))?.focus();
  }, [placed]);

  useEffect(() => {
    const close = () => onClose();
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);

  const focusable = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const els = focusable();
    const at = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      if (anchor?.isConnected) anchor.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!els.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      els[(at + step + els.length) % els.length].focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      els[e.key === "Home" ? 0 : els.length - 1]?.focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      onClose();
    }
  };

  const choose = (item: TabContextMenuItem) => {
    if (item.disabled) return;
    onClose();
    item.onSelect();
  };

  const menu = (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Tab actions"
      onKeyDown={onKeyDown}
      // React events bubble through portals to the tab strip / pane that opened the menu, which would re-activate that pane.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos?.left ?? x, top: pos?.top ?? y, visibility: pos ? "visible" : "hidden" }}
      className="fixed z-[200] min-w-[200px] max-w-[min(320px,calc(100vw-16px))] rounded-[8px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] p-1 text-[12.5px] text-[var(--st-fg)] shadow-[var(--st-card-shadow)]"
    >
      {items.map((item) => (
        <div
          key={item.key}
          role="menuitem"
          tabIndex={-1}
          aria-disabled={item.disabled || undefined}
          title={item.disabled ? item.hint : undefined}
          onClick={() => choose(item)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              choose(item);
            }
          }}
          onMouseMove={(e) => {
            if (document.activeElement !== e.currentTarget) e.currentTarget.focus();
          }}
          className={cn(
            "flex items-center justify-between gap-4 rounded-[6px] px-2.5 py-[6px] outline-none",
            item.disabled
              ? "cursor-default text-[var(--st-fg-faint)]"
              : "cursor-pointer focus:bg-[var(--st-accent-soft)] hover:bg-[var(--st-accent-soft)]",
          )}
        >
          <span className="whitespace-nowrap">{item.label}</span>
          {item.disabled && item.hint && <span className="whitespace-nowrap text-[11px] text-[var(--st-fg-faint)]">{item.hint}</span>}
        </div>
      ))}
    </div>
  );

  return createPortal(menu, root ?? document.body);
}
