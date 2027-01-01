/** True when JSON.parse would round a number in the document. */
function hasInexactNumber(json: string): boolean {
  if (!/\d[\d.]{15}/.test(json)) return false;
  const numbers = json.replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/-?\d[\d.]{15,}/g) ?? [];
  return numbers.some((n) => String(Number(n)) !== (n.includes(".") ? n.replace(/\.?0+$/, "") : n));
}

/**
 * Parses a JSON column. A document with a number JavaScript can't hold exactly
 * (9007199254740993) stays text, so it is shown and saved back with all its digits.
 */
export function parseExactJson(text: string): unknown {
  return hasInexactNumber(text) ? text : JSON.parse(text);
}
