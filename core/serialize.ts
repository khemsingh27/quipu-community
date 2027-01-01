// Row values crossing the studio API boundary: DB driver output → JSON-safe
// values. ORM-agnostic — decimal objects are duck-typed (decimal.js /
// Prisma.Decimal both expose s/e/d and a lossless toString) instead of
// importing any client library.

function isDecimalLike(value: object): boolean {
  const v = value as { s?: unknown; e?: unknown; d?: unknown };
  return typeof v.s === "number" && typeof v.e === "number" && Array.isArray(v.d);
}

export function serializeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value.toString();
  // JSON has no NaN or Infinity and would send them as null.
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return { kind: "bytes", byteLength: value.byteLength };
  if (Array.isArray(value)) return value.map(serializeValue);
  if (typeof value === "object") {
    if (isDecimalLike(value)) return String(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = serializeValue(v);
    return out;
  }
  return value;
}

export function serializeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k] = serializeValue(v);
  return out;
}
