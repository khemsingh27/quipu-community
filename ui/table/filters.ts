import { isTimeColumn, type SchemaField } from "../shared/schema";

// UI side of the table "Filter" contract. Mirrors core/filters.ts (the UI
// package keeps its own copies of wire types); tests/filters-parity.mjs fails
// if the operator tables drift apart.

export type FilterOp =
  | "eq"
  | "neq"
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "is_true"
  | "is_false"
  | "is_empty"
  | "is_not_empty"
  | "is_null"
  | "is_not_null";

export interface RowFilter {
  column: string;
  op: FilterOp;
  value?: string | string[];
}

/** One editable row in the filter panel. `value` is what the user typed, not what goes on the wire. */
export interface FilterCond {
  id: number;
  column: string;
  op: FilterOp;
  value: string | string[];
}

export const MAX_FILTERS = 20;

const NULLS: FilterOp[] = ["is_null", "is_not_null"];

export function opsForField(field: Pick<SchemaField, "kind" | "isArray" | "isRelation" | "filterable">): FilterOp[] {
  if (field.isRelation || field.filterable === false) return [];
  if (field.isArray) return [...NULLS];
  switch (field.kind) {
    case "String":
      return ["eq", "neq", "contains", "not_contains", "starts_with", "ends_with", "is_empty", "is_not_empty", ...NULLS];
    case "Int":
    case "Float":
    case "Decimal":
    case "BigInt":
      return ["eq", "neq", "gt", "gte", "lt", "lte", "between", ...NULLS];
    case "DateTime":
      return ["gt", "lt", "between", ...NULLS];
    case "Boolean":
      return ["is_true", "is_false", ...NULLS];
    case "Enum":
      return ["eq", "neq", ...NULLS];
    default:
      return [...NULLS];
  }
}

export function opValueCount(op: FilterOp): 0 | 1 | 2 {
  if (op === "between") return 2;
  if (op === "is_true" || op === "is_false" || op === "is_empty" || op === "is_not_empty" || op === "is_null" || op === "is_not_null") return 0;
  return 1;
}

const COMMON_LABELS: Record<FilterOp, string> = {
  eq: "is",
  neq: "is not",
  contains: "contains",
  not_contains: "does not contain",
  starts_with: "starts with",
  ends_with: "ends with",
  gt: "greater than",
  gte: "greater than or equal",
  lt: "less than",
  lte: "less than or equal",
  between: "between",
  is_true: "is true",
  is_false: "is false",
  is_empty: "is empty",
  is_not_empty: "is not empty",
  is_null: "is null",
  is_not_null: "is not null",
};

/** Human label for an operator on a given column kind (dates read "is after"/"is before"). */
export function opLabel(op: FilterOp, kind: string): string {
  if (kind === "DateTime") {
    if (op === "gt") return "is after";
    if (op === "lt") return "is before";
  }
  return COMMON_LABELS[op];
}

/** A condition is ready to send once it has every value its operator needs. */
export function isFilterComplete(f: RowFilter): boolean {
  const n = opValueCount(f.op);
  if (n === 0) return true;
  if (n === 1) return typeof f.value === "string" && f.value.trim() !== "";
  return Array.isArray(f.value) && f.value.length === 2 && f.value.every((v) => v.trim() !== "");
}

const NUMERIC = new Set(["Int", "Float", "Decimal", "BigInt"]);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/** Draft row -> wire condition. A date `between` ends with the last moment of its end date. */
export function toWire(c: FilterCond, field: Pick<SchemaField, "kind" | "dbType">): RowFilter {
  const n = opValueCount(c.op);
  if (n === 0) return { column: c.column, op: c.op };
  const isTime = isTimeColumn(field);
  const clean = (v: string) => {
    // Half-typed times count as empty, so "10:" is not sent and refused by the database.
    if (isTime) return TIME.test(v.trim()) ? v.trim() : "";
    return NUMERIC.has(field.kind) ? v.trim() : v;
  };
  if (n === 1) return { column: c.column, op: c.op, value: clean(Array.isArray(c.value) ? (c.value[0] ?? "") : c.value) };
  const [from = "", to = ""] = Array.isArray(c.value) ? c.value : [c.value, ""];
  const end = field.kind === "DateTime" && DATE_ONLY.test(to) ? `${to} 23:59:59.999` : clean(to);
  return { column: c.column, op: c.op, value: [clean(from), end] };
}

/** The JSON for the `filters` query parameter - only complete conditions; "" when there are none. */
export function serializeFilters(filters: RowFilter[]): string {
  const ready = filters.filter(isFilterComplete);
  return ready.length ? JSON.stringify(ready) : "";
}
