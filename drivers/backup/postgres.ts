import { randomBytes } from "node:crypto";
import { StudioError } from "../../core/errors";
import { toolCopies } from "./tool-path";
import { runToolBuffered, runToolStreamed, timestamp, estimateStatementCount, withCaFile } from "./util";
import type { BackupTarget, DumpResult, RestoreProgress } from "./types";

// Shells out to the real pg_dump/psql client tools rather than reinventing
// dump/restore in JS — see the plan doc's rationale (full fidelity,
// compatible with dumps from any other tool). Both are pointed at
// target.host/port, which connections/live.ts's getResolvedTarget() has ALREADY
// resolved through any SSH tunnel — these commands have zero SSH-specific
// code of their own, exactly like an ordinary desktop DB client using the
// tunnel.

function args(target: BackupTarget): string[] {
  return ["--host", String(target.tls?.host ?? target.host), "--port", String(target.port), "--username", String(target.username), "--dbname", String(target.database)];
}

function env(target: BackupTarget, caFile?: string): NodeJS.ProcessEnv {
  const base = { ...process.env, PGPASSWORD: target.password ?? "" };
  if (!target.tls) return base;
  return {
    ...base,
    PGSSLMODE: target.tls.verify ? "verify-full" : "require",
    // With "require", a leftover ~/.postgresql/root.crt would turn the check on. A path with no file keeps it off.
    PGSSLROOTCERT: caFile ?? "/nonexistent/root.crt",
    // Through an SSH tunnel: connect here, but check the certificate against --host.
    ...(target.host !== target.tls.host && { PGHOSTADDR: target.host }),
  };
}

// A computer often has several versions of these tools, and PATH may list an
// old one first. pg_dump refuses a server newer than itself, and an old psql
// doesn't know \restrict, which every import starts with. Both stop before
// they read or change any data, so the next copy can be tried.
const TOO_OLD = /server version mismatch|invalid command \\restrict/;

async function withNewEnoughCopy<T>(tool: string, run: (cmd: string) => Promise<T>): Promise<T> {
  const copies = toolCopies(tool);
  // With no copy at all, running the bare name gives the "not found" message.
  for (const cmd of copies.length > 0 ? copies : [tool]) {
    try {
      return await run(cmd);
    } catch (err) {
      if (!(err instanceof StudioError) || !TOO_OLD.test(err.message)) throw err;
    }
  }
  throw new StudioError(500, `The ${tool} on this computer is too old. Install newer PostgreSQL client tools and try again.`, "TOOL_TOO_OLD");
}

export async function dump(target: BackupTarget): Promise<DumpResult> {
  const bytes = await withCaFile(target.tls, (caFile) =>
    withNewEnoughCopy("pg_dump", (cmd) =>
      runToolBuffered(
        cmd,
        [...args(target), "--no-owner", "--no-privileges", "--format=plain"],
        env(target, caFile),
        "the PostgreSQL client tools (they ship pg_dump)",
      ),
    ),
  );
  return { fileName: `${target.database}-${timestamp()}.sql`, contentType: "application/sql", bytes: new Uint8Array(bytes) };
}

/**
 * Newer pg_dump versions put their own \restrict and \unrestrict around the
 * dump. Inside ours they are not allowed, so those two lines are emptied. The
 * rest of the file keeps its line numbers.
 */
function withoutOwnRestrict(sqlText: string): string {
  const key = /^(?:[ \t\r]*(?:--[^\n]*)?\n)*\\restrict (\w+)[ \t\r]*\n/.exec(sqlText)?.[1];
  if (!key) return sqlText;
  const last = `\\unrestrict ${key}`;
  const end = sqlText.lastIndexOf(last);
  const body = end === -1 ? sqlText : sqlText.slice(0, end) + sqlText.slice(end + last.length);
  return body.replace(`\\restrict ${key}`, "");
}

export async function restore(target: BackupTarget, sqlText: string, onProgress?: RestoreProgress): Promise<void> {
  const total = estimateStatementCount(sqlText);
  let done = 0;
  // psql has commands of its own, and some of them (\!, \copy, \o) run programs
  // or write files on this computer. After \restrict it refuses them all, until
  // \unrestrict with the same key, which the file can't know.
  const key = randomBytes(24).toString("hex");
  await withCaFile(target.tls, (caFile) =>
    withNewEnoughCopy("psql", (cmd) =>
      runToolStreamed(
        cmd,
        [...args(target), "--single-transaction", "--set", "ON_ERROR_STOP=1", "--echo-all", "--command", `\\restrict ${key}`, "--file", "-"],
        env(target, caFile),
        "the PostgreSQL client tools (they ship psql)",
        withoutOwnRestrict(sqlText),
        (chunk) => {
          // --echo-all prints each statement right before running it — counting
          // ';' occurrences in what's streamed back is an approximation (a
          // dump's own string literals can legitimately contain ';'), good
          // enough for a progress bar, not a claim of statement-exact accuracy.
          const semicolons = (chunk.match(/;/g) ?? []).length;
          if (semicolons > 0) {
            done = Math.min(done + semicolons, total);
            onProgress?.(done, total);
          }
        },
      ),
    ),
  );
  onProgress?.(total, total);
}
