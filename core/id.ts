// Default id generator for string primary keys that have no database-side
// default (e.g. columns whose ids an ORM used to mint client-side, like
// Prisma's cuid()). Produces a cuid-shaped 25-char id: "c" + timestamp +
// random, collision-safe enough for a management tool's inserts.

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

function randomBase36(length: number): string {
  let out = "";
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % 36];
  return out;
}

export function generateStringId(): string {
  const ts = Date.now().toString(36);
  return `c${ts}${randomBase36(24 - ts.length)}`;
}
