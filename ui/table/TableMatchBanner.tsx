"use client";

import type { TableSqlMatchInfo } from "./TableSqlPanel";

// The strip under the toolbar while the table's Query panel highlights,
// isolates or replaces the rows: the mode tag, a summary, the
// "Hide non-matching" / "Show all rows" toggle, and Clear.

export function TableMatchBanner({ matchInfo }: { matchInfo: TableSqlMatchInfo }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2.5 border-b border-[var(--st-border)] bg-[var(--st-accent-soft)] px-3.5 text-[11.5px]">
      <span className="st-mono shrink-0 rounded-[4px] bg-[var(--st-accent)] px-1.5 py-0.5 text-[9.5px] font-bold tracking-[0.03em] text-white">
        {matchInfo.tag}
      </span>
      <span className="min-w-0 truncate text-[var(--st-fg-muted)]">{matchInfo.text}</span>
      <span className="flex-1" />
      {matchInfo.canIsolate && (
        <button
          onClick={matchInfo.onToggleIsolate}
          className="h-6 shrink-0 cursor-pointer rounded-[5px] border border-[var(--st-border)] px-2.5 text-[11px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
        >
          {matchInfo.isolate ? "Show all rows" : "Hide non-matching"}
        </button>
      )}
      <button
        onClick={matchInfo.onClear}
        className="h-6 shrink-0 cursor-pointer rounded-[5px] px-2.5 text-[11px] font-semibold text-[var(--st-fg-muted)] hover:text-[var(--st-fg)]"
      >
        Clear
      </button>
    </div>
  );
}
