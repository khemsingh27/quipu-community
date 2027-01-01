import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";

// Row-object <-> CSV for Quipu export/import. RFC4180-correct quoting
// via csv-parse/csv-stringify rather than hand-rolled — a naive split(",")
// silently corrupts the first embedded comma/quote/newline in a real field
// (real schemas are full of them).
// Rows going in are expected to already be JSON-safe (via serialize.ts in core).

export function rowsToCsv(rows: Record<string, unknown>[], columns: string[]): string {
  return stringify(rows, {
    header: true,
    columns,
    cast: {
      object: (value) => (value === null ? "" : JSON.stringify(value)),
      boolean: (value) => String(value),
    },
  });
}

export function csvToRows(csv: string): Record<string, string>[] {
  return parse(csv, { columns: true, skip_empty_lines: true, trim: true });
}
