"use client";

import type { Dispatch, SetStateAction } from "react";
import { StudioTooltip } from "../shared/ui";

// The 32px status footer of a table tab: row count, fetch time, selection
// count, rows per page and Prev/Next. While a query result replaces the
// table's rows it shows the result's row count instead.

// Selectable page sizes — capped at 200 to match drivers/sql-driver/rows.ts's own
// MAX_PAGE_SIZE; offering anything above that would silently get clamped
// server-side, which would just confuse whoever picked it.
const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];

export function TableFooter({
  resultGrid,
  total,
  rowsApi,
  selected,
  page,
  setPage,
  pageSize,
  setPageSize,
  rowsOnPage,
}: {
  resultGrid: { cells: unknown[] } | null;
  total: number;
  rowsApi: { durationMs: number | null };
  selected: Set<string>;
  page: number;
  setPage: Dispatch<SetStateAction<number>>;
  pageSize: number;
  setPageSize: Dispatch<SetStateAction<number>>;
  rowsOnPage: unknown[];
}) {
  const rangeStart = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = (page - 1) * pageSize + rowsOnPage.length;

  // The second check: a last page that is exactly full has no page after it.
  const onLastPage = rowsOnPage.length < pageSize || page * pageSize >= total;

  const pagerBtn =
    "h-[22px] cursor-pointer rounded-[5px] border border-[var(--st-border)] px-[9px] text-[11px] text-[var(--st-fg-faint)] enabled:hover:text-[var(--st-fg)] disabled:cursor-default disabled:opacity-60";

  return (
    <div className="st-tf flex h-8 shrink-0 items-center gap-4 overflow-hidden whitespace-nowrap border-t border-[var(--st-border)] bg-[var(--st-bar)] px-3.5 text-[11.5px] text-[var(--st-fg-muted)]">
      {resultGrid ? (
        <>
          <span className="st-mono">{resultGrid.cells.length} rows</span>
          <span className="min-w-0 truncate text-[var(--st-fg-faint)]">query result — paging and editing resume when you clear it</span>
        </>
      ) : (
        <>
          <span className="st-mono">{total} rows</span>
          {rowsApi.durationMs != null && <span className="st-tf-extra text-[var(--st-fg-faint)]">fetched in {rowsApi.durationMs} ms</span>}
          {selected.size > 0 && <span className="text-[var(--st-accent)]">{selected.size} selected</span>}
          <span className="flex-1" />
          <label className="flex items-center gap-1.5">
            <span className="st-tf-extra">Rows per page</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="st-mono h-[22px] cursor-pointer rounded-[5px] border border-[var(--st-border)] bg-[var(--st-input-bg)] px-1.5 text-[11px] text-[var(--st-fg)] outline-none"
              aria-label="Rows per page"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <StudioTooltip label={page <= 1 ? "Already on the first page" : "Go to the previous page"} side="top">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className={pagerBtn}>
              Prev
            </button>
          </StudioTooltip>
          <span className="st-mono">
            {rangeStart} – {rangeEnd}
          </span>
          <StudioTooltip label={onLastPage ? "No more rows after this page" : "Go to the next page"} side="top">
            <button disabled={onLastPage} onClick={() => setPage((p) => p + 1)} className={pagerBtn}>
              Next
            </button>
          </StudioTooltip>
        </>
      )}
    </div>
  );
}
