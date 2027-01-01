import { serializeValue } from "../../core/serialize";
import type { StudioRow } from "../../core/types";

/**
 * Array rows → row objects. Same-named columns (a JOIN's two "id"s) would
 * overwrite each other in an object, so repeats get a suffix: id, id_2.
 */
export function namedRows(names: string[], rows: unknown[][]): { columns: string[]; rows: StudioRow[] } {
  const used = new Set<string>();
  const columns = names.map((name) => {
    let unique = name;
    for (let n = 2; used.has(unique); n++) unique = `${name}_${n}`;
    used.add(unique);
    return unique;
  });
  return {
    columns,
    rows: rows.map((values) => {
      const row: StudioRow = {};
      columns.forEach((name, i) => (row[name] = serializeValue(values[i])));
      return row;
    }),
  };
}
