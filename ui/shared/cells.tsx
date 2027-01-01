"use client";

import { cn } from "./cn";

// Exact port of the reference prototype's cellFor()/width() helpers: the
// type-aware cell rendering (status pills, monospace ids/FKs, en-IN number
// grouping, UTC-formatted dates, width-aware clipping) and the fixed
// per-column-name width map its grids use.

export interface CellMeta {
  name: string;
  kind: string;
  enumName?: string | null;
  isId?: boolean;
  isFk?: boolean;
  /** Native SQL array column — `kind` is the element type, `v` is a JS array. */
  isArray?: boolean;
}

export interface CellSpec {
  node: React.ReactNode;
  title: string;
  justify: "start" | "end";
}

const TONE_CLASS: Record<string, string> = {
  ok: "bg-[var(--st-ok-bg)] text-[var(--st-ok)]",
  accent: "bg-[var(--st-accent-soft)] text-[var(--st-accent)]",
  neutral: "bg-[var(--st-neutral-bg)] text-[var(--st-fg-muted)]",
  warn: "bg-[var(--st-warn-bg)] text-[var(--st-warn)]",
  danger: "bg-[var(--st-danger-bg)] text-[var(--st-danger)]",
  faint: "bg-[var(--st-neutral-bg)] text-[var(--st-fg-faint)]",
};

// The prototype's BillStatus tone map, extended with this schema's actual
// enum values so equivalent states get the identical pill treatment.
const STATUS_TONE: Record<string, string> = {
  PAID: "ok",
  CONFIRMED: "ok",
  ACTIVE: "ok",
  COMPLETED: "ok",
  SUCCEEDED: "ok",
  APPROVED: "ok",
  SENT: "accent",
  DRAFT: "neutral",
  PARTIAL: "warn",
  PENDING: "warn",
  PROCESSING: "warn",
  QUEUED: "warn",
  OVERDUE: "danger",
  REJECTED: "danger",
  FAILED: "danger",
  ERROR: "danger",
  CANCELLED: "danger",
  VOID: "faint",
};

const MONO_FIELDS = new Set(["token", "tokenHash", "passwordHash", "gstin", "currency", "number", "sessionToken", "method"]);
const CELL_TEXT = "min-w-0 max-w-full truncate";

const COLUMN_WIDTHS: Record<string, number> = {
  id: 220, email: 200, name: 168, gstin: 160, address: 150, token: 250, passwordHash: 210,
  status: 118, role: 130, type: 118, filingFrequency: 148, isDeveloper: 108, revoked: 96,
  success: 96, emailVerified: 168, image: 110, createdAt: 172, updatedAt: 172, issueDate: 126,
  dueDate: 126, expires: 172, expiresAt: 172, subtotal: 128, taxAmount: 128, total: 138,
  currency: 92, durationMs: 108, statusCode: 108, method: 92, path: 230, action: 128,
  targetModel: 138, userEmail: 190, userRole: 130, number: 152, provider: 120,
  providerAccountId: 180, sessionToken: 220, identifier: 200,
};

export function columnWidthFor(name: string, isFk: boolean): number {
  return COLUMN_WIDTHS[name] ?? (isFk ? 220 : 150);
}

export const NUMERIC_KINDS = new Set(["Decimal", "Int", "BigInt", "Float"]);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const NO_ZONE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

export function formatStudioDate(v: string): { display: string; full: string } {
  // new Date() also accepts text like "12" and makes a year of it, so only a full date is formatted.
  if (!/^\d{4}-\d{2}-\d{2}/.test(v)) return { display: v, full: v };
  // A value without a zone is shown as stored: read as UTC, formatted as UTC.
  const d = new Date(NO_ZONE.test(v) ? `${v.replace(" ", "T")}Z` : v);
  if (isNaN(d.getTime())) return { display: v, full: v };
  const base = `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const full = `${base}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  const dateOnly =
    d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  return { display: dateOnly ? base : full, full };
}

// Works on the text, not on Number(): that would round long decimals, drop
// trailing zeros and change the last digits of whole numbers past 2^53.
// Anything that isn't a plain number (1e-7, NaN, Infinity) is shown as it came.
export function formatStudioNumber(v: unknown): string {
  const text = String(v);
  const m = /^(-?)(0|[1-9]\d*)(\.\d+)?$/.exec(text);
  if (!m) return text;
  return `${m[1]}${BigInt(m[2]).toLocaleString("en-IN")}${m[3] ?? ""}`;
}

// A Boolean column can hold other things: SQLite keeps whatever was written,
// and MySQL's tinyint(1) can be 5. null means "not a yes/no value".
export function booleanOf(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  const s = String(v).toLowerCase();
  if (s === "1" || s === "t" || s === "true") return true;
  if (s === "0" || s === "f" || s === "false") return false;
  return null;
}

function isBytesDescriptor(v: unknown): v is { kind: "bytes"; byteLength: number } {
  return typeof v === "object" && v !== null && (v as Record<string, unknown>).kind === "bytes";
}

export function cellFor(meta: CellMeta, v: unknown): CellSpec {
  if (v === null || v === undefined) {
    return { node: <span className="text-[var(--st-fg-faint)]">—</span>, title: "NULL", justify: "start" };
  }
  if (v === "") {
    return { node: <span className="text-[var(--st-fg-faint)]">(empty)</span>, title: "Empty text", justify: "start" };
  }
  if (isBytesDescriptor(v)) {
    const text = `‹binary · ${v.byteLength}B›`;
    return { node: <span className={cn("st-mono text-[var(--st-fg-muted)]", CELL_TEXT)}>{text}</span>, title: text, justify: "start" };
  }
  const title = typeof v === "object" ? JSON.stringify(v) : String(v);

  if (meta.isArray) {
    // Postgres's own array-literal braces — matches what the DB itself (and
    // tools like TablePlus) show for the same value, instead of a bare
    // comma list that reads like several columns ran together, or the
    // Int/Decimal branches below misfiring formatStudioNumber() on a
    // non-numeric value.
    const items = Array.isArray(v) ? v : [v];
    const text = `{${items.map((el) => (el === null ? "" : String(el))).join(", ")}}`;
    return { node: <span className={cn("st-mono", CELL_TEXT)}>{text}</span>, title: text, justify: "start" };
  }

  if (meta.enumName) {
    const s = String(v);
    const tone = STATUS_TONE[s] ?? "accent";
    return {
      node: (
        <span className={cn("inline-block whitespace-nowrap rounded-[5px] px-2 py-0.5 text-[11px] font-semibold tracking-[0.01em]", TONE_CLASS[tone])}>
          {s}
        </span>
      ),
      title,
      justify: "start",
    };
  }
  if (meta.kind === "Boolean") {
    const yes = booleanOf(v);
    return {
      node: (
        <span className={cn("st-mono", yes !== null && (yes ? "text-[var(--st-ok)]" : "text-[var(--st-fg-faint)]"), CELL_TEXT)}>
          {yes === null ? String(v) : String(yes)}
        </span>
      ),
      title,
      justify: "start",
    };
  }
  if (meta.kind === "Decimal" || meta.kind === "Float") {
    return { node: <span className={cn("st-mono", CELL_TEXT)}>{formatStudioNumber(v)}</span>, title, justify: "end" };
  }
  if (meta.kind === "Int" || meta.kind === "BigInt") {
    // No color override — inherits the grid's default --st-fg, same as
    // Decimal/Float/id values just above/below. This used to force the
    // dimmer --st-fg-muted, which made every integer column read noticeably
    // duller than its neighbors (most visibly id/quantity/flag columns
    // sitting right next to Decimal prices at full brightness).
    return { node: <span className={cn("st-mono", CELL_TEXT)}>{formatStudioNumber(v)}</span>, title, justify: "end" };
  }
  if (meta.kind === "DateTime") {
    const { display, full } = formatStudioDate(String(v));
    // Same reasoning as Int/BigInt above — dates are ordinary data, not
    // secondary/de-emphasized content, so they shouldn't render dimmer
    // than the rest of the row.
    return { node: <span className={cn("st-mono", CELL_TEXT)}>{display}</span>, title: full, justify: "start" };
  }
  if (meta.isId) {
    return { node: <span className={cn("st-mono", CELL_TEXT)}>{String(v)}</span>, title, justify: "start" };
  }
  if (meta.isFk) {
    return { node: <span className={cn("st-mono text-[var(--st-fk)]", CELL_TEXT)}>{String(v)}</span>, title, justify: "start" };
  }
  if (MONO_FIELDS.has(meta.name)) {
    return { node: <span className={cn("st-mono", CELL_TEXT)}>{String(v)}</span>, title, justify: "start" };
  }
  if (typeof v === "object") {
    return { node: <span className={cn("st-mono", CELL_TEXT)}>{JSON.stringify(v)}</span>, title, justify: "start" };
  }
  return { node: <span className={CELL_TEXT}>{String(v)}</span>, title, justify: "start" };
}
