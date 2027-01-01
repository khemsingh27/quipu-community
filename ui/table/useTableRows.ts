"use client";

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useStudioApi } from "../api/transport";
import { useTableFilters } from "./FilterPanel";
import type { SchemaResponse } from "../shared/schema";

// Which rows a table tab shows: the search text, column filters, sort and
// paging state, the rows request built from them, and the rows of the
// current page.

interface RowsResponse {
  rows: Record<string, unknown>[];
  page: number;
  pageSize: number;
  total: number;
}

const DEFAULT_PAGE_SIZE = 100;

export function useTableRows({
  modelName,
  schema,
  setSelected,
}: {
  modelName: string;
  schema: { data: Partial<SchemaResponse> | null };
  /** TableView's row selection; a change to the search or the applied filters clears it. */
  setSelected: Dispatch<SetStateAction<Set<string>>>;
}) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [sortBy, setSortBy] = useState("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const lastRows = useRef<Partial<RowsResponse> | null>(null);
  // Column filters (ui/table/FilterPanel.tsx): changing the applied set restarts
  // paging and drops the row selection, like a new search does.
  const filters = useTableFilters(schema.data?.model?.fields, () => {
    setPage(1);
    setSelected(new Set());
  });
  // Rows ticked before the search are no longer on screen, so "Delete selected"
  // must not still count them.
  const search = (text: string) => {
    setQ(text);
    setPage(1);
    setSelected(new Set());
  };

  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (q) qs.set("q", q);
  if (filters.activeJson) qs.set("filters", filters.activeJson);
  if (sortBy) {
    qs.set("sortBy", sortBy);
    qs.set("sortDir", sortDir);
  }
  const rowsApi = useStudioApi<RowsResponse>(`/${encodeURIComponent(modelName)}/rows?${qs.toString()}`);

  // The page can end up past the last one, e.g. after deleting every row on it.
  const loaded = rowsApi.loading || rowsApi.error ? null : rowsApi.data;
  useEffect(() => {
    if (page > 1 && loaded?.page === page && loaded.rows?.length === 0) {
      setPage(Math.max(1, Math.ceil((loaded.total ?? 0) / pageSize)));
    }
  }, [loaded, page, pageSize]);

  // useMemo (not a plain .map()) so this array keeps a stable reference
  // across re-renders that don't actually change the loaded rows — it's
  // threaded into ui/table/TableSqlPanel.tsx's effect deps, and a fresh array
  // identity on every render (even ones *caused by* that same panel's own
  // onMatchChange callback) would otherwise loop forever. Computed before
  // TableView's schema loading/error early returns (via optional chaining,
  // since schema.data isn't guaranteed yet here) so this hook always runs
  // on every render — a hook call placed after an early return would
  // violate the Rules of Hooks the moment schema finishes loading.
  // A rejected request (bad filter value, 422) keeps the last good rows on
  // screen; the message is shown in the filter panel and a banner.
  if (rowsApi.data?.rows && !rowsApi.error) lastRows.current = rowsApi.data;
  const filterError = filters.activeJson && rowsApi.error ? rowsApi.error : null;
  const keepPrev = Boolean(filterError && lastRows.current);
  const rowsData = keepPrev ? lastRows.current : rowsApi.data;
  const rowsOnPageRaw = rowsData?.rows;
  const pkFieldRaw = schema.data?.model?.pkField ?? null;
  const pageIds = useMemo(
    () => (pkFieldRaw && rowsOnPageRaw ? rowsOnPageRaw.map((r) => String(r[pkFieldRaw])) : []),
    [rowsOnPageRaw, pkFieldRaw],
  );

  const rowsOnPage = rowsData?.rows ?? [];
  const total = rowsData?.total ?? 0;

  const sortByColumn = (name: string) => {
    if (sortBy === name) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(name);
      setSortDir("asc");
    }
    setPage(1);
  };

  return {
    q,
    search,
    page,
    setPage,
    pageSize,
    setPageSize,
    sortBy,
    sortDir,
    sortByColumn,
    filters,
    rowsApi,
    filterError,
    keepPrev,
    rowsOnPage,
    total,
    pageIds,
  };
}
