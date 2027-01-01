import { accessSync, constants, readdirSync, realpathSync } from "node:fs";
import path from "node:path";

// A macOS app opened from the Dock gets the system's bare PATH, because it
// never reads the user's shell profile. Tools installed with Homebrew,
// Postgres.app or an installer are then "not found" in the packaged app even
// though they work from a terminal. These are the usual places, searched after
// whatever PATH already has.
const HOMEBREW_OPT = ["/opt/homebrew/opt", "/usr/local/opt"];
const TOOL_DIRS = [
  "/usr/local/bin",
  "/opt/homebrew/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
  "/Applications/Postgres.app/Contents/Versions/latest/bin",
  "/usr/local/mysql/bin",
];

/** The folders in `dir` whose name matches, newest version first. */
function versionsIn(dir: string, name: RegExp): string[] {
  try {
    return readdirSync(dir)
      .filter((entry) => name.test(entry))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  } catch {
    return []; // not installed there
  }
}

/** Homebrew does not link these packages into its bin folder. */
function kegDirs(opt: string): string[] {
  return ["libpq", "mysql-client", ...versionsIn(opt, /^(postgresql|mysql|mariadb)@[\d.]+$/)].map((name) => `${opt}/${name}/bin`);
}

/** Where the EnterpriseDB installer for PostgreSQL puts each version. */
const EDB_DIR = "/Library/PostgreSQL";

/** PATH plus the usual install folders for database client tools and docker. */
export function toolPath(): string {
  const dirs = (process.env.PATH ?? "").split(":").filter(Boolean);
  const edbDirs = versionsIn(EDB_DIR, /^[\d.]+$/).map((version) => `${EDB_DIR}/${version}/bin`);
  for (const dir of [...TOOL_DIRS, ...HOMEBREW_OPT.flatMap(kegDirs), ...edbDirs]) {
    if (!dirs.includes(dir)) dirs.push(dir);
  }
  return dirs.join(":");
}

/** Every installed copy of one tool, as full paths, in the order toolPath() finds them. */
export function toolCopies(tool: string): string[] {
  const copies = new Map<string, string>(); // real file -> first path that leads to it
  for (const dir of toolPath().split(":")) {
    const file = path.join(dir, tool);
    try {
      accessSync(file, constants.X_OK);
      const real = realpathSync(file);
      if (!copies.has(real)) copies.set(real, file);
    } catch {
      // Not in this folder.
    }
  }
  return [...copies.values()];
}
