import { buildIdentifierMap, type IdentifierMap } from "../../core/sql-normalize";
import type { SqlDriverContext } from "./context";

const IDENTIFIER_CACHE_MS = 30_000;

export type IdentifierLookup = ReturnType<typeof createIdentifierMap>;

export function createIdentifierMap(ctx: SqlDriverContext) {
  const { exec, dialect } = ctx;

  let identifierCache: { map: IdentifierMap; at: number } | null = null;

  // ── identifier map for SQL-console normalization ──────────────────────────

  async function identifierMap(): Promise<IdentifierMap> {
    if (identifierCache && Date.now() - identifierCache.at < IDENTIFIER_CACHE_MS) return identifierCache.map;
    const names: string[] = [];
    if (dialect.listIdentifiers) {
      names.push(...(await dialect.listIdentifiers(exec)));
    }
    const map = buildIdentifierMap(names);
    identifierCache = { map, at: Date.now() };
    return map;
  }

  function clearIdentifierCache(): void {
    identifierCache = null;
  }

  return { identifierMap, clearIdentifierCache };
}
