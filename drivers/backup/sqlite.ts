import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { StudioError } from "../../core/errors";
import { optionalImport } from "../../core/optional-import";
import { mapDriverError } from "../executors/errors";
import type { BackupTarget, DumpResult } from "./types";

// SQLite has no server and no native dump/restore CLI worth depending on
// for this (that would mean bundling yet another binary, the separate
// `sqlite3` CLI, for no real benefit) — a database here already IS one
// file, so a backup is that file and restore replaces its contents. Both go
// through SQLite itself rather than plain file reads and writes: recent
// changes can still sit in the -wal file next to it, and another program may
// have it open. Deliberately a different file format than postgres/mysql's
// `.sql` text dumps (see the plan doc) — this is the one place that's
// intentional, not an oversight.

const FILE_HEADER = "SQLite format 3\0";
const LOCK_WAIT_MS = 10_000;

async function loadSqlite(): Promise<typeof Database> {
  return (await optionalImport<{ default: typeof Database }>("better-sqlite3")).default;
}

function requireFilePath(target: BackupTarget): string {
  if (!target.filePath) throw new StudioError(422, "This SQLite connection has no file path", "VALIDATION_ERROR");
  return target.filePath;
}

export async function dump(target: BackupTarget): Promise<DumpResult> {
  const filePath = requireFilePath(target);
  const DatabaseCtor = await loadSqlite();
  let bytes: Buffer;
  try {
    const db = new DatabaseCtor(filePath, { readonly: true, fileMustExist: true });
    try {
      bytes = db.serialize();
    } finally {
      db.close();
    }
  } catch (err) {
    throw mapDriverError("sqlite", err, filePath);
  }
  const base = path.basename(filePath);
  return {
    fileName: /\.(sqlite3?|db)$/i.test(base) ? base : `${base}.sqlite`,
    contentType: "application/vnd.sqlite3",
    bytes: new Uint8Array(bytes),
  };
}

export async function restore(target: BackupTarget, bytes: Uint8Array): Promise<void> {
  const filePath = requireFilePath(target);
  if (Buffer.from(bytes.subarray(0, FILE_HEADER.length)).toString("latin1") !== FILE_HEADER) {
    throw new StudioError(422, "That file is not a SQLite database, so nothing was imported", "VALIDATION_ERROR");
  }
  const DatabaseCtor = await loadSqlite();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "quipu-import-"));
  try {
    const uploaded = path.join(dir, "import.sqlite");
    await fs.writeFile(uploaded, bytes, { mode: 0o600 });
    const source = new DatabaseCtor(uploaded);
    try {
      let pageSize: unknown;
      try {
        // Reads the schema, so a damaged or cut-off file fails here, before the target is touched.
        source.prepare("SELECT count(*) FROM sqlite_master").get();
        pageSize = source.pragma("page_size", { simple: true });
      } catch {
        throw new StudioError(422, "That SQLite file is damaged, so nothing was imported", "VALIDATION_ERROR");
      }
      await copyInto(DatabaseCtor, source, pageSize, filePath);
    } finally {
      source.close();
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Replaces the target's contents through SQLite's own locking. It is one transaction, so a failure leaves the target as it was. */
async function copyInto(DatabaseCtor: typeof Database, source: Database.Database, pageSize: unknown, filePath: string): Promise<void> {
  const locked = () => new StudioError(503, `The SQLite file at ${filePath} is locked by another process`, "HOST_UNREACHABLE");
  try {
    const current = new DatabaseCtor(filePath);
    try {
      // SQLite cannot change the page size of a WAL database.
      if (current.pragma("page_size", { simple: true }) !== pageSize) current.pragma("journal_mode = DELETE");
    } finally {
      current.close();
    }
    let remaining = Infinity;
    let since = Date.now();
    const done = await source.backup(filePath, {
      progress: (p) => {
        // While someone else holds the file, better-sqlite3 retries the same step forever.
        if (p.remainingPages < remaining) {
          remaining = p.remainingPages;
          since = Date.now();
        } else if (Date.now() - since > LOCK_WAIT_MS) throw locked();
        return 100;
      },
    });
    // A lock on the very first step ends the copy "successfully" with no pages.
    if (done.totalPages === 0) throw locked();
  } catch (err) {
    throw mapDriverError("sqlite", err, filePath);
  }
}
