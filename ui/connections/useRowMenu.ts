"use client";

import { useEffect, useState } from "react";
import type { RowMenuState } from "./connectionsTypes";

/** State of the row context menu. While it is open, a click, scroll, resize or Escape anywhere closes it. */
export function useRowMenu() {
  const [rowMenu, setRowMenu] = useState<RowMenuState>(null);

  useEffect(() => {
    if (!rowMenu) return;
    const close = () => setRowMenu(null);
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [rowMenu]);

  return { rowMenu, setRowMenu };
}
