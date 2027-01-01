import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { studioHomeDir } from "../../connections/crypto";

// The allow-list file, ~/.quipu-community/mcp.json (QUIPU_COMMUNITY_MCP_CONFIG overrides the
// path, QUIPU_COMMUNITY_HOME moves the folder). It is read on EVERY tool call so an
// edit takes effect without restarting Claude. Anything wrong with it fails
// CLOSED: nothing is exposed, and the reason is a fixed phrase (never a
// parser message, which can quote the file).

export const DEFAULT_MAX_ROWS = 200;
export const DEFAULT_TIMEOUT_MS = 15_000;
const HARD_MAX_ROWS = 1000;
const HARD_MAX_TIMEOUT_MS = 60_000;
const MAX_CONFIG_BYTES = 256 * 1024;

export interface McpConfig {
  /** Names or ids of saved connections Claude may use, as written (trimmed). */
  connections: string[];
  /** Optional per-connection list of database names that may be used. Key = a name or id, as written. */
  databases: Array<{ key: string; allowed: string[] }>;
  maxRows: number;
  timeoutMs: number;
}

export type ConfigLoad =
  | { ok: true; config: McpConfig; warnings: string[] }
  | { ok: false; reason: string };

export function configPath(): string {
  const override = process.env.QUIPU_COMMUNITY_MCP_CONFIG?.trim();
  return override ? path.resolve(override) : path.join(studioHomeDir(), "mcp.json");
}

/** The path as it is safe to show to Claude: the home folder collapsed to "~". */
export function displayConfigPath(): string {
  const p = configPath();
  const home = os.homedir();
  return p === home || p.startsWith(home + path.sep) ? "~" + p.slice(home.length) : p;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stringList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") return null;
    const t = item.trim();
    if (t) out.push(t);
  }
  return out;
}

function numberOption(raw: unknown, name: string, fallback: number, cap: number, warnings: string[]): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 1) {
    warnings.push(`"${name}" must be a positive number; using ${fallback}.`);
    return fallback;
  }
  return Math.min(Math.floor(raw), cap);
}

export function loadConfig(): ConfigLoad {
  const file = configPath();
  let text: string;
  try {
    const stat = fs.statSync(file);
    if (stat.size > MAX_CONFIG_BYTES) return { ok: false, reason: "the file is too large to be a valid mcp.json" };
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    return { ok: false, reason: code === "ENOENT" ? "the file does not exist" : "the file could not be read" };
  }
  if (!text.trim()) return { ok: false, reason: "the file is empty" };

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "the file is not valid JSON (check commas and quotes)" };
  }
  if (!isPlainObject(raw)) return { ok: false, reason: 'the top level must be a JSON object like {"connections": [...]}' };

  const connections = stringList(raw.connections);
  if (!connections) return { ok: false, reason: '"connections" must be a list of connection names or ids' };

  const databases: McpConfig["databases"] = [];
  if (raw.databases !== undefined) {
    if (!isPlainObject(raw.databases)) return { ok: false, reason: '"databases" must be an object mapping a connection to a list of database names' };
    for (const [key, value] of Object.entries(raw.databases)) {
      const allowed = stringList(value);
      if (!allowed) return { ok: false, reason: '"databases" must map each connection to a list of database names' };
      databases.push({ key: key.trim(), allowed });
    }
  }

  const warnings: string[] = [];
  const known = new Set(["connections", "databases", "maxRows", "timeoutMs"]);
  for (const key of Object.keys(raw)) if (!known.has(key)) warnings.push(`Unknown key "${key}" is ignored.`);
  return {
    ok: true,
    warnings,
    config: {
      connections,
      databases,
      maxRows: numberOption(raw.maxRows, "maxRows", DEFAULT_MAX_ROWS, HARD_MAX_ROWS, warnings),
      timeoutMs: numberOption(raw.timeoutMs, "timeoutMs", DEFAULT_TIMEOUT_MS, HARD_MAX_TIMEOUT_MS, warnings),
    },
  };
}
