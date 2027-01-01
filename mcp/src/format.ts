// Bounds what a tool puts on the wire. A query can return 1000 rows of long
// text; the client's context window is the limit that matters.

export const MAX_RESPONSE_CHARS = 60_000;
export const MAX_CELL_CHARS = 4_000;

export interface QueryPayload {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  elapsedMs: number;
  note?: string;
}

function clipValue(value: unknown, state: { clipped: number }): unknown {
  if (typeof value === "string") {
    if (value.length <= MAX_CELL_CHARS) return value;
    state.clipped++;
    return `${value.slice(0, MAX_CELL_CHARS)}...[cut: ${value.length - MAX_CELL_CHARS} more characters]`;
  }
  if (Array.isArray(value)) return value.map((v) => clipValue(v, state));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = clipValue(v, state);
    return out;
  }
  return value;
}

/** Clips long cells, then drops rows from the end until the JSON fits. Sets truncated and a note when anything was cut. */
export function capQueryPayload(payload: QueryPayload): QueryPayload {
  const state = { clipped: 0 };
  let rows = payload.rows.map((row) => clipValue(row, state) as Record<string, unknown>);
  const build = (count: number, extra: string[]): QueryPayload => {
    const notes = [...extra];
    if (payload.truncated && count === payload.rows.length) notes.unshift("More rows exist than were returned (maxRows).");
    const result: QueryPayload = { ...payload, rows: rows.slice(0, count), rowCount: count, truncated: payload.truncated || count < payload.rows.length };
    if (notes.length) result.note = notes.join(" ");
    return result;
  };
  const extra: string[] = [];
  if (state.clipped) extra.push(`${state.clipped} long text value(s) were cut to ${MAX_CELL_CHARS} characters; select substr() of the column to read the rest.`);
  let count = rows.length;
  if (JSON.stringify(build(count, extra)).length > MAX_RESPONSE_CHARS) {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (JSON.stringify(build(mid, extra)).length <= MAX_RESPONSE_CHARS) lo = mid;
      else hi = mid - 1;
    }
    count = lo;
    extra.push(`The response was cut to ${count} of ${payload.rows.length} rows to stay under ${MAX_RESPONSE_CHARS} characters. Select fewer columns or add a WHERE/LIMIT.`);
  }
  return build(count, extra);
}
