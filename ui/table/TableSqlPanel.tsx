"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSchemaChanged } from "../api/schemaEvents";
import { useStudioApi, useStudioFetch } from "../api/transport";
import { useStudio, useStudioStoreApi, type SqlResult } from "../state/store";
import { StudioConfirm, StudioTooltip } from "../shared/ui";
import { SqlEditor } from "../sql/SqlEditor";
import { cellFor, columnWidthFor, NUMERIC_KINDS, type CellMeta, type CellSpec } from "../shared/cells";
import { XIcon, RunIcon, HistoryIcon, ChevronUpIcon } from "../shared/icons";
import { cn } from "../shared/cn";
import { isEscapeFor } from "../shared/keys";
import { nowTime } from "../shared/time";
import type { GridColumn } from "./StudioGrid";
import type { AllSchemaResponse } from "../sql/schemaTypes";
import { singleTableTarget, sqlIdentifier } from "../sql/sqlIdentifiers";
import type { SchemaModel } from "../shared/schema";

// A per-table SQL query tool — separate from the global SQL console
// (ui/sql/SqlView.tsx): different entry point (a toolbar toggle on TableView,
// not a pane tab), independent local state (its own history, its own
// editor), and zero shared component state with SqlView. It hits the exact
// same /sql execution endpoint SqlView.tsx uses (see that file's run()) so
// this is real query execution, not a simulation. Styling reuses the app's
// standard theme tokens (--st-accent, --st-panel, etc.) and the same
// button/modal conventions as SqlView.tsx and ui/shared/ui.tsx's StudioConfirm.
//
// This is a normal, always-in-flow panel docked below the table grid —
// not a modal, not a floating window, not portaled anywhere. It renders
// exactly where ui/table/TableView.tsx places it in the layout, and pushes the
// grid up when it takes space, the same way ui/sql/SqlView.tsx's own QUERY LOG
// section pushes its results area. A single expand/collapse control
// switches it between a minimal single-row bar and a taller editing area;
// query history lives inside the panel (toggled in place of the editor),
// so browsing/reusing a past query never needs anything beyond this panel.
//
// A query's results land in the TABLE'S OWN grid, not in a second grid down
// here — the panel is for writing SQL, the grid above is for looking at
// rows, and a result set squeezed into a docked panel was the worst of both.
// Two ways to land there, chosen by the Result/Highlight toggle:
//   - "result" (default): the grid above shows the result set itself — the
//     query's columns and rows, whatever their shape (joins, aggregates,
//     other tables). Paging/sorting/editing switch off while it's up, since
//     those belong to the table, not to an arbitrary projection.
//   - "highlight": the grid keeps showing the table, with rows whose PK
//     appears in the result painted as matches (and the rest optionally
//     hidden). Needs the table's PK to survive into the projection —
//     membership is decided by PK value, never by parsing the SQL — so a
//     result without it falls back to "result" mode automatically.
// Either way ui/table/TableView.tsx renders it; this panel only computes it and
// hands it over through onMatchChange.

export interface TableSqlMatchInfo {
  tag: "HIGHLIGHTED" | "ISOLATED" | "QUERY RESULT";
  text: string;
  rowState?: ("match" | "dim" | undefined)[];
  /** Set in "result" mode — the table grid renders THIS instead of the table's own rows. */
  resultGrid?: { columns: GridColumn[]; cells: CellSpec[][] };
  canIsolate: boolean;
  isolate: boolean;
  onToggleIsolate: () => void;
  onClear: () => void;
}

interface HistoryEntry {
  id: string;
  time: string;
  sql: string;
  status: "ok" | "blocked" | "error";
  detail: string;
}

const MAX_HISTORY_ENTRIES = 50;
const EXPANDED_HEIGHT = 250;
const EDITOR_HEIGHT = "132px";

function metaForField(model: SchemaModel, col: string): CellMeta {
  const f = model.fields.find((x) => !x.isRelation && x.name.toLowerCase() === col.toLowerCase());
  return f ? { name: col, kind: f.kind, enumName: f.enumName, isId: f.isId, isArray: f.isArray } : { name: col, kind: "String" };
}

/** Rows to show in the grid: every SELECT, and a mutating statement that returned some (RETURNING, CALL, PRAGMA). */
function hasRowsToShow(result: SqlResult | null): result is SqlResult {
  return result !== null && (result.statementKind === "READ" || Boolean(result.columns?.length));
}

export function TableSqlPanel({
  open,
  onOpenChange,
  tableName,
  model,
  pk,
  pageIds,
  onMatchChange,
  onMutated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tableName: string;
  model: SchemaModel;
  pk: string | null;
  /** PK values (as strings) of the rows currently loaded in the table grid, index-aligned with its cells. */
  pageIds: string[];
  onMatchChange: (info: TableSqlMatchInfo | null) => void;
  onMutated: () => void;
}) {
  const studioFetch = useStudioFetch();
  // Every table's columns, for autocomplete — fetched only once the panel is
  // actually opened (useStudioApi skips a null path), since TableView keeps
  // this component mounted while it's closed.
  const allSchema = useStudioApi<AllSchemaResponse>(open ? "/schema" : null);
  const schemaModels = useMemo(() => allSchema.data?.models ?? [], [allSchema.data]);
  useSchemaChanged(() => void allSchema.refetch({ silent: true }));
  const engine = useStudio((s) => s.engine);
  const rootRef = useRef<HTMLDivElement>(null);
  const storeApi = useStudioStoreApi();
  const openSpecial = useStudio((s) => s.openSpecial);
  const openTable = useStudio((s) => s.openTable);
  const updateSqlTab = useStudio((s) => s.updateSqlTab);
  const showToast = useStudio((s) => s.showToast);
  const pendingTableQuery = useStudio((s) => s.pendingTableQuery);
  const setPendingTableQuery = useStudio((s) => s.setPendingTableQuery);

  const [sql, setSql] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState(false);
  const [result, setResult] = useState<SqlResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mutationNotice, setMutationNotice] = useState<string | null>(null);
  const [view, setView] = useState<"highlight" | "result">("result");
  const [isolate, setIsolate] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  // ---------- close on Escape, only while open (mirrors ui/table/Inspector.tsx) ----------
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isEscapeFor(rootRef.current, e)) return;
      e.preventDefault();
      onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  // ---------- matching logic — derived from result/isolate/view/pageIds ----------
  const clear = useCallback(() => {
    setResult(null);
    setError(null);
    setMutationNotice(null);
    setIsolate(false);
  }, []);

  useEffect(() => {
    if (!hasRowsToShow(result)) {
      onMatchChange(null);
      return;
    }
    const rows = result.rows ?? [];
    const cols = result.columns ?? [];
    const pkKey = pk ? cols.find((c) => c.toLowerCase() === pk.toLowerCase()) : undefined;
    const paintable = Boolean(pkKey);
    const effectiveView = paintable ? view : "result";

    if (effectiveView === "result") {
      const columns: GridColumn[] = cols.map((c) => {
        const meta = metaForField(model, c);
        return { key: c, label: c, width: columnWidthFor(c, false), justify: NUMERIC_KINDS.has(meta.kind) ? "end" : "start" };
      });
      const cells: CellSpec[][] = rows.map((r) => cols.map((c) => cellFor(metaForField(model, c), r[c])));
      onMatchChange({
        tag: "QUERY RESULT",
        text: `${rows.length} row${rows.length === 1 ? "" : "s"} · showing query results instead of ${tableName}`,
        resultGrid: { columns, cells },
        canIsolate: false,
        isolate: false,
        onToggleIsolate: () => {},
        onClear: clear,
      });
      return;
    }

    const matchedPks = new Set(rows.map((r) => String(r[pkKey!])));
    const matchedOnPage = pageIds.filter((id) => matchedPks.has(id)).length;
    const rowState = pageIds.map((id) => (matchedPks.has(id) ? "match" : "dim") as "match" | "dim");
    onMatchChange({
      tag: isolate ? "ISOLATED" : "HIGHLIGHTED",
      text: `${matchedOnPage} of ${pageIds.length} row${pageIds.length === 1 ? "" : "s"} on this page match`,
      rowState,
      canIsolate: true,
      isolate,
      onToggleIsolate: () => setIsolate((v) => !v),
      onClear: clear,
    });
    // pageIds is an array — intentionally re-derives whenever its reference
    // changes (new page/sort/filter/pageSize), so "which rows match" always
    // reflects what's actually on screen without re-running the query.
  }, [result, isolate, view, pageIds, pk, tableName, model, clear, onMatchChange]);

  // A stale HIGHLIGHT while the next query is being typed is misleading —
  // the grid would be painting the old query's matches onto rows you're no
  // longer asking about — so it goes the moment editing starts. A stale
  // RESULT is not misleading (it's plainly the last result, and the panel
  // says so), and dropping it would flip the grid back to the table's own
  // rows on the first keystroke of every edit.
  const onSqlChange = (value: string) => {
    setSql(value);
    if (view === "highlight" && (result || error || mutationNotice)) {
      setResult(null);
      setError(null);
      setMutationNotice(null);
    }
  };

  // ---------- execution — identical wire contract to ui/sql/SqlView.tsx's run() ----------
  const run = useCallback(
    // `overrideSql` lets the pending-table-query effect below run a query
    // the instant it arrives, without waiting a render for `setSql` to land
    // in state first (this callback's own `sql` closure wouldn't see it yet
    // if called synchronously right after setSql).
    async (confirmed: boolean, overrideSql?: string) => {
      const query = (overrideSql ?? sql).trim();
      if (!query) return;
      const pushHistory = (status: HistoryEntry["status"], detail: string) => {
        setHistory((prev) => [{ id: `${Date.now()}-${Math.random()}`, time: nowTime(), sql: query, status, detail }, ...prev].slice(0, MAX_HISTORY_ENTRIES));
      };

      // Unambiguously aimed at a different, real table — open (or switch
      // to) its own tab and let ITS panel run this, rather than showing
      // club's rows mislabeled inside users' grid. A join stays here: it
      // adds data to this table's view and has no single other tab to go to. Nothing in this panel's
      // own state changes; the query never touched this table at all.
      const target = singleTableTarget(query);
      if (target && target.toLowerCase() !== tableName.toLowerCase() && schemaModels.some((m) => m.name.toLowerCase() === target.toLowerCase())) {
        const canonicalName = schemaModels.find((m) => m.name.toLowerCase() === target.toLowerCase())!.name;
        openTable(canonicalName);
        setPendingTableQuery({ table: canonicalName, sql: query });
        pushHistory("ok", `Opened ${canonicalName} — this query targets a different table`);
        showToast(`Opened ${canonicalName} — running your query there`);
        return;
      }

      setBusy(true);
      setError(null);
      setMutationNotice(null);
      setResult(null);
      const started = performance.now();
      try {
        const res = await studioFetch("/sql", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sql: query, confirmed }),
        });
        const d: SqlResult = await res.json();
        const ms = Math.round(performance.now() - started);
        if (res.status === 409 && d.requiresConfirmation) {
          setPendingConfirm(true);
          pushHistory("blocked", "Confirmation required");
          return;
        }
        setPendingConfirm(false);
        if (!d.success) {
          setError(d.message ?? "Query failed");
          pushHistory("error", d.message ?? "Query failed");
          return;
        }
        setResult(d);
        pushHistory("ok", d.statementKind === "READ" ? `${d.rows?.length ?? 0} rows · ${ms} ms` : `${d.rowsAffected ?? 0} affected · ${ms} ms`);
        if (d.statementKind === "MUTATING") {
          setMutationNotice(`${d.rowsAffected ?? 0} row(s) affected.`);
          onMutated();
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setPendingConfirm(false);
        setError(msg);
        pushHistory("error", msg);
      } finally {
        setBusy(false);
      }
    },
    [sql, studioFetch, onMutated, tableName, schemaModels, openTable, setPendingTableQuery, showToast],
  );

  // The receiving half of the redirect above — a query another table's
  // panel decided belongs here. Fires whether this table's tab already
  // existed (openTable() just switched to it) or was just created by that
  // same call (this effect runs on mount either way, since TableSqlPanel is
  // always mounted once its table tab exists — see the `if (!open)` early
  // return below, which comes after every hook, not before).
  useEffect(() => {
    if (!pendingTableQuery || pendingTableQuery.table !== tableName) return;
    const query = pendingTableQuery.sql;
    setPendingTableQuery(null);
    setSql(query);
    onOpenChange(true);
    void run(false, query);
  }, [pendingTableQuery, tableName, setPendingTableQuery, onOpenChange, run]);

  const sendToSqlTab = () => {
    if (!sql.trim()) return;
    const paneId = storeApi.getState().activePaneId;
    openSpecial("sql");
    const newTabId = storeApi.getState().panes.find((p) => p.id === paneId)?.activeId;
    if (newTabId) {
      updateSqlTab(newTabId, { sql });
      showToast("Opened in a new SQL tab — review before running");
    }
  };

  // Loading a past query back into the editor also switches back to it —
  // "browse and reuse" means you land where you can immediately edit/run.
  const runFromHistory = (entrySql: string) => {
    setSql(entrySql);
    setResult(null);
    setError(null);
    setMutationNotice(null);
    setHistoryOpen(false);
  };

  if (!open) return null;

  const paintableNow = Boolean(hasRowsToShow(result) && pk && (result.columns ?? []).some((c) => c.toLowerCase() === pk.toLowerCase()));
  const status = error ? "error" : pendingConfirm ? "confirmation required" : busy ? "running…" : mutationNotice ?? "ready";

  const toggleBtn = (active: boolean) =>
    cn(
      "h-6 flex-1 cursor-pointer rounded-[5px] px-2 text-[11px] font-semibold",
      active ? "bg-[var(--st-accent)] text-white" : "text-[var(--st-fg-muted)]",
    );
  const headerIconBtn =
    "inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]";

  return (
    <div ref={rootRef} data-escape-scope className="flex shrink-0 flex-col border-t border-[var(--st-border)] bg-[var(--st-panel)]">
      {/* header — always visible; the one control that changes how much
          room the panel takes is the expand/collapse chevron. */}
      <div className="flex h-9 shrink-0 items-center gap-2 px-3.5 select-none">
        <span className="text-[12px] font-[680] text-[var(--st-fg)]">SQL</span>
        <span className="st-mono rounded-[4px] bg-[var(--st-neutral-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--st-fg-muted)]">{tableName}</span>
        <span className="st-mono text-[11px] text-[var(--st-fg-faint)]">{status}</span>
        <span className="flex-1" />
        {expanded && (
          <StudioTooltip label={`${historyOpen ? "Hide" : "Show"} query history`} side="top">
            <button
              onClick={() => setHistoryOpen((v) => !v)}
              aria-pressed={historyOpen}
              className={cn(headerIconBtn, historyOpen && "bg-[var(--st-accent-soft)] text-[var(--st-accent)]")}
            >
              <HistoryIcon size={13} />
            </button>
          </StudioTooltip>
        )}
        <StudioTooltip label={expanded ? "Collapse" : "Expand"} side="top">
          <button onClick={() => setExpanded((v) => !v)} aria-pressed={expanded} className={headerIconBtn}>
            <span className="inline-flex transition-transform duration-150" style={{ transform: `rotate(${expanded ? 0 : 180}deg)` }}>
              <ChevronUpIcon size={13} />
            </span>
          </button>
        </StudioTooltip>
        <StudioTooltip label="Close" side="top">
          <button onClick={() => onOpenChange(false)} className={headerIconBtn}>
            <XIcon size={12} />
          </button>
        </StudioTooltip>
      </div>

      {expanded && (
        <div style={{ height: EXPANDED_HEIGHT }} className="flex min-h-0 flex-col border-t border-[var(--st-border)]">
          {historyOpen ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {history.length === 0 ? (
                <p className="px-2 py-7 text-center text-[12px] text-[var(--st-fg-faint)]">No queries run yet — press Run to log one here.</p>
              ) : (
                history.map((h) => (
                  <button
                    key={h.id}
                    onClick={() => runFromHistory(h.sql)}
                    title={h.sql}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 py-[7px] text-left hover:bg-[var(--st-row-hover)]"
                  >
                    <span
                      className={cn(
                        "shrink-0 rounded-[4px] px-[5px] py-0.5 text-[9px] font-bold tracking-[0.03em]",
                        h.status === "ok" && "bg-[var(--st-ok-bg)] text-[var(--st-ok)]",
                        h.status === "blocked" && "bg-[var(--st-warn-bg)] text-[var(--st-warn)]",
                        h.status === "error" && "bg-[var(--st-danger-bg)] text-[var(--st-danger)]",
                      )}
                    >
                      {h.status === "ok" ? "OK" : h.status === "blocked" ? "BLOCKED" : "ERROR"}
                    </span>
                    <span className="st-mono min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[11.5px] text-[var(--st-fg)]">
                      {h.sql.replace(/\s+/g, " ").trim()}
                    </span>
                    <span className="st-mono shrink-0 text-[10px] text-[var(--st-fg-faint)]">{h.time}</span>
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
              {/* Same editor as the main console (ui/sql/SqlEditor.tsx), scoped
                  to this table so its columns rank first in completions. */}
              <div className="shrink-0 overflow-hidden rounded-[8px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)]">
                <SqlEditor
                  value={sql}
                  onChange={onSqlChange}
                  models={schemaModels}
                  preferredTable={tableName}
                  height={EDITOR_HEIGHT}
                  lineNumbers={false}
                  ariaLabel={`SQL query editor for ${tableName}`}
                  onRun={() => void run(false)}
                  canRun={Boolean(sql.trim()) && !busy}
                  placeholder={`SELECT ${pk ? sqlIdentifier(pk, engine) : "*"} FROM ${sqlIdentifier(tableName, engine)} WHERE …`}
                />
              </div>

              <div className="mt-2.5 flex shrink-0 items-center gap-2">
                <StudioTooltip label="Run this SQL statement. Shortcut: Command Enter" side="top">
                  <button
                    onClick={() => run(false)}
                    disabled={busy || !sql.trim()}
                    className="inline-flex h-8 cursor-pointer items-center gap-[7px] rounded-lg bg-[var(--st-accent)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:cursor-default disabled:opacity-50"
                  >
                    <RunIcon />
                    <span>{busy ? "Running…" : "Run"}</span>
                    <span className="st-mono text-[11px] opacity-70">⌘⏎</span>
                  </button>
                </StudioTooltip>
                <StudioTooltip label="Open this query in a new SQL console tab" side="top">
                  <button
                    onClick={sendToSqlTab}
                    disabled={!sql.trim()}
                    className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-[var(--st-border)] px-3 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)] disabled:cursor-default disabled:opacity-50"
                  >
                    Send to SQL tab
                  </button>
                </StudioTooltip>
                <span className="flex-1" />
                <span className={cn("st-mono text-[11.5px]", error ? "text-[var(--st-danger)]" : "text-[var(--st-fg-faint)]")}>{status}</span>
              </div>

              {error && <p className="mt-2.5 shrink-0 rounded-md bg-[var(--st-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--st-danger)]">{error}</p>}
              {mutationNotice && !error && (
                <p className="mt-2.5 shrink-0 rounded-md bg-[var(--st-ok-bg)] px-3 py-2 text-[12.5px] text-[var(--st-ok)]">{mutationNotice}</p>
              )}

              {/* Where the result went, and how to re-aim it — the result
                  itself is up in the table grid (see onMatchChange above). */}
              {hasRowsToShow(result) && (
                <div className="mt-3 flex shrink-0 items-center gap-2.5 border-t border-[var(--st-border)] pt-3">
                  <div className="flex w-[180px] shrink-0 gap-0.5 rounded-[6px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)] p-0.5">
                    <StudioTooltip label="Show the query's own rows and columns in the table grid above" side="top">
                      <button onClick={() => setView("result")} className={toggleBtn(view === "result" || !paintableNow)}>
                        Results
                      </button>
                    </StudioTooltip>
                    <StudioTooltip
                      label={paintableNow ? `Keep showing ${tableName} and highlight the rows this query matched` : `Unavailable — the result doesn't include ${tableName}'s primary key`}
                      side="top"
                    >
                      <button disabled={!paintableNow} onClick={() => setView("highlight")} className={toggleBtn(view === "highlight" && paintableNow)}>
                        Highlight
                      </button>
                    </StudioTooltip>
                  </div>
                  <span className="st-mono truncate text-[11px] text-[var(--st-fg-faint)]">
                    {view === "highlight" && paintableNow ? `matching rows marked in ${tableName}` : "shown in the grid above"}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <StudioConfirm
        open={pendingConfirm}
        title="Run mutating SQL?"
        message={<pre className="st-mono overflow-x-auto rounded-md bg-[var(--st-input-bg)] p-3 text-xs text-[var(--st-fg)]">{sql}</pre>}
        confirmLabel="Run"
        tone="accent"
        busy={busy}
        onConfirm={() => run(true)}
        onCancel={() => setPendingConfirm(false)}
      />
    </div>
  );
}
