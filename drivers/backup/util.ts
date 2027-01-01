import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { rootCertificates } from "node:tls";
import { StudioError } from "../../core/errors";
import { toolPath } from "./tool-path";
import type { BackupTarget } from "./types";

// Shared spawn/error-handling plumbing for the pg_dump/psql/mysqldump/mysql
// wrappers in this folder. Never echoes a tool's raw stderr verbatim — same
// stance as drivers/executors/errors.ts (a driver/tool's own error text can
// leak hostnames or credentials); at most the last line is surfaced, and
// only as a short hint.

export function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
}

/** Quote-aware `;`-statement counter — good enough for a progress-bar total, not a real SQL parser. */
export function estimateStatementCount(sqlText: string): number {
  let count = 0;
  let inSingle = false;
  for (let i = 0; i < sqlText.length; i++) {
    const c = sqlText[i];
    if (c === "'" && sqlText[i - 1] !== "\\") inSingle = !inSingle;
    else if (c === ";" && !inSingle) count++;
  }
  return Math.max(count, 1);
}

function missingBinaryError(cmd: string, hint: string): StudioError {
  return new StudioError(500, `"${cmd}" was not found on PATH — install ${hint} and try again.`, "TOOL_NOT_FOUND");
}

function toolFailedError(cmd: string, code: number | null, stderr: string): StudioError {
  const lastLine = stderr.trim().split("\n").filter(Boolean).pop();
  const hint = lastLine ? ` (${lastLine.slice(0, 200)})` : "";
  return new StudioError(500, `"${path.basename(cmd)}" exited with code ${code ?? "unknown"}${hint}`, "TOOL_FAILED");
}

/**
 * The tools take a CA certificate only as a file, so it is written to one while
 * they run. Without a CA of its own, the connection trusts Node's list, and so
 * do they. `caFile` is undefined when the certificate isn't checked.
 */
export async function withCaFile<T>(tls: BackupTarget["tls"], run: (caFile?: string) => Promise<T>): Promise<T> {
  if (!tls?.verify) return run();
  const dir = await mkdtemp(path.join(tmpdir(), "quipu-ca-"));
  try {
    const file = path.join(dir, "ca.pem");
    await writeFile(file, tls.ca ?? rootCertificates.join("\n"));
    return await run(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Spawns cmd, feeds it no stdin, and buffers its whole stdout — for dump (pg_dump/mysqldump). */
export function runToolBuffered(cmd: string, args: string[], env: NodeJS.ProcessEnv, installHint: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: { ...env, PATH: toolPath() } });
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      reject(err.code === "ENOENT" ? missingBinaryError(cmd, installHint) : new StudioError(500, `Could not start "${cmd}"`, "TOOL_SPAWN_FAILED"));
    });
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(toolFailedError(cmd, code, stderr));
    });
  });
}

/** Spawns cmd, pipes `input` to its stdin, and reports each stdout chunk to onData — for restore (psql/mysql). */
export function runToolStreamed(
  cmd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  installHint: string,
  input: string,
  onStdout?: (chunk: string) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: { ...env, PATH: toolPath() } });
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => onStdout?.(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      reject(err.code === "ENOENT" ? missingBinaryError(cmd, installHint) : new StudioError(500, `Could not start "${cmd}"`, "TOOL_SPAWN_FAILED"));
    });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(toolFailedError(cmd, code, stderr));
    });
    // A tool that stops early closes its stdin while we still write (EPIPE).
    // Its exit code and stderr, handled above, say why.
    child.stdin.on("error", () => {});
    child.stdin.write(input);
    child.stdin.end();
  });
}
