"use client";

import { cn } from "../shared/cn";

// The small label on connection and database rows (engine, mode, "Active").
// ui/structure/SchemaDesigner.tsx has its own Pill with a different size and
// tone list, so the two are not shared.

export function Pill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "accent" | "danger" }) {
  return (
    <span
      className={cn(
        "inline-flex h-[19px] shrink-0 items-center rounded-[5px] px-1.5 text-[9.5px] font-semibold",
        tone === "neutral" && "bg-[var(--st-neutral-bg)] text-[var(--st-fg-muted)]",
        tone === "accent" && "bg-[var(--st-accent-soft)] text-[var(--st-accent)]",
        tone === "danger" && "bg-[var(--st-danger-bg)] text-[var(--st-danger)]",
      )}
    >
      {children}
    </span>
  );
}
