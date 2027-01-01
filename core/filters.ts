import { StudioError } from "./errors";
import type { FilterOp, RowFilter, SchemaField } from "./types";

// Re-exported so existing importers can keep taking the filter types from here.
export type { FilterOp, RowFilter } from "./types";

// Wire contract for the table "Filter" panel: a list of conditions that are
// ANDed together (and ANDed with the quick-search box `q`). The browser sends
// structure only - column + operator + value - never SQL text; the driver
// validates every column against the schema and renders values through the
// dialect. ui/table/filters.ts mirrors this file (the UI package doesn't import
// core); tests/filters-parity.mjs fails if the two operator tables drift.

export const MAX_FILTERS = 20;
export const MAX_FILTERS_JSON_CHARS = 16_384;
export const MAX_FILTER_VALUE_CHARS = 1_000;

const ALL_OPS: readonly FilterOp[] = [
  "eq", "neq", "contains", "not_contains", "starts_with", "ends_with",
  "gt", "gte", "lt", "lte", "between",
  "is_true", "is_false", "is_empty", "is_not_empty", "is_null", "is_not_null",
];

const NULLS: FilterOp[] = ["is_null", "is_not_null"];

/** Operators offered (and accepted) for a column. DateTime uses gt/lt for "after"/"before". */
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
      return [...NULLS]; // Json, Bytes, anything unknown
  }
}

/** How many values an operator needs: 0 (is_null...), 1, or 2 (between). */
export function opValueCount(op: FilterOp): 0 | 1 | 2 {
  if (op === "between") return 2;
  if (op === "is_true" || op === "is_false" || op === "is_empty" || op === "is_not_empty" || op === "is_null" || op === "is_not_null") return 0;
  return 1;
}

function bad(message: string): never {
  throw new StudioError(422, message, "VALIDATION_ERROR");
}

/** Parses and shape-checks the `filters` query parameter (a JSON array). Column/operator-vs-schema checks happen in the driver. */
export function parseFiltersParam(raw: string | null | undefined): RowFilter[] {
  if (!raw) return [];
  if (raw.length > MAX_FILTERS_JSON_CHARS) bad("The filters parameter is too large");
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    bad("The filters parameter must be valid JSON");
  }
  if (!Array.isArray(data)) bad("The filters parameter must be a JSON array");
  if (data.length > MAX_FILTERS) bad(`At most ${MAX_FILTERS} filters are allowed`);
  return data.map((item, i): RowFilter => {
    if (!item || typeof item !== "object" || Array.isArray(item)) bad(`Filter ${i + 1} must be an object`);
    const { column, op, value } = item as Record<string, unknown>;
    if (typeof column !== "string" || !column || column.length > 255) bad(`Filter ${i + 1} needs a column name`);
    if (typeof op !== "string" || !ALL_OPS.includes(op as FilterOp)) bad(`Filter ${i + 1} has an unknown operator`);
    const count = opValueCount(op as FilterOp);
    const text = (v: unknown): string => {
      if (typeof v !== "string" || v.length > MAX_FILTER_VALUE_CHARS) bad(`Filter ${i + 1} has an invalid value`);
      return v;
    };
    if (count === 0) return { column, op: op as FilterOp };
    if (count === 1) return { column, op: op as FilterOp, value: text(value) };
    if (!Array.isArray(value) || value.length !== 2) bad(`Filter ${i + 1} needs two values for "between"`);
    return { column, op: op as FilterOp, value: [text(value[0]), text(value[1])] };
  });
}
