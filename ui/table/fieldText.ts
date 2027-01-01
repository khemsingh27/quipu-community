import type { SchemaField } from "../shared/schema";

// Turns a column value into the text the Inspector edits, for the kinds where
// String(value) is not what the server can read back: arrays and JSON.

/** True when the item comes back unchanged from splitting "a, b, c" on the commas. */
function survivesCommaList(item: unknown): boolean {
  if (item === null || item === undefined || typeof item === "object") return false;
  const text = String(item);
  return text !== "" && text === text.trim() && !/[,"'\\{}[\]]/.test(text) && text.toLowerCase() !== "null";
}

/** "a, b, c" when that is safe, otherwise JSON: ["a, b",null,""]. */
export function arrayText(items: unknown[]): string {
  return items.length > 0 && items.every(survivesCommaList) ? items.map(String).join(", ") : JSON.stringify(items);
}

/**
 * The server sends a whole document as its own text when it holds a number that
 * JavaScript would round, like {"id":9007199254740993}. The digit check is the
 * one core/exact-json.ts uses to decide that.
 */
function isRawDocument(text: string): boolean {
  if (!/^\s*[{[]/.test(text) || !/\d[\d.]{15}/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The text for one column value that is not NULL. */
export function fieldText(field: Pick<SchemaField, "kind" | "isArray">, value: unknown, engine: string | null): string {
  if (Array.isArray(value) && field.isArray) return arrayText(value);
  if (field.kind === "Json") {
    // SQLite has no JSON type: the column holds the JSON source itself, already as text.
    // The other engines send the parsed value, so the text "abc" must get its quotes back.
    const asIs = typeof value === "string" && (engine === "sqlite" || isRawDocument(value));
    return asIs ? value : JSON.stringify(value);
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
