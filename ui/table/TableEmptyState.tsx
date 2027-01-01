"use client";

import type { TableFilters } from "./FilterPanel";
import { EmptyTableIcon } from "../shared/icons";

// What the table grid shows when the page has no rows: "No rows", or
// "No rows match" with the active search and filter conditions and a button
// that clears them (not in the Query panel's isolate mode).

export function TableEmptyState({
  matchInfo,
  q,
  search,
  filters,
}: {
  matchInfo: { isolate: boolean } | null;
  q: string;
  search: (text: string) => void;
  filters: Pick<TableFilters, "active" | "activeJson" | "clear">;
}) {
  return (
    <>
      <span className="opacity-60">
        <EmptyTableIcon />
      </span>
      <span className="text-[13px]">
        {matchInfo?.isolate || q || filters.activeJson ? "No rows match" : "No rows"}
      </span>
      {!matchInfo?.isolate && (q || filters.activeJson) && (
        <>
          <span className="text-[11.5px]">
            {[q ? `search “${q}”` : "", filters.active.length ? `${filters.active.length} filter condition${filters.active.length === 1 ? "" : "s"}` : ""]
              .filter(Boolean)
              .join(" and ")}
          </span>
          <button
            type="button"
            onClick={() => {
              filters.clear();
              if (q) search("");
            }}
            className="mt-1 h-[28px] cursor-pointer rounded-[6px] border border-[var(--st-border)] px-3 text-[12px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
          >
            {filters.activeJson ? (q ? "Clear filters and search" : "Clear filters") : "Clear search"}
          </button>
        </>
      )}
    </>
  );
}
