import { StudioError } from "../../core/errors";
import type { SchemaField, SchemaModel } from "../../core/types";
import { opsForField, type RowFilter } from "../../core/filters";
import { baseTypeToken } from "../dialects/shared";
import type { SqlDriverContext } from "./context";
import type { ValueRendering } from "./values";

export type FilterConditions = ReturnType<typeof createFilterConditions>;

export function createFilterConditions(ctx: SqlDriverContext, values: ValueRendering) {
  const { dialect, q } = ctx;
  const { renderValue } = values;

  // ── Filter panel conditions ───────────────────────────────────────────────

  const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
  const INTEGER_RE = /^[+-]?\d+$/;
  const DATETIME_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?$/;
  const TIME_RE = /^\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?$/;

  // User text is echoed back in 422 messages (as JSON, so it can't break the
  // response) - clip it so a 1000-char value doesn't make a 1000-char error.
  const clip = (text: string): string => (text.length > 60 ? `${text.slice(0, 60)}...` : text);
  const invalid = (message: string): never => {
    throw new StudioError(422, message, "VALIDATION_ERROR");
  };

  // Checks one raw value against the column's kind and returns the SQL literal
  // for it. Nothing from the user is ever spliced in unrendered.
  function checkedLiteral(raw: string, field: SchemaField): string {
    const text = raw.trim();
    switch (field.kind) {
      case "Int":
      case "BigInt":
      case "Float":
      case "Decimal": {
        const ok = field.kind === "Int" || field.kind === "BigInt" ? INTEGER_RE.test(text) || NUMBER_RE.test(text) : NUMBER_RE.test(text);
        if (!ok || !Number.isFinite(Number(text))) invalid(`"${clip(raw)}" is not a valid number for column ${field.name}`);
        return renderValue(text, field);
      }
      case "DateTime": {
        const isTimeOfDay = /^time(?!stamp)/.test(baseTypeToken(field.dbType ?? ""));
        const ok = isTimeOfDay ? TIME_RE.test(text) : DATETIME_RE.test(text) && !Number.isNaN(Date.parse(text.replace(" ", "T")));
        if (!ok) invalid(`"${clip(raw)}" is not a valid ${isTimeOfDay ? "time" : "date"} for column ${field.name}`);
        return renderValue(text, field);
      }
      case "Enum":
        if (!field.enumValues?.includes(raw)) invalid(`"${clip(raw)}" is not one of the allowed values for column ${field.name}`);
        return renderValue(raw, field);
      default:
        // String: kept verbatim (not trimmed) and not turned into NULL when empty.
        return dialect.literal(raw);
    }
  }

  // The same conversion as the column gets, so both sides have one form.
  const filterLiteral = (raw: string, field: SchemaField): string =>
    field.kind === "String" ? checkedLiteral(raw, field) : dialect.comparableExpr(checkedLiteral(raw, field), field);

  function filterCondition(schema: SchemaModel, filter: RowFilter): string {
    const column = typeof filter?.column === "string" ? filter.column : "";
    const field = schema.fields.find((f) => f.name === column);
    if (!field || field.isRelation) invalid(`Unknown column "${clip(column)}" on table ${schema.name}`);
    const f = field as SchemaField;
    const allowed = opsForField(f);
    if (!allowed.includes(filter.op)) {
      invalid(
        allowed.length === 0
          ? `Column ${f.name} can't be filtered`
          : `Operator "${clip(String(filter.op))}" isn't valid for column ${f.name} (${f.isArray ? `${f.kind} array` : f.kind}); use one of: ${allowed.join(", ")}`,
      );
    }
    const col = q(f.name);
    // Postgres refuses a NUL character in text with an unhelpful driver error; say so up front.
    const noNul = (v: string): string => (v.includes("\u0000") ? invalid(`Filter values for column ${f.name} can't contain a NUL character`) : v);
    const one = (): string => {
      if (typeof filter.value !== "string") invalid(`Operator "${filter.op}" on column ${f.name} needs a value`);
      return noNul(filter.value as string);
    };
    const two = (): [string, string] => {
      if (!Array.isArray(filter.value) || filter.value.length !== 2 || filter.value.some((v) => typeof v !== "string")) {
        invalid(`Operator "between" on column ${f.name} needs two values`);
      }
      return (filter.value as [string, string]).map(noNul) as [string, string];
    };

    // Equality on String compares text; uuid/inet/... columns are cast first so a
    // half-typed uuid is a plain "no match" instead of a database type error.
    const valueCol = f.kind === "String" ? dialect.textExpr(col, f.dbType ?? "") : dialect.comparableExpr(col, f);

    switch (filter.op) {
      case "eq":
        return `${valueCol} = ${filterLiteral(one(), f)}`;
      // "is not X" must keep rows where the column is NULL: in SQL, NULL <> 'x' is
      // NULL (not true), so a bare <> would silently drop every unset row.
      case "neq":
        return `(${col} IS NULL OR ${valueCol} <> ${filterLiteral(one(), f)})`;
      case "contains":
      case "starts_with":
      case "ends_with":
        return dialect.textMatchCondition(col, one(), filter.op);
      // Same reasoning as neq: NULL NOT LIKE x is NULL, so NULL rows are added back.
      case "not_contains":
        return `(${col} IS NULL OR NOT (${dialect.textMatchCondition(col, one(), "contains")}))`;
      case "gt":
        return `${valueCol} > ${filterLiteral(one(), f)}`;
      case "gte":
        return `${valueCol} >= ${filterLiteral(one(), f)}`;
      case "lt":
        return `${valueCol} < ${filterLiteral(one(), f)}`;
      case "lte":
        return `${valueCol} <= ${filterLiteral(one(), f)}`;
      case "between": {
        const [from, to] = two();
        return `${valueCol} BETWEEN ${filterLiteral(from, f)} AND ${filterLiteral(to, f)}`;
      }
      case "is_true":
        return dialect.booleanCondition(col, true);
      case "is_false":
        return dialect.booleanCondition(col, false);
      case "is_empty":
        return `(${col} IS NULL OR ${valueCol} = '')`;
      case "is_not_empty":
        return `(${col} IS NOT NULL AND ${valueCol} <> '')`;
      case "is_null":
        return `${col} IS NULL`;
      case "is_not_null":
        return `${col} IS NOT NULL`;
      default:
        return invalid(`Unknown operator "${clip(String(filter.op))}"`);
    }
  }

  return { invalid, filterCondition };
}
