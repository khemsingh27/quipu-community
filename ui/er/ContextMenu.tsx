"use client";

import { useEffect } from "react";

export function ContextMenu({
  x,
  y,
  table,
  locked,
  pinned,
  onClose,
  onAction,
}: {
  x: number;
  y: number;
  table: string;
  locked: boolean;
  pinned: boolean;
  onClose: () => void;
  onAction: (action: "open" | "copy-name" | "copy-ddl" | "copy-columns" | "relationships" | "dependencies" | "focus" | "hide" | "pin" | "lock") => void;
}) {
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [onClose]);

  const item = "flex h-8 w-full cursor-pointer items-center px-3 text-left text-[12.5px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]";
  return (
    // A pointer-down on the menu must not reach the canvas, whose pointer-down
    // handler treats any diagram control as "clicked outside" and closes the menu
    // before the click lands.
    <div data-er-control onPointerDown={(event) => event.stopPropagation()} className="fixed z-[80] w-[210px] overflow-hidden rounded-[8px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] py-1 shadow-[var(--st-modal-shadow)]" style={{ left: x, top: y }}>
      <div className="st-mono border-b border-[var(--st-border)] px-3 py-2 text-[11px] text-[var(--st-fg-faint)]">{table}</div>
      <button className={item} onClick={() => onAction("open")}>Open Data</button>
      <button className={item} onClick={() => onAction("copy-name")}>Copy Table Name</button>
      <button className={item} onClick={() => onAction("copy-ddl")}>Copy CREATE TABLE</button>
      <button className={item} onClick={() => onAction("copy-columns")}>Copy Column List</button>
      <div className="my-1 h-px bg-[var(--st-border)]" />
      <button className={item} onClick={() => onAction("relationships")}>View Relationships</button>
      <button className={item} onClick={() => onAction("dependencies")}>Highlight Dependencies</button>
      <button className={item} onClick={() => onAction("focus")}>Focus Table</button>
      <button className={item} onClick={() => onAction("hide")}>Hide Table</button>
      <button className={item} onClick={() => onAction("pin")}>{pinned ? "Unpin Table" : "Pin Table"}</button>
      <button className={item} onClick={() => onAction("lock")}>{locked ? "Unlock Position" : "Lock Position"}</button>
    </div>
  );
}
