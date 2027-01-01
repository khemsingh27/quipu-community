import { StudioError, WRITES_LOCKED_MESSAGE } from "../core/errors";
import { getConnection } from "./store";
import { hasOpenTab } from "./live";

// A connection marked Production opens read-only, so nobody changes live data
// by accident. Writes are turned on per connection, and only for as long as it
// is open: closing its last database or restarting the server locks it again.
// MCP reads go through the separate read-only query path.

const writesOn = new Set<string>();

/** "locked" or "allowed" for a Production connection, undefined for any other. */
export async function writeState(connectionId: string): Promise<"locked" | "allowed" | undefined> {
  const connection = await getConnection(connectionId);
  if (connection?.environment !== "production") return undefined;
  return writesOn.has(connectionId) ? "allowed" : "locked";
}

export async function requireWrites(connectionId: string): Promise<void> {
  if ((await writeState(connectionId)) === "locked") throw new StudioError(403, WRITES_LOCKED_MESSAGE, "WRITES_LOCKED");
}

export function setWrites(connectionId: string, allowed: boolean): void {
  if (allowed) writesOn.add(connectionId);
  else writesOn.delete(connectionId);
}

/** Call after a database was closed. */
export function lockWhenClosed(connectionId: string): void {
  if (!hasOpenTab(connectionId)) writesOn.delete(connectionId);
}
