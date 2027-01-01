import { register } from "node:module";
// Run: node --experimental-transform-types tests/filters-parity.mjs
register("./ts-resolve-hook.mjs", import.meta.url);
const core = await import("../core/filters.ts");
const ui = await import("../ui/table/filters.ts");
// Fails if the operator tables in core/filters.ts and ui/table/filters.ts drift apart.
const kinds = ["String", "Int", "Float", "Decimal", "BigInt", "DateTime", "Boolean", "Enum", "Json", "Bytes", "Relation", "Whatever"];
let bad = 0;
const check = (label, a, b) => {
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (!same) { bad++; console.log("MISMATCH", label, JSON.stringify(a), JSON.stringify(b)); }
};
for (const kind of kinds) for (const isArray of [false, true]) for (const isRelation of [false, true]) for (const filterable of [undefined, true, false]) {
  const f = { kind, isArray, isRelation, filterable };
  check(JSON.stringify(f), core.opsForField(f), ui.opsForField(f));
}
for (const op of core.opsForField({ kind: "String" }).concat(core.opsForField({ kind: "Int" }), core.opsForField({ kind: "Boolean" }))) check("count " + op, core.opValueCount(op), ui.opValueCount(op));
check("MAX_FILTERS", core.MAX_FILTERS, ui.MAX_FILTERS);
console.log(bad ? `${bad} mismatches` : "core and ui filter contracts match");
process.exit(bad ? 1 : 0);
