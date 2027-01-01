import { dialectFor } from "../drivers/dialects/by-engine";
import { getConnectionWithSecrets } from "./store";
import { StudioError } from "../core/errors";
import type { ConnectionEngine, ConnectionProfileInput } from "./types";
import { buildExecutor, inputToResolved, type BuiltExecutor, type ResolvedConnectionSource } from "./executors";

// Connection tests: open, check, and always tear down. Nothing is cached.

async function probe(source: ResolvedConnectionSource): Promise<{ ok: true; engine: ConnectionEngine; version: string | null } | { ok: false; message: string; code: string }> {
  let built: BuiltExecutor | undefined;
  try {
    built = await buildExecutor(source);
    const dialect = dialectFor(source.engine);
    // Same reasoning as activateConnection: listTables() is the real
    // connectivity/auth check; serverVersion() swallows its own errors and
    // can't be trusted to fail, so it's only used below for its display value.
    await dialect.listTables(built.executor);
    const version = await dialect.serverVersion(built.executor);
    return { ok: true, engine: source.engine, version };
  } catch (err) {
    const e = err instanceof StudioError ? err : new StudioError(500, "Could not connect", "CONNECTION_ERROR");
    return { ok: false, message: e.message, code: e.code };
  } finally {
    await built?.close().catch(() => {});
    await built?.closeTunnel?.().catch(() => {});
  }
}

/**
 * Tests a not-yet-saved draft — nothing persisted, nothing cached, always torn
 * down. When the draft edits a saved connection, pass its id: a secret left out
 * of the draft means "unchanged" (same as on save), so the stored one is used.
 */
export async function testDraftConnection(input: ConnectionProfileInput, savedId?: string) {
  const draft = inputToResolved(input);
  const saved = savedId ? await getConnectionWithSecrets(savedId) : null;
  return probe({
    ...draft,
    password: draft.password ?? saved?.password,
    sshPrivateKey: draft.sshPrivateKey ?? saved?.sshPrivateKey,
    sshPassphrase: draft.sshPassphrase ?? saved?.sshPassphrase,
  });
}

/** Tests an already-saved connection by id, using its stored (decrypted) secrets. Never caches. */
export async function testSavedConnection(id: string) {
  const profile = await getConnectionWithSecrets(id);
  if (!profile) throw new StudioError(404, "Connection not found", "CONNECTION_NOT_FOUND");
  return probe(profile);
}
