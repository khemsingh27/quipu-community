// localStorage access for the ER diagram (positions, pinned and locked tables).

const STORAGE_PREFIX = "quipu-community.er";
type SavedPart = "positions" | "locked" | "pinned";

/** One set of keys per open database, so two databases with the same table names don't move each other's cards. */
export function storageKey(endpoint: string, part: SavedPart): string {
  return `${STORAGE_PREFIX}.${endpoint}.${part}`;
}

/** This database's saved value, or the one from before the keys were split per database. */
export function storageReadFor<T>(endpoint: string, part: SavedPart, fallback: T): T {
  return storageRead(storageKey(endpoint, part), storageRead(`${STORAGE_PREFIX}.${part}`, fallback));
}

function storageRead<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function storageWrite<T>(key: string, value: T) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Best-effort persistence only; the diagram remains usable without it.
  }
}
