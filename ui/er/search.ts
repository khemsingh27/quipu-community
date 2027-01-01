// Search over tables, columns, keys and unique indexes.

import { typeLabel } from "../shared/schema";
import type { Link, SchemaModel, SearchResult } from "./types";
import { pkFieldOf, scalarFields } from "./modelFields";

export function makeSearchResults(models: SchemaModel[], links: Link[], query: string): SearchResult[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const byName = new Map(models.map((m) => [m.name, m]));
  const out: SearchResult[] = [];
  for (const m of models) {
    if (m.name.toLowerCase().includes(q)) {
      out.push({ id: `table:${m.name}`, kind: "table", table: m.name, title: m.name, subtitle: "Table" });
    }
    const pk = pkFieldOf(m);
    for (const f of scalarFields(m)) {
      const fk = links.find((l) => l.to === m.name && l.toColumn === f.name);
      const hay = `${m.name} ${f.name} ${f.kind} ${fk ? "foreign key fk" : ""} ${f.isId ? "primary key pk" : ""} ${f.isUnique ? "index unique" : ""}`.toLowerCase();
      if (!hay.includes(q)) continue;
      out.push({
        id: `${f.isId ? "pk" : fk ? "fk" : f.isUnique ? "idx" : "col"}:${m.name}:${f.name}`,
        kind: f.isId ? "primary-key" : fk ? "foreign-key" : f.isUnique ? "index" : "column",
        table: m.name,
        field: f.name,
        title: `${m.name}.${f.name}`,
        subtitle: f.isId ? "Primary key" : fk ? `Foreign key to ${fk.from}.${fk.fromColumn ?? pkFieldOf(byName.get(fk.from)) ?? "id"}` : f.isUnique ? "Unique index" : typeLabel(f),
      });
    }
    for (const set of m.uniqueFieldSets ?? []) {
      const label = set.join(", ");
      if (`${m.name} ${label} index unique`.toLowerCase().includes(q)) {
        out.push({ id: `idx:${m.name}:${label}`, kind: "index", table: m.name, field: set[0], title: `${m.name}(${label})`, subtitle: "Unique index" });
      }
    }
  }
  return out.slice(0, 80);
}
