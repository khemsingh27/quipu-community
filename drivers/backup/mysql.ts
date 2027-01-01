import { StudioError } from "../../core/errors";
import { runToolBuffered, runToolStreamed, timestamp, withCaFile } from "./util";
import type { BackupTarget, DumpResult } from "./types";

// Same shelling-out approach as postgres.ts, via mysqldump/mysql. mysqldump
// already wraps its own output in SET FOREIGN_KEY_CHECKS=0/=1 (its default
// behavior), so no extra ordering work is needed on restore. Unlike
// Postgres, MySQL's non-interactive `mysql` client gives no clean
// per-statement echo to count — restore progress here is intentionally
// left indeterminate (no onProgress calls) rather than faked; the caller
// (connections/handler.ts) seeds the job with total: 0 to signal that.

function args(target: BackupTarget, caFile?: string): string[] {
  // Without --protocol the tools take "localhost" to mean the local socket and ignore the port.
  return ["--protocol=TCP", "--host", String(target.host), "--port", String(target.port), "--user", String(target.username), ...tlsArgs(target, caFile), String(target.database)];
}

function tlsArgs({ tls, host }: BackupTarget, caFile?: string): string[] {
  if (!tls) return [];
  if (!caFile) return ["--ssl-mode=REQUIRED"];
  // The tools compare the certificate with --host, which is 127.0.0.1 through an
  // SSH tunnel, and they can't be given another name. There only the CA is checked.
  return [`--ssl-mode=${host === tls.host ? "VERIFY_IDENTITY" : "VERIFY_CA"}`, `--ssl-ca=${caFile}`];
}

const NO_ROUTINES_NOTE =
  "-- Stored procedures, functions and events are NOT in this backup: the database user is not allowed to read them.\n";

export async function dump(target: BackupTarget): Promise<DumpResult> {
  const bytes = await withCaFile(target.tls, (caFile) => dumpBytes(target, caFile));
  return { fileName: `${target.database}-${timestamp()}.sql`, contentType: "application/sql", bytes: new Uint8Array(bytes) };
}

async function dumpBytes(target: BackupTarget, caFile?: string): Promise<Buffer> {
  const run = (extra: string[]) =>
    runToolBuffered("mysqldump", [...extra, ...args(target, caFile)], { ...process.env, MYSQL_PWD: target.password ?? "" }, "the MySQL client tools (they ship mysqldump)");
  try {
    return await run(["--routines", "--events"]);
  } catch (err) {
    // Reading these needs extra rights. A backup of the tables is still worth having.
    // ("insufficent" is how mysqldump spells it.)
    if (!(err instanceof StudioError) || !/insuffic\w* privileges|access denied/i.test(err.message)) throw err;
    return Buffer.concat([Buffer.from(NO_ROUTINES_NOTE), await run([])]);
  }
}

// The mysql client has commands of its own that run programs or write files on
// this computer (\!, system, tee). --binary-mode turns them all off for a file,
// except DELIMITER, which dumps need. --local-infile=0 keeps a file from
// reading this computer's files into a table.
const IMPORT_FLAGS = ["--binary-mode", "--local-infile=0"];

export async function restore(target: BackupTarget, sqlText: string): Promise<void> {
  await withCaFile(target.tls, (caFile) =>
    runToolStreamed("mysql", [...IMPORT_FLAGS, ...args(target, caFile)], { ...process.env, MYSQL_PWD: target.password ?? "" }, "the MySQL client tools (they ship mysql)", sqlText),
  );
}
