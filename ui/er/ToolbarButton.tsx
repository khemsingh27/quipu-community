"use client";

import type { ReactNode } from "react";
import { StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";

export function ToolbarButton({ children, label, onClick, active = false }: { children: ReactNode; label: string; onClick: () => void; active?: boolean }) {
  return (
    // shrink-0: StudioTooltip's wrapper span sets min-width:0, which would
    // otherwise let these buttons compress/overlap in the toolbar's
    // overflow-x-auto row once space runs out — see the toolbar container in
    // Toolbar.tsx for the matching row-level fix.
    <StudioTooltip label={label} className="shrink-0">
      <button
        onClick={onClick}
        aria-pressed={active}
        className={cn(
          "h-[30px] cursor-pointer rounded-[7px] border border-[var(--st-border)] px-2.5 text-xs font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]",
          active && "border-[var(--st-accent)] bg-[var(--st-accent-soft)] text-[var(--st-accent)]",
        )}
      >
        {children}
      </button>
    </StudioTooltip>
  );
}
