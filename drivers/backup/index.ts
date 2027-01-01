import { StudioError } from "../../core/errors";
import * as postgres from "./postgres";
import * as mysql from "./mysql";
import * as sqlite from "./sqlite";
import { estimateStatementCount } from "./util";
import type { BackupTarget, DumpResult, RestoreProgress } from "./types";

export type { BackupTarget, DumpResult, RestoreProgress } from "./types";
export { estimateStatementCount } from "./util";

export async function dumpDatabase(target: BackupTarget): Promise<DumpResult> {
  if (target.engine === "postgres") return postgres.dump(target);
  if (target.engine === "mysql") return mysql.dump(target);
  return sqlite.dump(target);
}

/**
 * `payload` is the uploaded dump text for postgres/mysql, or the raw
 * uploaded database bytes for sqlite. `onProgress` fires with real
 * statement-count progress for postgres; is never called for mysql
 * (indeterminate, see drivers/backup/mysql.ts) or sqlite (synchronous, no
 * job needed).
 */
export async function restoreDatabase(target: BackupTarget, payload: string | Uint8Array, onProgress?: RestoreProgress): Promise<void> {
  if (target.engine === "sqlite") {
    if (!(payload instanceof Uint8Array)) throw new StudioError(422, "SQLite restore expects the raw database file bytes", "VALIDATION_ERROR");
    return sqlite.restore(target, payload);
  }
  if (typeof payload !== "string") throw new StudioError(422, "SQL restore expects text", "VALIDATION_ERROR");
  if (target.engine === "postgres") return postgres.restore(target, payload, onProgress);
  return mysql.restore(target, payload);
}
