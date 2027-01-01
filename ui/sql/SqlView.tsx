"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { snippet } from "@codemirror/autocomplete";
import { format as formatSql } from "sql-formatter";
import { useAnnounceSchemaChange, useSchemaChanged } from "../api/schemaEvents";
import { useStudioApi, useStudioFetch } from "../api/transport";
import { useStudio, type SqlLogEntry, type SqlResult, type SqlStats } from "../state/store";
import { StudioGrid } from "../table/StudioGrid";
import { SqlEditor } from "./SqlEditor";
import { StudioConfirm, StudioTooltip } from "../shared/ui";
import { cellFor, columnWidthFor, NUMERIC_KINDS, type CellMeta, type CellSpec } from "../shared/cells";
import { SqlTemplatesDialog } from "./SqlTemplatesDialog";
import { sqlTemplatePreview, sqlTemplatesFor, type SqlTemplate } from "./sqlTemplates";
import type { AllSchemaResponse } from "./schemaTypes";
import { sqlIdentifier, tablesInFrom } from "./sqlIdentifiers";
import { RunIcon, HistoryIcon, ChevronUpIcon, FormatIcon, BookOpenIcon } from "../shared/icons";
import { cn } from "../shared/cn";
import { nowTime } from "../shared/time";

// SQL console tab, per the reference design: editor card on top (Run with
// ⌘⏎, helper line, monospace status on the right), results grid filling the
// middle with cells typed via the queried table's schema, and the
// collapsible QUERY LOG docked to the bottom with OK/BLOCKED/ERROR entries.
// Mutating statements are confirmation-gated (and audit-logged server-side).

const MAX_LOG_ENTRIES = 50;
const EMPTY_STATS: SqlStats = { runs: 0, lastRunAt: null, lastDurationMs: null, lastRows: null, lastRowsAffected: null };
const FORMAT_OPTIONS = {
  keywordCase: "upper",
  dataTypeCase: "upper",
  tabWidth: 2,
  linesBetweenQueries: 1,
} as const;
const TEMPLATE_FAVORITES_KEY = "quipu-community.sqlTemplateFavorites";
const TEMPLATE_RECENTS_KEY = "quipu-community.sqlTemplateRecents";
function loadTemplateIds(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveTemplateIds(key: string, ids: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // localStorage can fail in private windows; favorites are still usable for this session.
  }
}

export function SqlView({ tabId }: { tabId: string }) {
  const studioFetch = useStudioFetch();
  const allSchema = useStudioApi<AllSchemaResponse>("/schema");
  const tab = useStudio((s) => s.sqlTabs[tabId]);
  const updateSqlTab = useStudio((s) => s.updateSqlTab);
  const showToast = useStudio((s) => s.showToast);
  const announceSchemaChange = useAnnounceSchemaChange();
  const engine = useStudio((s) => s.engine);
  const editorRef = useRef<ReactCodeMirrorRef>(null);
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [favoriteTemplateIds, setFavoriteTemplateIds] = useState<string[]>(() => loadTemplateIds(TEMPLATE_FAVORITES_KEY));
  const [recentTemplateIds, setRecentTemplateIds] = useState<string[]>(() => loadTemplateIds(TEMPLATE_RECENTS_KEY));

  const sql = tab?.sql ?? "";
  const result = tab?.result ?? null;
  const error = tab?.error ?? null;
  const lastMs = tab?.lastMs ?? null;
  const log = tab?.log ?? [];
  const logOpen = tab?.logOpen ?? false;
  const stats = tab?.stats ?? EMPTY_STATS;
  // Stable reference while the schema hasn't changed — it feeds ui/sql/SqlEditor.tsx's
  // extension memo, which reconfigures CodeMirror whenever it changes identity.
  const schemaModels = useMemo(() => allSchema.data?.models ?? [], [allSchema.data]);
  const templates = useMemo(() => sqlTemplatesFor(engine), [engine]);
  useSchemaChanged(() => void allSchema.refetch({ silent: true }));

  const beautify = useCallback(() => {
    const currentSql = editorRef.current?.view?.state.doc.toString() ?? sql;
    const raw = currentSql.trim();
    if (!raw) return;
    try {
      const language = engine === "mysql" || engine === "sqlite" ? engine : "postgresql";
      const formatted = formatSql(raw, { ...FORMAT_OPTIONS, language }).trim();
      if (formatted === raw) {
        showToast("SQL is already formatted");
        return;
      }
      updateSqlTab(tabId, { sql: formatted });
      showToast("Beautified SQL");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "SQL formatter failed");
    }
  }, [engine, showToast, sql, tabId, updateSqlTab]);

  const run = useCallback(async (confirmed: boolean) => {
    const currentSql = editorRef.current?.view?.state.doc.toString() ?? sql;
    const query = currentSql.trim();
    if (!query) return;
    setBusy(true);
    updateSqlTab(tabId, { error: null });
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
        const entry: SqlLogEntry = { time: nowTime(), sql: query, status: "blocked", detail: "blocked" };
        setPendingConfirm(true);
        updateSqlTab(tabId, { log: [entry, ...log].slice(0, MAX_LOG_ENTRIES) });
        return;
      }
      if (!d.success) {
        const entry: SqlLogEntry = { time: nowTime(), sql: query, status: "error", detail: d.message ?? "Query failed" };
        updateSqlTab(tabId, {
          error: d.message ?? "Query failed",
          result: null,
          lastMs: null,
          log: [entry, ...log].slice(0, MAX_LOG_ENTRIES),
        });
      } else {
        const detail =
          d.statementKind === "READ" ? `${d.rows?.length ?? 0} rows · ${ms} ms` : `${d.rowsAffected ?? 0} affected · ${ms} ms`;
        const entry: SqlLogEntry = { time: nowTime(), sql: query, status: "ok", detail };
        updateSqlTab(tabId, {
          result: d,
          error: null,
          lastMs: ms,
          log: [entry, ...log].slice(0, MAX_LOG_ENTRIES),
          stats: {
            runs: stats.runs + 1,
            lastRunAt: new Date().toISOString(),
            lastDurationMs: ms,
            lastRows: d.statementKind === "READ" ? d.rows?.length ?? 0 : null,
            lastRowsAffected: d.statementKind === "MUTATING" ? d.rowsAffected ?? 0 : null,
          },
        });
        // It may have changed rows, tables or columns that the sidebar and other tabs show.
        if (d.statementKind === "MUTATING") announceSchemaChange();
      }
      setPendingConfirm(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const entry: SqlLogEntry = { time: nowTime(), sql: query, status: "error", detail: msg };
      updateSqlTab(tabId, {
        error: msg,
        lastMs: null,
        log: [entry, ...log].slice(0, MAX_LOG_ENTRIES),
      });
      setPendingConfirm(false);
    } finally {
      setBusy(false);
    }
  }, [announceSchemaChange, log, sql, stats.runs, studioFetch, tabId, updateSqlTab]);

  const toggleFavoriteTemplate = useCallback((id: string) => {
    setFavoriteTemplateIds((current) => {
      const next = current.includes(id) ? current.filter((x) => x !== id) : [id, ...current];
      saveTemplateIds(TEMPLATE_FAVORITES_KEY, next);
      return next;
    });
  }, []);

  const insertTemplate = useCallback(
    (template: SqlTemplate) => {
      const view = editorRef.current?.view;
      if (view) {
        const { from, to } = view.state.selection.main;
        const before = view.state.sliceDoc(0, from);
        const after = view.state.sliceDoc(to);
        const prefix = before.trim().length > 0 && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
        const suffix = after.trim().length > 0 && !after.startsWith("\n") ? "\n\n" : "";
        snippet(`${prefix}${template.snippet}${suffix}`)(view, { label: template.title, type: "text" }, from, to);
        view.focus();
      } else {
        const preview = sqlTemplatePreview(template.snippet);
        updateSqlTab(tabId, { sql: sql.trim() ? `${sql}\n\n${preview}` : preview });
      }
      setRecentTemplateIds((current) => {
        const next = [template.id, ...current.filter((id) => id !== template.id)].slice(0, 8);
        saveTemplateIds(TEMPLATE_RECENTS_KEY, next);
        return next;
      });
      setTemplatesOpen(false);
      showToast(`Inserted ${template.title}`);
    },
    [showToast, sql, tabId, updateSqlTab],
  );

  // Type result cells with the queried table's column metadata (matched via
  // the FROM clause) — the prototype's exact trick for typed SQL results.
  const fromTable = tablesInFrom(sql)[0];
  const matchedModel =
    fromTable !== undefined
      ? (schemaModels.find((m) => m.name === fromTable) ?? schemaModels.find((m) => m.name.toLowerCase() === fromTable.toLowerCase()))
      : undefined;
  const metaFor = (col: string): CellMeta => {
    const f = matchedModel?.fields.find((x) => x.name === col && !x.isRelation);
    const isFk = Boolean(
      matchedModel?.fields.some((x) => x.isRelation && x.relationFromFields?.[0] === col && x.relationTo),
    );
    return f ? { name: col, kind: f.kind, enumName: f.enumName, isId: f.isId, isFk, isArray: f.isArray } : { name: col, kind: "String", isFk };
  };

  // A mutating statement can return rows too (INSERT … RETURNING, CALL, PRAGMA).
  const resultColumns = result?.columns ?? [];
  const hasGrid = result?.statementKind === "READ" || resultColumns.length > 0;
  const resultCells: CellSpec[][] = hasGrid ? (result?.rows ?? []).map((r) => resultColumns.map((c) => cellFor(metaFor(c), r[c]))) : [];

  const status = error
    ? "error"
    : pendingConfirm
      ? "mutating — confirmation required"
      : result?.statementKind === "READ"
        ? `${result.truncated ? "first " : ""}${result.rows?.length ?? 0} rows${lastMs != null ? ` · ${lastMs} ms` : ""}`
        : result?.statementKind === "MUTATING"
          ? `${result.rowsAffected ?? 0} affected${lastMs != null ? ` · ${lastMs} ms` : ""}`
          : "ready";
  const statusClass = error
    ? "text-[var(--st-danger)]"
    : pendingConfirm
      ? "text-[var(--st-warn)]"
      : result
        ? "text-[var(--st-ok)]"
        : "text-[var(--st-fg-faint)]";

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[var(--st-panel)]">
      {/* editor */}
      <div className="shrink-0 border-b border-[var(--st-border)] px-4 pb-3 pt-3.5">
        <div className="overflow-hidden rounded-[10px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)]">
          <SqlEditor
            ref={editorRef}
            value={sql}
            models={schemaModels}
            height="130px"
            onChange={(value) => updateSqlTab(tabId, { sql: value })}
            onRun={() => void run(false)}
            canRun={Boolean(sql.trim()) && !busy}
            onFormat={beautify}
            placeholder={schemaModels.length ? `SELECT * FROM ${sqlIdentifier(schemaModels[0].name, engine)} LIMIT 20;` : "Write a SQL query…"}
          />
        </div>
        <div className="mt-[11px] flex items-center gap-3">
          <StudioTooltip
            className="shrink-0"
            label={
              busy
                ? "Query is running"
                : sql.trim()
                  ? "Run this SQL statement. Shortcut: Command Enter"
                  : "Enter a SQL statement before running"
            }
          >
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
          <StudioTooltip
            className="shrink-0"
            label={
              sql.trim()
                ? "Format and indent this SQL statement with uppercase keywords"
                : "Enter SQL before formatting"
            }
          >
            <button
              onClick={beautify}
              disabled={!sql.trim()}
              className="inline-flex h-8 cursor-pointer items-center gap-[7px] rounded-lg border border-[var(--st-border)] px-3 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)] disabled:cursor-default disabled:opacity-50"
            >
              <FormatIcon />
              <span>Beautify</span>
              <span className="st-mono text-[11px] opacity-60">⇧⌥F</span>
            </button>
          </StudioTooltip>
          <StudioTooltip label="Open searchable SQL query templates" className="shrink-0">
            <button
              onClick={() => setTemplatesOpen(true)}
              className="inline-flex h-8 cursor-pointer items-center gap-[7px] rounded-lg border border-[var(--st-border)] px-3 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
            >
              <BookOpenIcon />
              <span>Templates</span>
            </button>
          </StudioTooltip>
          {/* min-w-0 (without flex-1 — this keeps its natural width and
              position exactly as before at normal widths) lets this text
              actually shrink below its intrinsic width instead of forcing
              the buttons after it to overlap once space runs out; truncate
              turns that into a clean ellipsis. */}
          <span className="min-w-0 truncate text-[11.5px] text-[var(--st-fg-muted)]">
            One statement at a time · mutating queries require confirmation.
          </span>
          {stats.runs > 0 && (
            <span className="st-mono shrink-0 text-[11.5px] text-[var(--st-fg-faint)]">
              runs {stats.runs} · last {stats.lastDurationMs ?? "—"} ms
            </span>
          )}
          <span className="flex-1" />
          <span className={cn("st-mono shrink-0 text-[11.5px]", statusClass)}>{status}</span>
        </div>
      </div>

      {/* results */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {error ? (
          <p className="m-4 rounded-md bg-[var(--st-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--st-danger)]">{error}</p>
        ) : hasGrid ? (
          <StudioGrid
            columns={resultColumns.map((c) => {
              const meta = metaFor(c);
              return {
                key: c,
                label: c,
                width: columnWidthFor(c, Boolean(meta.isFk)),
                justify: NUMERIC_KINDS.has(meta.kind) ? "end" : "start",
              };
            })}
            cells={resultCells}
            rowHeight={32}
            headerHeight={32}
            empty={<span className="text-[13px]">0 rows</span>}
          />
        ) : result?.statementKind === "MUTATING" ? (
          <p className="m-4 rounded-md bg-[var(--st-ok-bg)] px-3 py-2 text-[12.5px] text-[var(--st-ok)]">
            {result.rowsAffected ?? 0} row(s) affected.
          </p>
        ) : null}
      </div>

      {/* QUERY LOG — docked to the bottom */}
      <div className="shrink-0 border-t border-[var(--st-border)] bg-[var(--st-bar)]">
        <StudioTooltip label={`${logOpen ? "Hide" : "Show"} this tab's query execution history`} side="top" className="w-full">
          <button
            onClick={() => updateSqlTab(tabId, { logOpen: !logOpen })}
            className="flex h-[35px] w-full cursor-pointer select-none items-center gap-[9px] px-3.5 text-left hover:bg-[var(--st-row-hover)]"
          >
            <span className="inline-flex text-[var(--st-fg-muted)]">
              <HistoryIcon />
            </span>
            <span className="text-[11px] font-bold tracking-[0.05em] text-[var(--st-fg-muted)]">QUERY LOG</span>
            <span className="st-mono rounded-[5px] bg-[var(--st-neutral-bg)] px-[7px] py-px text-[10.5px] text-[var(--st-fg-faint)]">
              {log.length}
            </span>
            <span className="flex-1" />
            <span
              className="inline-flex text-[var(--st-fg-muted)] transition-transform duration-150"
              style={{ transform: `rotate(${logOpen ? 180 : 0}deg)` }}
            >
              <ChevronUpIcon />
            </span>
          </button>
        </StudioTooltip>
        {logOpen && (
          <div className="h-[196px] overflow-y-auto border-t border-[var(--st-border)] bg-[var(--st-panel)]">
            {log.length === 0 ? (
              <p className="flex h-full items-center justify-center text-[12.5px] text-[var(--st-fg-faint)]">
                No queries run yet — press Run to log a query.
              </p>
            ) : (
              log.map((entry: SqlLogEntry, i) => (
                <div
                  key={i}
                  className="flex items-center gap-[11px] border-b border-[var(--st-border)] px-3.5 py-[9px] hover:bg-[var(--st-row-hover)]"
                >
                  <span className="st-mono shrink-0 text-[11px] text-[var(--st-fg-faint)]">{entry.time}</span>
                  <span
                    className={cn(
                      "shrink-0 rounded-[5px] px-[7px] py-0.5 text-[9.5px] font-bold tracking-[0.03em]",
                      entry.status === "ok" && "bg-[var(--st-ok-bg)] text-[var(--st-ok)]",
                      entry.status === "blocked" && "bg-[var(--st-warn-bg)] text-[var(--st-warn)]",
                      entry.status === "error" && "bg-[var(--st-danger-bg)] text-[var(--st-danger)]",
                    )}
                  >
                    {entry.status === "ok" ? "OK" : entry.status === "blocked" ? "BLOCKED" : "ERROR"}
                  </span>
                  <span
                    className="st-mono flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-xs text-[var(--st-fg)]"
                    title={entry.sql}
                  >
                    {entry.sql.replace(/\s+/g, " ").trim()}
                  </span>
                  <span
                    className={cn(
                      "st-mono shrink-0 text-[11px]",
                      entry.status === "blocked"
                        ? "text-[var(--st-warn)]"
                        : entry.status === "error"
                          ? "text-[var(--st-danger)]"
                          : "text-[var(--st-fg-muted)]",
                    )}
                  >
                    {entry.detail}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <StudioConfirm
        open={pendingConfirm}
        title="Run mutating SQL?"
        message={
          <pre className="st-mono overflow-x-auto rounded-md bg-[var(--st-input-bg)] p-3 text-xs text-[var(--st-fg)]">{sql}</pre>
        }
        confirmLabel="Run"
        tone="accent"
        busy={busy}
        onConfirm={() => run(true)}
        onCancel={() => setPendingConfirm(false)}
      />
      <SqlTemplatesDialog
        open={templatesOpen}
        templates={templates}
        recentIds={recentTemplateIds}
        favoriteIds={favoriteTemplateIds}
        onClose={() => setTemplatesOpen(false)}
        onInsert={insertTemplate}
        onToggleFavorite={toggleFavoriteTemplate}
      />
    </div>
  );
}
