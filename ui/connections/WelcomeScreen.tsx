"use client";

import type { ReactNode } from "react";
import { MoonIcon, QuipuMarkIcon, SunIcon } from "../shared/icons";
import { StudioTooltip } from "../shared/ui";

// The full-screen "nothing open yet" layout: brand mark, the connections
// palette (passed in as children) and a keyboard-hint footer. None of
// TopBar.tsx's chrome is mounted at this point, so this screen carries its
// own theme toggle.

export function WelcomeScreen({
  reason,
  version,
  theme,
  onToggleTheme,
  children,
}: {
  reason?: string;
  version?: string;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="relative flex h-full w-full flex-col items-center overflow-hidden bg-[var(--st-bg)]">
      {/* One deliberately restrained departure from this app's otherwise
          fully flat surfaces — a low-opacity accent glow, built entirely
          from existing --st-* tokens so it holds up in both themes. */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(1100px 620px at 50% -8%, var(--st-accent-soft) 0%, transparent 62%)" }}
      />

      <div className="relative z-[1] flex shrink-0 items-center gap-2.5 self-end px-[18px] pt-4">
        {version && <span className="st-mono text-[10.5px] text-[var(--st-fg-faint)]">v{version}</span>}
        {onToggleTheme && (
          <StudioTooltip label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[var(--st-border)] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
            >
              {theme === "dark" ? <SunIcon size={13} /> : <MoonIcon size={13} />}
            </button>
          </StudioTooltip>
        )}
      </div>

      <div className="relative z-[1] mt-[10vh] flex min-h-0 w-full max-w-[660px] flex-1 flex-col px-6">
        <div className="mb-6 flex shrink-0 items-center justify-center gap-3">
          <QuipuMarkIcon size={34} />
          <h1 className="text-[25px] font-[680] tracking-[-0.03em] text-[var(--st-fg)]">Quipu</h1>
          <span className="rounded-full border border-[var(--st-border)] px-2 py-1 text-xs font-medium text-[var(--st-fg-muted)]">Community</span>
        </div>

        {reason === "CONNECTION_NOT_ACTIVE" && (
          <p className="mb-3 shrink-0 rounded-md bg-[var(--st-warn-bg)] px-3 py-1.5 text-center text-[12px] font-semibold text-[var(--st-warn)]">
            This connection needs to be reactivated.
          </p>
        )}

        {children}
      </div>

      <div className="relative z-[1] flex h-[42px] w-full shrink-0 items-center justify-center gap-5 border-t border-[var(--st-border)] bg-[var(--st-bg)]/90">
        {[
          ["↑↓", "navigate"],
          ["→←", "databases"],
          ["⏎", "open"],
          ["⌘1-9", "jump"],
          ["⇥", "commands"],
        ].map(([key, label]) => (
          <span key={key} className="inline-flex items-center gap-1.5 text-[11px] text-[var(--st-fg-faint)]">
            <span className="st-mono rounded-[4px] border border-[var(--st-border)] px-1.5 py-0.5 text-[10px] text-[var(--st-fg-muted)]">{key}</span>
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
