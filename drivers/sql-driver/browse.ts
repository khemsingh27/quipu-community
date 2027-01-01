import type { ListRowsParams, SchemaModel } from "../../core/types";
import type { SqlDriverContext } from "./context";
import type { FilterConditions } from "./conditions";

export type Browse = ReturnType<typeof createBrowse>;

export function createBrowse(ctx: SqlDriverContext, conditions: FilterConditions) {
  const { dialect, q } = ctx;
  const { invalid, filterCondition } = conditions;

  // ── rows browse (shared by listRows and export) ───────────────────────────

  function browseClauses(schema: SchemaModel, params: ListRowsParams): { where: string; order: string } {
    const scalar = schema.fields.filter((f) => !f.isRelation);
    const query = params.q?.trim();
    const searchable = query ? scalar.filter((f) => f.searchable) : [];
    // The quick-search group is wrapped in parentheses: it is an OR chain, and
    // without them "a OR b AND filter" would bind as "a OR (b AND filter)".
    const conditions: string[] = [];
    if (searchable.length) {
      conditions.push(`(${searchable.map((f) => dialect.textMatchCondition(q(f.name), query!, "contains")).join(" OR ")})`);
    } else if (query) {
      conditions.push("1 = 0"); // no text column to search in, so nothing matches
    }
    if (params.filters?.length) {
      if (!Array.isArray(params.filters)) invalid("filters must be an array");
      for (const filter of params.filters) conditions.push(filterCondition(schema, filter));
    }
    const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
    const sortField = params.sortBy ? scalar.find((f) => f.name === params.sortBy && f.sortable) : null;
    const fallback = scalar.find((f) => f.name === "createdAt") ?? scalar.find((f) => f.name === schema.pkField) ?? scalar.find((f) => f.sortable);
    const sortDir = params.sortBy && params.sortDir !== "asc" ? "DESC" : "ASC";
    // The key comes last to break ties. Without it, rows with the same value
    // have no fixed order and a page could repeat or skip some. Same direction
    // as the sort, so an index still covers both.
    const first = sortField ?? fallback;
    const sorted = [...(first ? [first] : []), ...scalar.filter((f) => f.isId && f !== first)];
    const order = sorted.length ? ` ORDER BY ${sorted.map((f) => `${q(f.name)} ${sortDir}`).join(", ")}` : "";
    return { where, order };
  }

  return { browseClauses };
}
