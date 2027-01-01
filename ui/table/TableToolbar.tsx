"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { FilterPanel, type TableFilters } from "./FilterPanel";
import { StudioTooltip } from "../shared/ui";
import type { SchemaModel } from "../shared/schema";
import { DownloadIcon, FilterIcon, KeyIcon, PlusIcon, RefreshIcon, SearchIcon, SqlIcon } from "../shared/icons";
import { cn } from "../shared/cn";

// The 46px toolbar of a table tab: Data/Structure switch, row search, column
// filter button and panel, the key/read-only badge, bulk delete, refresh,
// CSV/JSON export, New row and the Query toggle. It has no state of its own:
// TableView owns the state and passes it in with its setters.

export type ExportFormat = "csv" | "json";

export function TableToolbar({
  modelName,
  subView,
  setSubView,
  q,
  search,
  filters,
  filterOpen,
  setFilterOpen,
  filterBtnRef,
  rootRef,
  autoAddedFilter,
  filterError,
  closeFilter,
  model,
  noKeyAtAll,
  riskAccepted,
  setRiskAccepted,
  setRiskDialogOpen,
  writeBlockedReason,
  canBulkSelect,
  selected,
  setBulkConfirmOpen,
  refresh,
  exporting,
  exportRows,
  canInsert,
  onNewRow,
  sqlPanelOpen,
  onToggleSqlPanel,
}: {
  modelName: string;
  subView: "data" | "structure";
  setSubView: Dispatch<SetStateAction<"data" | "structure">>;
  q: string;
  search: (text: string) => void;
  filters: TableFilters;
  filterOpen: boolean;
  setFilterOpen: Dispatch<SetStateAction<boolean>>;
  filterBtnRef: RefObject<HTMLButtonElement | null>;
  /** TableView's root element: the filter panel stays inside it. */
  rootRef: RefObject<HTMLDivElement | null>;
  autoAddedFilter: RefObject<boolean>;
  filterError: string | null;
  closeFilter: () => void;
  model: Pick<SchemaModel, "readOnly">;
  noKeyAtAll: boolean;
  riskAccepted: boolean;
  setRiskAccepted: (table: string, accepted: boolean) => void;
  setRiskDialogOpen: Dispatch<SetStateAction<boolean>>;
  writeBlockedReason: string | null;
  canBulkSelect: boolean;
  selected: Set<string>;
  setBulkConfirmOpen: Dispatch<SetStateAction<boolean>>;
  refresh: () => void;
  /** The export being downloaded, if any. */
  exporting: ExportFormat | null;
  exportRows: (format: ExportFormat) => void;
  canInsert: boolean;
  onNewRow: () => void;
  /** True when the Query panel is on screen (it belongs to the Data view). */
  sqlPanelOpen: boolean;
  onToggleSqlPanel: () => void;
}) {
  const toolbarBtn =
    "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--st-border)] px-[11px] text-xs text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]";

  // toolbar — container-query driven like ui/shell/TopBar.tsx (see .st-tt in
  // ui/styles/studio.css): the text labels collapse to icons as the pane
  // narrows. overflow-x-auto stays only as the last-resort fallback;
  // every fixed-content control is shrink-0.
  return (
    <div className="st-tt shrink-0">
    <div className="st-tt-row flex h-[46px] items-center gap-2.5 overflow-x-auto border-b border-[var(--st-border)] bg-[var(--st-panel)] px-3">
      <div className="st-tt-seg flex shrink-0 gap-0.5 rounded-[7px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)] p-0.5">
        {([["data", "Data"], ["structure", "Structure"]] as const).map(([v, label]) => (
          <StudioTooltip key={v} label={v === "data" ? "Show table rows" : "Show columns, keys, and relationships"}>
            <button
              onClick={() => setSubView(v)}
              className={cn(
                "h-6 cursor-pointer rounded-[5px] px-3 text-xs font-semibold",
                subView === v ? "bg-[var(--st-accent)] text-white" : "text-[var(--st-fg-muted)]",
              )}
            >
              {label}
            </button>
          </StudioTooltip>
        ))}
      </div>
      {/* min-w-[120px] (replacing the implicit content-based min-width)
          lets this box actually compress from its 230px default down to
          a still-usable floor instead of forcing the row to overflow. */}
      <div className="st-tt-search relative flex w-[230px] min-w-[120px] shrink items-center">
        <span className="pointer-events-none absolute left-[9px] inline-flex text-[var(--st-fg-faint)]">
          <SearchIcon />
        </span>
        <input
          value={q}
          title={`Search rows in ${modelName}`}
          aria-label="Search rows"
          onChange={(e) => search(e.target.value)}
          placeholder="Search rows"
          className="h-[30px] w-full rounded-[7px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)] pl-[30px] pr-2.5 text-[12.5px] text-[var(--st-fg)] outline-none"
        />
      </div>
      <StudioTooltip
        label={
          filters.active.length
            ? `${filters.active.length} column condition${filters.active.length === 1 ? "" : "s"} applied (rows must match all) — click to edit`
            : "Filter rows by column values; conditions combine with the search box"
        }
        className="shrink-0"
      >
        <button
          ref={filterBtnRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={filterOpen}
          aria-label={filters.active.length ? `Filter rows (${filters.active.length} applied)` : "Filter rows"}
          onClick={() => {
            if (!filterOpen && filters.conds.length === 0 && !autoAddedFilter.current) {
              autoAddedFilter.current = true;
              filters.add();
            }
            setFilterOpen((o) => !o);
          }}
          className={cn(toolbarBtn, "st-tt-filter", (filterOpen || filters.active.length > 0) && "border-[var(--st-accent)] bg-[var(--st-accent-soft)]")}
        >
          <FilterIcon size={14} />
          <span className="st-tt-flabel">Filter</span>
          {filters.active.length > 0 && (
            <span className="st-mono inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-[var(--st-accent)] px-1 text-[10.5px] font-bold leading-none text-white">
              {filters.active.length}
            </span>
          )}
        </button>
      </StudioTooltip>
      <FilterPanel
        open={filterOpen}
        anchor={filterBtnRef.current}
        bounds={rootRef.current}
        filters={filters}
        error={filterError}
        onClose={closeFilter}
      />
      {noKeyAtAll && !model.readOnly ? (
        // The one badge that's actually clickable: a keyless table's
        // edit/delete lock is a risk tradeoff the user can consciously
        // opt into (see KeylessRiskDialog.tsx), not a hard limitation like
        // read-only or a composite key — those two stay the plain,
        // non-interactive span underneath.
        <StudioTooltip
          label={riskAccepted ? `Editing ${modelName} by matching every column's value — click to turn this back off` : writeBlockedReason ?? ""}
          className="shrink-0"
        >
          <button
            onClick={() => (riskAccepted ? setRiskAccepted(modelName, false) : setRiskDialogOpen(true))}
            className={cn(
              "inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-1 rounded-[5px] px-2 text-[10.5px] font-semibold",
              riskAccepted ? "bg-[var(--st-warn-bg)] text-[var(--st-warn)]" : "bg-[var(--st-warn-bg,var(--st-row-hover))] text-[var(--st-fg-muted)] hover:brightness-[1.15]",
            )}
          >
            <KeyIcon size={11} />
            {riskAccepted ? "Editing at your own risk" : "No single-row key"}
          </button>
        </StudioTooltip>
      ) : (
        writeBlockedReason && (
          <StudioTooltip label={writeBlockedReason} className="shrink-0">
            <span className="inline-flex h-[22px] shrink-0 cursor-default items-center gap-1 rounded-[5px] bg-[var(--st-warn-bg,var(--st-row-hover))] px-2 text-[10.5px] font-semibold text-[var(--st-fg-muted)]">
              <KeyIcon size={11} />
              {model.readOnly ? "Read-only" : "No single-row key"}
            </span>
          </StudioTooltip>
        )
      )}
      <div className="flex-1" />
      {canBulkSelect && selected.size > 0 && (
        <StudioTooltip label={`Delete ${selected.size} selected ${modelName} row${selected.size === 1 ? "" : "s"}`} className="shrink-0">
          <button
            onClick={() => setBulkConfirmOpen(true)}
            className="h-[30px] cursor-pointer rounded-[7px] bg-[var(--st-danger-bg)] px-[11px] text-xs font-semibold text-[var(--st-danger)] hover:brightness-[1.08]"
          >
            Delete selected ({selected.size})
          </button>
        </StudioTooltip>
      )}
      <StudioTooltip label={`Reload ${modelName} rows from the database`} className="shrink-0">
        <button
          onClick={refresh}
          aria-label={`Refresh ${modelName} rows`}
          className={cn(toolbarBtn, "st-tt-refresh w-8 justify-center px-0 text-[var(--st-fg-muted)] hover:text-[var(--st-fg)]")}
        >
          <RefreshIcon size={14} />
        </button>
      </StudioTooltip>
      {([["csv", "CSV"], ["json", "JSON"]] as const).map(([format, label]) => (
        <StudioTooltip key={format} label={`Export the current ${modelName} filter as ${label}`} className="shrink-0">
          <button
            onClick={() => exportRows(format)}
            disabled={exporting !== null}
            aria-label={`Export ${modelName} as ${label}`}
            aria-busy={exporting === format}
            className={cn(toolbarBtn, "st-tt-btn disabled:cursor-default disabled:opacity-50")}
          >
            <DownloadIcon size={14} />
            <span className="st-tt-label">{label}</span>
          </button>
        </StudioTooltip>
      ))}
      {canInsert && (
        <StudioTooltip label={`Create a new ${modelName} row`} className="shrink-0">
          <button
            onClick={onNewRow}
            aria-label="New row"
            className="st-tt-btn inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[7px] bg-[var(--st-accent)] px-[13px] text-xs font-semibold text-white hover:brightness-[1.08]"
          >
            <PlusIcon size={14} />
            <span className="st-tt-label">New row</span>
          </button>
        </StudioTooltip>
      )}
      {/* Separate from the global SQL console (ui/sql/SqlView.tsx) — a
          scoped query tool for this one table, docked to the bottom of
          the grid by default. Shares the app's standard accent styling
          (same active-toggle convention as ui/er/ErdView.tsx's toolbar). */}
      <StudioTooltip label={`Write and run a SQL query scoped to ${modelName} and highlight matching rows`} className="shrink-0">
        <button
          onClick={onToggleSqlPanel}
          aria-pressed={sqlPanelOpen}
          aria-label="Query"
          className={cn(toolbarBtn, "st-tt-btn", sqlPanelOpen && "border-[var(--st-accent)] bg-[var(--st-accent-soft)] text-[var(--st-accent)]")}
        >
          <SqlIcon size={14} />
          <span className="st-tt-label">Query</span>
        </button>
      </StudioTooltip>
    </div>
    </div>
  );
}
