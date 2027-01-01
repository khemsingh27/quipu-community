"use client";

import { useCallback, useRef, useState } from "react";
import { downloadFile } from "../api/download";
import { useAnnounceSchemaChange, useSchemaChanged } from "../api/schemaEvents";
import { useStudioApi, useStudioFetch } from "../api/transport";
import { useStudio } from "../state/store";
import { StudioGrid, type GridColumn } from "./StudioGrid";
import { Inspector } from "./Inspector";
import { StructureView } from "../structure/StructureView";
import { TableSqlPanel, type TableSqlMatchInfo } from "./TableSqlPanel";
import { TableToolbar, type ExportFormat } from "./TableToolbar";
import { TableMatchBanner } from "./TableMatchBanner";
import { TableEmptyState } from "./TableEmptyState";
import { TableFooter } from "./TableFooter";
import { KeylessRiskDialog } from "./KeylessRiskDialog";
import { useTableRows } from "./useTableRows";
import { createSaveHandler, useTableEditing, type EditingRow } from "./useTableEditing";
import { exportMessage } from "./exportMessage";
import { StudioLoading, StudioError, StudioConfirm } from "../shared/ui";
import { cellFor, columnWidthFor, NUMERIC_KINDS, type CellSpec } from "../shared/cells";
import { fkColumnsOf, type SchemaResponse } from "../shared/schema";
import { EmptyTableIcon } from "../shared/icons";

// One open table tab, per the reference design: the 46px toolbar
// (Data/Structure segmented control, row filter, refresh/CSV/JSON/New row),
// the data grid with click-to-sort headers and a docked row inspector, and
// the 32px status footer (rows · fetched-in · selected · pagination).
// Filtering/sorting/paging run server-side against the real API; every
// interaction and its toast matches the prototype. Switching to Structure only
// hides the data side, so a half-typed row or query is still there on return.
//
// This file composes the tab and keeps the write rules: the key and
// risk checks, row click, bulk delete, and the Inspector. The parts it
// renders are TableToolbar, TableMatchBanner, TableEmptyState, TableFooter
// and KeylessRiskDialog. The rows request with its search, filter, sort and
// paging state is in useTableRows.ts; the Inspector's state and save are in
// useTableEditing.ts.

/** Which row the Inspector shows; also its React key. */
const rowKey = (editing: EditingRow) => (editing.row ? JSON.stringify(editing.row) : "new");

export function TableView({ modelName }: { modelName: string }) {
  const studioFetch = useStudioFetch();
  const schema = useStudioApi<SchemaResponse>(`/${encodeURIComponent(modelName)}/schema`);
  const density = useStudio((s) => s.density);
  const showToast = useStudio((s) => s.showToast);
  const changeRowCount = useStudio((s) => s.changeRowCount);
  const riskAccepted = useStudio((s) => s.riskAcceptedTables.has(modelName));
  const setRiskAccepted = useStudio((s) => s.setRiskAccepted);

  const [subView, setSubView] = useState<"data" | "structure">("data");
  const { editing, setEditing, editingRef, formError, setFormError, busy, setBusy } = useTableEditing();
  const dirtyRef = useRef(false);
  // Set while "Discard changes?" is up: what to show once the user agrees.
  const [leaveTo, setLeaveTo] = useState<{ next: EditingRow | null } | null>(null);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [colWidths, setColWidths] = useState<Record<string, number>>({});
  const [sqlPanelOpen, setSqlPanelOpen] = useState(false);
  const [matchInfo, setMatchInfo] = useState<TableSqlMatchInfo | null>(null);
  const [riskDialogOpen, setRiskDialogOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const autoAddedFilter = useRef(false);
  const tableRows = useTableRows({ modelName, schema, setSelected });
  const { q, search, page, setPage, pageSize, setPageSize, sortBy, sortDir, sortByColumn } = tableRows;
  const { filters, rowsApi, filterError, keepPrev, rowsOnPage, total, pageIds } = tableRows;
  const closeFilter = useCallback(() => setFilterOpen(false), []);
  // The Query panel lives in the Data view, so opening it also goes there.
  const openSqlPanel = useCallback((open: boolean) => {
    setSqlPanelOpen(open);
    if (open) setSubView("data");
  }, []);
  const announceSchemaChange = useAnnounceSchemaChange();
  // Silent, so the grid and an open Inspector stay as they are while it reloads.
  useSchemaChanged(() => {
    void schema.refetch({ silent: true });
    void rowsApi.refetch({ silent: true });
  });

  if (schema.loading) return <StudioLoading />;
  const model = schema.data?.model;
  if (!model)
    return (
      <div className="p-4">
        <StudioError
          msg={
            schema.data?.code === "TABLE_NOT_FOUND"
              ? `Table “${modelName}” was not found in this database. It may have been deleted or renamed.`
              : (schema.error ?? "Request failed")
          }
        />
      </div>
    );

  const pk = model.pkField;
  // A composite key IS a reliable row identifier (that's what "primary
  // key" means, single column or not) — it's unsupported here purely
  // because there's no clean way to carry several PK column values through
  // a single `:id` URL segment, an implementation gap, not a data-integrity
  // risk. A table with NO key at all is a different situation: there's
  // nothing in the data guaranteed to be unique, so editing "a row" really
  // means editing "every row that currently looks exactly like this one" —
  // real risk, not just a missing feature. That's the one case
  // riskAccepted can open back up, once the user's clicked through the
  // warning dialog explaining exactly that (see the dialog below).
  const noKeyAtAll = !pk && !model.hasCompositeId;
  // Insert never needs a single-column pk (createRow just runs a plain
  // INSERT), so it's only blocked by the table actually being read-only.
  // Per-row edit/delete target a specific row by id, which requires exactly
  // one pk column — so those stay blocked without one. Either way the
  // reason is spelled out below instead of just making the controls vanish,
  // matching the same "explain why, don't go silent" fix as password_hash's
  // read-only-field case.
  const canInsert = !model.readOnly;
  const canEditRow = !model.readOnly && (Boolean(pk) || (noKeyAtAll && riskAccepted));
  // Multi-select + bulk delete identify rows by their pk string
  // (pageIds/selected are both Set<string> of pk values) — there's no such
  // string for a keyless table, so accepting the edit-at-your-own-risk
  // dialog only ever unlocks the single-row Inspector flow (which matches
  // by every column's value instead, see drivers/sql-driver/rows.ts's
  // updateRowByMatch), never the checkbox/bulk-delete UI.
  const canBulkSelect = canEditRow && Boolean(pk);
  const writeBlockedReason = model.readOnly
    ? `${modelName} is read-only — insert, edit, and delete are disabled`
    : !pk && !(noKeyAtAll && riskAccepted)
      ? model.hasCompositeId
        ? `${modelName} has a composite primary key — per-row edit/delete isn't supported here; use the SQL console`
        : `${modelName} has no primary key — per-row edit/delete isn't supported here; use the SQL console`
      : null;
  const displayFields = model.fields.filter((f) => !f.isRelation && !f.isList);
  const fkColumns = fkColumnsOf(model.fields);

  // ui/table/TableSqlPanel.tsx's "isolate" mode hides the rows that don't match.
  // displayIndices are the positions in rowsOnPage that are on screen; "select
  // all" ticks only those, so rows nobody can see are never deleted with them.
  const displayIndices = rowsOnPage
    .map((_, i) => i)
    .filter((i) => !(matchInfo?.isolate && matchInfo.rowState) || matchInfo.rowState[i] === "match");
  const visibleIds = pageIds.length ? displayIndices.map((i) => pageIds[i]) : [];
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  const toggleRow = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAllVisible = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });

  const showInInspector = (next: EditingRow | null) => {
    setFormError(null);
    setEditing(next);
  };

  // Every way out of the Inspector except its Discard button goes through here.
  const leaveEditing = (next: EditingRow | null) => {
    if (editing && next && rowKey(next) === rowKey(editing)) return;
    if (editing && dirtyRef.current && !busy) setLeaveTo({ next });
    else showInInspector(next);
  };

  const newRow = () => {
    // The form needs the table's own grid back, not a query result or the structure.
    if (matchInfo?.resultGrid) matchInfo.onClear();
    setSubView("data");
    leaveEditing({ row: null });
  };

  const refresh = () => {
    void rowsApi.refetch();
    showToast(`Reloaded ${modelName}`);
  };

  const exportRows = async (format: ExportFormat) => {
    const params = new URLSearchParams({ format });
    if (q) params.set("q", q);
    if (filters.activeJson) params.set("filters", filters.activeJson);
    setExporting(format);
    const result = await downloadFile(studioFetch, `/${encodeURIComponent(modelName)}/export?${params.toString()}`);
    setExporting(null);
    if (!result.ok) {
      showToast(`Export failed: ${result.message}`);
      return;
    }
    const rows = result.headers.get("X-Quipu-Exported-Rows");
    const hasBinary = displayFields.some((f) => f.kind === "Bytes");
    showToast(exportMessage({ fileName: `${modelName}.${format}`, rows: rows === null ? null : Number(rows), total, hasBinary }));
  };

  const doBulkDelete = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    let d: { success?: boolean; message?: string; rowsAffected?: number };
    try {
      const res = await studioFetch(`/${encodeURIComponent(modelName)}/rows`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selected] }),
      });
      d = await res.json();
    } catch (err) {
      d = { success: false, message: `Delete failed: ${err instanceof Error ? err.message : String(err)}` };
    }
    setBusy(false);
    setBulkConfirmOpen(false);
    if (!d.success) {
      setFormError(d.message ?? "Bulk delete failed");
      return;
    }
    showToast(`Deleted ${selected.size} ${modelName} row${selected.size === 1 ? "" : "s"}`);
    changeRowCount(modelName, -(d.rowsAffected ?? selected.size));
    setSelected(new Set());
    void rowsApi.refetch();
  };

  const doSave = createSaveHandler({ modelName, pk, editing, editingRef, studioFetch, showToast, changeRowCount, rowsApi, setBusy, setFormError, setEditing });

  const columns: GridColumn[] = displayFields.map((f) => ({
    key: f.name,
    label: f.name,
    width: colWidths[f.name] ?? columnWidthFor(f.name, fkColumns.has(f.name)),
    justify: NUMERIC_KINDS.has(f.kind) ? "end" : "start",
    sortable: f.sortable,
    sortDir: sortBy === f.name ? sortDir : null,
    onSort: () => sortByColumn(f.name),
  }));

  const gridCells: CellSpec[][] = rowsOnPage.map((row) =>
    displayFields.map((f) =>
      cellFor({ name: f.name, kind: f.kind, enumName: f.enumName, isId: f.isId, isFk: fkColumns.has(f.name), isArray: f.isArray }, row[f.name]),
    ),
  );

  // ui/table/TableSqlPanel.tsx's "result" mode replaces the table's own rows with
  // the query's result set. Selection/editing/paging/sorting all belong to
  // the table, not to an arbitrary projection (a join or an aggregate has no
  // editable row behind it), so they switch off for as long as it's up —
  // the banner's Clear button is what brings the table back.
  const resultGrid = matchInfo?.resultGrid ?? null;

  const displayCells = displayIndices.map((i) => gridCells[i]);
  const displayRowState = matchInfo?.rowState ? displayIndices.map((i) => matchInfo.rowState![i]) : undefined;
  // Found by its key, not by position: sorting, paging and reloading move rows around.
  const openRow = editing?.row ?? null;
  const isOpenRow = (row: Record<string, unknown>) =>
    openRow !== null && (pk ? String(row[pk]) === String(openRow[pk]) : JSON.stringify(row) === JSON.stringify(openRow));
  const displaySelectedRow = openRow ? displayIndices.findIndex((i) => isOpenRow(rowsOnPage[i])) : -1;

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col">
      <TableToolbar
        modelName={modelName}
        subView={subView}
        setSubView={setSubView}
        q={q}
        search={search}
        filters={filters}
        filterOpen={filterOpen}
        setFilterOpen={setFilterOpen}
        filterBtnRef={filterBtnRef}
        rootRef={rootRef}
        autoAddedFilter={autoAddedFilter}
        filterError={filterError}
        closeFilter={closeFilter}
        model={model}
        noKeyAtAll={noKeyAtAll}
        riskAccepted={riskAccepted}
        setRiskAccepted={setRiskAccepted}
        setRiskDialogOpen={setRiskDialogOpen}
        writeBlockedReason={writeBlockedReason}
        canBulkSelect={canBulkSelect}
        selected={selected}
        setBulkConfirmOpen={setBulkConfirmOpen}
        refresh={refresh}
        exporting={exporting}
        exportRows={(format) => void exportRows(format)}
        canInsert={canInsert}
        onNewRow={newRow}
        sqlPanelOpen={sqlPanelOpen && subView === "data"}
        onToggleSqlPanel={() => openSqlPanel(subView === "structure" || !sqlPanelOpen)}
      />

      {filterError && !filterOpen && (
        <div className="shrink-0 px-3 pt-2">
          <StudioError msg={`Filter not applied: ${filterError}`} />
        </div>
      )}

      {formError && !editing && (
        <div className="shrink-0 px-3 pt-2">
          <StudioError msg={formError} />
        </div>
      )}

      {/* Hidden, not unmounted, while Structure is up: the Inspector's form, the
          query and its result would be lost. */}
      <div className={subView === "data" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        {matchInfo && <TableMatchBanner matchInfo={matchInfo} />}
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-hidden bg-[var(--st-panel)]">
            {resultGrid ? (
              <StudioGrid
                columns={resultGrid.columns}
                cells={resultGrid.cells}
                rowHeight={density === "compact" ? 30 : 40}
                empty={
                  <>
                    <span className="opacity-60">
                      <EmptyTableIcon />
                    </span>
                    <span className="text-[13px]">Query returned 0 rows</span>
                  </>
                }
              />
            ) : rowsApi.loading ? (
              <StudioLoading />
            ) : rowsApi.error && !keepPrev ? (
              <div className="p-3">
                <StudioError msg={rowsApi.error} />
              </div>
            ) : (
              <StudioGrid
                columns={columns}
                cells={displayCells}
                rowState={displayRowState}
                checkbox={
                  canBulkSelect
                    ? {
                        all: allVisibleSelected,
                        onAll: toggleAllVisible,
                        checked: displayIndices.map((i) => selected.has(pageIds[i])),
                        onToggle: (di) => toggleRow(pageIds[displayIndices[di]]),
                      }
                    : null
                }
                rowHeight={density === "compact" ? 30 : 40}
                selectedRow={displaySelectedRow === -1 ? null : displaySelectedRow}
                onRowClick={
                  canEditRow
                    ? (di) => leaveEditing({ row: rowsOnPage[displayIndices[di]] })
                    : // Without this, clicking a row on a keyless, not-yet-
                      // accepted table did nothing at all — no feedback, no
                      // way to discover the warning dialog short of
                      // noticing the small badge up in the toolbar. A
                      // click on the row itself is the far more obvious
                      // thing to try first, so it opens the exact same
                      // dialog the badge does.
                      noKeyAtAll && !model.readOnly
                      ? () => setRiskDialogOpen(true)
                      : undefined
                }
                rowClickTitle={canEditRow ? undefined : "This table has no primary key — click to review the risk and enable editing"}
                onColumnResize={(key, width) => setColWidths((prev) => ({ ...prev, [key]: width }))}
                empty={<TableEmptyState matchInfo={matchInfo} q={q} search={search} filters={filters} />}
              />
            )}
          </div>

          {/* Hidden while a query result is up, so unsaved changes survive it. */}
          {editing && (
            <div className={resultGrid ? "hidden" : "contents"}>
              <Inspector
                key={rowKey(editing)}
                modelName={modelName}
                mode={editing.row ? "edit" : "new"}
                pkField={pk}
                fields={model.fields}
                initial={editing.row ?? {}}
                onSave={doSave}
                onClose={() => leaveEditing(null)}
                onDiscard={() => showInInspector(null)}
                dirtyRef={dirtyRef}
                saving={busy}
                error={formError}
              />
            </div>
          )}
        </div>

        <TableSqlPanel
          open={sqlPanelOpen}
          onOpenChange={openSqlPanel}
          tableName={modelName}
          model={model}
          pk={pk}
          pageIds={pageIds}
          onMatchChange={setMatchInfo}
          onMutated={() => {
            announceSchemaChange(); // reloads this tab too
            showToast(`Reloaded ${modelName}`);
          }}
        />

        <TableFooter
          resultGrid={resultGrid}
          total={total}
          rowsApi={rowsApi}
          selected={selected}
          page={page}
          setPage={setPage}
          pageSize={pageSize}
          setPageSize={setPageSize}
          rowsOnPage={rowsOnPage}
        />
      </div>
      {subView === "structure" && (
        <div className="min-h-0 flex-1 overflow-auto bg-[var(--st-panel)] px-5 py-[18px]">
          <StructureView modelName={modelName} />
        </div>
      )}

      <StudioConfirm
        open={bulkConfirmOpen}
        title={`Delete ${selected.size} ${modelName} row${selected.size === 1 ? "" : "s"}?`}
        message={
          <>
            This permanently deletes {selected.size} selected row{selected.size === 1 ? "" : "s"}. This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        tone="danger"
        busy={busy}
        onConfirm={doBulkDelete}
        onCancel={() => setBulkConfirmOpen(false)}
      />

      <StudioConfirm
        open={leaveTo !== null}
        title="Discard changes?"
        message={editing?.row ? `The changes to this ${modelName} row are not saved.` : `The new ${modelName} row is not saved.`}
        confirmLabel="Discard"
        tone="danger"
        onConfirm={() => {
          showInInspector(leaveTo?.next ?? null);
          setLeaveTo(null);
        }}
        onCancel={() => setLeaveTo(null)}
      />

      <KeylessRiskDialog
        modelName={modelName}
        riskDialogOpen={riskDialogOpen}
        setRiskDialogOpen={setRiskDialogOpen}
        setRiskAccepted={setRiskAccepted}
      />
    </div>
  );
}
