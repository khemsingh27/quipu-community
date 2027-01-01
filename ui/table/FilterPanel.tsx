"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isTimeColumn, type SchemaField } from "../shared/schema";
import { isFilterComplete, MAX_FILTERS, opLabel, opsForField, opValueCount, serializeFilters, toWire, type FilterCond, type FilterOp, type RowFilter } from "./filters";
import { XIcon } from "../shared/icons";
import { cn } from "../shared/cn";

// The table "Filter" feature: `useTableFilters` owns the conditions (local
// component state, not persisted) and decides which of them are sent to the
// server; `FilterPanel` is the popover that edits them. Conditions apply
// live: text typing is debounced, selects/dates apply immediately, and
// incomplete rows (a half-typed time too) are kept in the panel but never sent.

const DEBOUNCE_MS = 350;
const NUMERIC = new Set(["Int", "Float", "Decimal", "BigInt"]);

function emptyValue(op: FilterOp): string | string[] {
  const n = opValueCount(op);
  return n === 2 ? ["", ""] : "";
}

export interface TableFilters {
  conds: FilterCond[];
  /** Fields a condition can target (displayed, non-relation, with at least one operator). */
  columns: SchemaField[];
  /** Complete conditions currently applied to the rows request. */
  active: RowFilter[];
  /** `serializeFilters(active)`: "" when nothing is applied. */
  activeJson: string;
  add: () => void;
  update: (id: number, patch: Partial<Pick<FilterCond, "column" | "op" | "value">>, opts?: { typing?: boolean }) => void;
  remove: (id: number) => void;
  clear: () => void;
  /** Apply pending typed values right away (Enter in a value field). */
  flush: () => void;
}

export function useTableFilters(fields: SchemaField[] | undefined, onApplied: () => void): TableFilters {
  const [conds, setConds] = useState<FilterCond[]>([]);
  const [active, setActive] = useState<RowFilter[]>([]);
  const [activeJson, setActiveJson] = useState("");
  const [flushTick, setFlushTick] = useState(0);
  const nextId = useRef(1);
  const immediate = useRef(true);
  const onAppliedRef = useRef(onApplied);
  onAppliedRef.current = onApplied;

  const columns = useMemo(() => (fields ?? []).filter((f) => !f.isRelation && !f.isList && opsForField(f).length > 0), [fields]);
  const fieldOf = useMemo(() => new Map(columns.map((f) => [f.name, f])), [columns]);

  // Only conditions on columns that still exist can be sent (a rename/drop under us).
  const wire = useMemo(() => conds.filter((c) => fieldOf.has(c.column)).map((c) => toWire(c, fieldOf.get(c.column)!)), [conds, fieldOf]);
  const nextJson = useMemo(() => serializeFilters(wire), [wire]);

  useEffect(() => {
    if (nextJson === activeJson) return;
    const t = setTimeout(
      () => {
        setActive(wire.filter(isFilterComplete));
        setActiveJson(nextJson);
        onAppliedRef.current();
      },
      immediate.current ? 0 : DEBOUNCE_MS,
    );
    return () => clearTimeout(t);
    // wire is covered by nextJson; flushTick re-arms the timer with no delay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextJson, activeJson, flushTick]);

  // Schema changed under us: drop conditions whose column is gone, and reset
  // an operator that the column's (possibly new) type no longer supports.
  useEffect(() => {
    if (!fields) return;
    setConds((prev) => {
      let changed = false;
      const next: FilterCond[] = [];
      for (const c of prev) {
        const f = columns.find((x) => x.name === c.column);
        if (!f) {
          changed = true;
          continue;
        }
        const ops = opsForField(f);
        if (!ops.includes(c.op)) {
          next.push({ ...c, op: ops[0], value: emptyValue(ops[0]) });
          changed = true;
        } else next.push(c);
      }
      return changed ? next : prev;
    });
  }, [fields, columns]);

  const add = useCallback(() => {
    const first = columns[0];
    if (!first) return;
    immediate.current = true;
    setConds((prev) => {
      if (prev.length >= MAX_FILTERS) return prev;
      const op = opsForField(first)[0];
      return [...prev, { id: nextId.current++, column: first.name, op, value: emptyValue(op) }];
    });
  }, [columns]);

  const update = useCallback<TableFilters["update"]>((id, patch, opts) => {
    immediate.current = !opts?.typing;
    setConds((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  const remove = useCallback((id: number) => {
    immediate.current = true;
    setConds((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const clear = useCallback(() => {
    immediate.current = true;
    setConds([]);
  }, []);

  const flush = useCallback(() => {
    immediate.current = true;
    setFlushTick((t) => t + 1);
  }, []);

  return { conds, columns, active, activeJson, add, update, remove, clear, flush };
}

const CONTROL =
  "h-[28px] min-w-0 rounded-[6px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-2 text-[12.5px] text-[var(--st-fg)] outline-none focus-visible:border-[var(--st-accent)]";
const GHOST_BTN =
  "h-[26px] shrink-0 cursor-pointer rounded-[6px] border border-[var(--st-border)] px-2.5 text-[12px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)] focus-visible:border-[var(--st-accent)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent";

const MARGIN = 8;
const MAX_WIDTH = 520;

export function FilterPanel({
  open,
  anchor,
  bounds,
  filters,
  error,
  onClose,
}: {
  open: boolean;
  /** The toolbar button; the panel hangs under it and Escape returns focus to it. */
  anchor: HTMLElement | null;
  /** The pane the table lives in; the panel never extends past it. */
  bounds: HTMLElement | null;
  filters: TableFilters;
  /** Message from a rejected rows request (e.g. a bad number), shown at the panel bottom. */
  error: string | null;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const focusAfter = useRef<number | "add" | "new" | null>(null);
  const { conds, columns, add, update, remove, clear, flush } = filters;
  const root = anchor?.closest<HTMLElement>(".quipu-community") ?? null;
  const atLimit = conds.length >= MAX_FILTERS;

  const place = useCallback(() => {
    if (!anchor) return;
    const a = anchor.getBoundingClientRect();
    const b = bounds?.getBoundingClientRect();
    const minLeft = Math.max(b?.left ?? 0, 0) + MARGIN;
    const maxRight = Math.min(b?.right ?? window.innerWidth, window.innerWidth) - MARGIN;
    const width = Math.max(240, Math.min(MAX_WIDTH, window.innerWidth * 0.92, maxRight - minLeft));
    const left = Math.max(minLeft, Math.min(a.left, maxRight - width));
    const top = a.bottom + 6;
    setPos({ left, top, width, maxHeight: Math.max(180, window.innerHeight - top - MARGIN) });
  }, [anchor, bounds]);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    const ro = bounds && typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    if (bounds) ro?.observe(bounds);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      ro?.disconnect();
    };
  }, [open, place, bounds]);

  // Focus the first control once the panel is actually visible.
  const placed = pos !== null;
  useEffect(() => {
    if (!open || !placed) return;
    panelRef.current?.querySelector<HTMLElement>("select, input, button")?.focus();
    // Only when it first appears; later re-placements must not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    // The panel is portaled to the end of the DOM, so native Tab order would skip it.
    // Tab from the anchor enters the panel; inside, Tab/Shift+Tab wrap at the ends.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" && !e.defaultPrevented && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const panel = panelRef.current;
        if (!panel) return;
        const items = Array.from(panel.querySelectorAll<HTMLElement>("select, input, button, textarea, [tabindex]")).filter(
          (el) => el !== panel && !(el as HTMLButtonElement).disabled && el.getAttribute("tabindex") !== "-1" && el.getClientRects().length > 0,
        );
        if (items.length === 0) return;
        const cur = document.activeElement;
        const first = items[0];
        const last = items[items.length - 1];
        if (cur === anchor && !e.shiftKey) {
          e.preventDefault();
          first.focus();
        } else if (cur === panel || (cur && panel.contains(cur))) {
          if (e.shiftKey && (cur === first || cur === panel)) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && (cur === last || cur === panel)) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
      if (anchor?.isConnected) anchor.focus();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, anchor, onClose]);

  // After adding/removing a row, keep focus inside the panel instead of dropping it to <body>.
  useEffect(() => {
    const target = focusAfter.current;
    if (target === null) return;
    focusAfter.current = null;
    if (target === "add") addRef.current?.focus();
    else if (target === "new") panelRef.current?.querySelector<HTMLElement>(`[data-fp-col="${conds.length - 1}"]`)?.focus();
    else panelRef.current?.querySelector<HTMLElement>(`[data-fp-remove="${target}"]`)?.focus();
  }, [conds.length]);

  if (!open) return null;

  const removeAt = (index: number, id: number) => {
    focusAfter.current = conds.length <= 1 ? "add" : Math.min(index, conds.length - 2);
    remove(id);
  };

  const panel = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Filter rows"
      tabIndex={-1}
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        width: pos?.width ?? MAX_WIDTH,
        maxHeight: pos?.maxHeight,
        visibility: pos ? "visible" : "hidden",
      }}
      className="st-filter-panel fixed z-[200] flex outline-none max-w-[92vw] flex-col rounded-[8px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] text-[12.5px] text-[var(--st-fg)] shadow-[var(--st-card-shadow)]"
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {conds.length === 0 ? (
          <p className="text-[var(--st-fg-muted)]">No conditions. Add one to narrow the rows by a column value.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {conds.map((c, i) => {
              const n = i + 1;
              const field = columns.find((f) => f.name === c.column);
              const kind = field?.kind ?? "String";
              const ops = field ? opsForField(field) : [];
              const count = opValueCount(c.op);
              const vals = Array.isArray(c.value) ? c.value : [c.value, ""];
              const isTime = field !== undefined && isTimeColumn(field);
              const isDate = kind === "DateTime" && !isTime;
              const valueInput = (index: 0 | 1 | null, label: string) => {
                const value = index === null ? (Array.isArray(c.value) ? (c.value[0] ?? "") : c.value) : (vals[index] ?? "");
                const set = (v: string, typing: boolean) => update(c.id, { value: index === null ? v : index === 0 ? [v, vals[1] ?? ""] : [vals[0] ?? "", v] }, { typing });
                if (kind === "Enum") {
                  return (
                    <select key={label} aria-label={label} value={value} onChange={(e) => set(e.target.value, false)} className={cn(CONTROL, "w-full flex-1")}>
                      <option value="">Select value</option>
                      {(field?.enumValues ?? []).map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  );
                }
                return (
                  <input
                    key={label}
                    type={isDate ? "date" : "text"}
                    inputMode={NUMERIC.has(kind) ? "decimal" : undefined}
                    aria-label={label}
                    placeholder={isTime ? "HH:MM" : undefined}
                    title={isDate && index === 1 ? "End date is inclusive: the whole day is included" : isTime ? "HH:MM or HH:MM:SS" : undefined}
                    value={value}
                    onChange={(e) => set(e.target.value, !isDate)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        flush();
                      }
                    }}
                    autoComplete="off"
                    spellCheck={false}
                    className={cn(CONTROL, "w-full flex-1")}
                  />
                );
              };
              return (
                <li key={c.id}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      data-fp-col={i}
                      aria-label={`Condition ${n} column`}
                      value={c.column}
                      onChange={(e) => {
                        const f = columns.find((x) => x.name === e.target.value);
                        if (!f) return;
                        const op = opsForField(f)[0];
                        update(c.id, { column: f.name, op, value: emptyValue(op) });
                      }}
                      className={cn(CONTROL, "flex-[1_1_96px]")}
                    >
                      {!field && <option value={c.column}>{c.column}</option>}
                      {columns.map((f) => (
                        <option key={f.name} value={f.name}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`Condition ${n} operator`}
                      value={c.op}
                      onChange={(e) => {
                        const op = e.target.value as FilterOp;
                        const was = opValueCount(c.op);
                        const now = opValueCount(op);
                        const value: string | string[] = now === was ? c.value : now === 2 ? [Array.isArray(c.value) ? "" : c.value, ""] : now === 1 ? (Array.isArray(c.value) ? (c.value[0] ?? "") : c.value) : "";
                        update(c.id, { op, value });
                      }}
                      className={cn(CONTROL, "flex-[1_1_96px]")}
                    >
                      {ops.map((op) => (
                        <option key={op} value={op}>
                          {opLabel(op, kind)}
                        </option>
                      ))}
                    </select>
                    {count === 1 && <div className="flex min-w-[90px] flex-[1_1_100px]">{valueInput(null, `Condition ${n} value`)}</div>}
                    {count === 2 && (
                      <div className="flex min-w-[150px] flex-[2_1_200px] items-center gap-1.5">
                        {valueInput(0, `Condition ${n} from`)}
                        <span className="shrink-0 text-[11.5px] text-[var(--st-fg-faint)]">to</span>
                        {valueInput(1, `Condition ${n} to`)}
                      </div>
                    )}
                    <button
                      type="button"
                      data-fp-remove={i}
                      aria-label={`Remove condition ${n}`}
                      title={`Remove condition ${n}`}
                      onClick={() => removeAt(i, c.id)}
                      className="inline-flex h-[28px] w-[28px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--st-accent)]"
                    >
                      <XIcon size={12} />
                    </button>
                  </div>
                  {isDate && c.op === "between" && <p className="mt-1 text-[11px] text-[var(--st-fg-faint)]">End date is inclusive.</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {error && (
        <p role="alert" className="mx-3 mb-2 shrink-0 rounded-md bg-[var(--st-danger-bg)] px-2.5 py-1.5 text-[12px] text-[var(--st-danger)]">
          {error}
        </p>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--st-border)] px-3 py-2">
        <span className="min-w-0 flex-1 basis-[150px] text-[11.5px] text-[var(--st-fg-faint)]">
          {atLimit ? `Limit of ${MAX_FILTERS} conditions reached` : "Rows must match ALL conditions"}
        </span>
        <button
          ref={addRef}
          type="button"
          onClick={() => {
            focusAfter.current = "new";
            add();
          }}
          disabled={atLimit || columns.length === 0}
          title={atLimit ? `At most ${MAX_FILTERS} conditions` : undefined}
          className={GHOST_BTN}
        >
          Add condition
        </button>
        <button type="button" onClick={clear} disabled={conds.length === 0} className={GHOST_BTN}>
          Clear all
        </button>
      </div>
    </div>
  );

  return createPortal(panel, root ?? document.body);
}
