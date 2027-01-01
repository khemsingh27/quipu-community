import { spawn } from "node:child_process";
import { toolPath } from "../drivers/backup/tool-path";
import type { ConnectionEngine } from "./types";

// Best-effort discovery of Postgres/MySQL containers already running under
// Docker, so "New connection" can offer "we found a database running in
// Docker — add it?" instead of making the user type in host/port/creds it
// already knows. Shells out to the `docker` CLI (same spawn-and-classify
// shape as drivers/backup/util.ts) rather than adding a docker-engine-api
// client as a dependency — this app has no hard dependency on Docker being
// installed at all, so every failure mode here (binary missing, daemon not
// running, permission denied) is swallowed and just yields no suggestions.
//
// SQLite is never a candidate — it's a file, not a server a container can
// expose a port for.

export interface DockerDbCandidate {
  containerId: string;
  containerName: string;
  image: string;
  engine: ConnectionEngine;
  host: string;
  port: number;
  database: string;
  username: string;
  hasPassword: boolean;
}

// Docker Desktop installs its CLI as /usr/local/bin/docker (a symlink into
// /Applications/Docker.app), which is not on a Dock-launched app's PATH, so
// every call goes through toolPath().
function run(cmd: string, args: string[], timeoutMs = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { env: { ...process.env, PATH: toolPath() } });
    } catch (err) {
      reject(err);
      return;
    }
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`"${cmd}" timed out`));
    }, timeoutMs);
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(err.trim() || `"${cmd}" exited with code ${code}`));
    });
  });
}

type DbEngine = "postgres" | "mysql";

const DEFAULT_CONTAINER_PORT: Record<DbEngine, number> = { postgres: 5432, mysql: 3306 };

function detectEngine(image: string): DbEngine | null {
  const lower = image.toLowerCase();
  if (lower.includes("postgres") || lower.includes("postgis") || lower.includes("timescaledb")) return "postgres";
  if (lower.includes("mysql") || lower.includes("mariadb") || lower.includes("percona")) return "mysql";
  return null;
}

interface DockerPsEntry {
  ID?: string;
  Image?: string;
  Names?: string;
}

interface BasicContainer {
  id: string;
  name: string;
  image: string;
  engine: DbEngine;
}

/** Running containers whose image looks like a Postgres/MySQL server — cheap, no `inspect` yet. */
async function psRelevantContainers(): Promise<BasicContainer[]> {
  let out: string;
  try {
    out = await run("docker", ["ps", "--format", "{{json .}}"]);
  } catch {
    return [];
  }
  const containers: BasicContainer[] = [];
  for (const line of out.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let entry: DockerPsEntry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!entry.ID || !entry.Image) continue;
    const engine = detectEngine(entry.Image);
    if (!engine) continue;
    containers.push({ id: entry.ID, name: (entry.Names ?? entry.ID).split(",")[0], image: entry.Image, engine });
  }
  return containers;
}

interface DockerInspectEntry {
  Id?: string;
  Config?: { Env?: string[] };
  NetworkSettings?: { Ports?: Record<string, Array<{ HostIp?: string; HostPort?: string }> | null> };
}

async function inspectContainers(ids: string[]): Promise<DockerInspectEntry[]> {
  if (ids.length === 0) return [];
  try {
    return JSON.parse(await run("docker", ["inspect", ...ids]));
  } catch {
    return [];
  }
}

function envMap(env: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of env) {
    const i = line.indexOf("=");
    if (i > 0) map[line.slice(0, i)] = line.slice(i + 1);
  }
  return map;
}

/** Mirrors each image's documented default env vars (postgres / mysql / mariadb official images). */
function credsFor(engine: DbEngine, env: Record<string, string>): { database: string; username: string; password?: string } {
  if (engine === "postgres") {
    const username = env.POSTGRES_USER || "postgres";
    return { database: env.POSTGRES_DB || username, username, password: env.POSTGRES_PASSWORD || undefined };
  }
  // The mariadb image reads MARIADB_* first and still accepts MYSQL_*.
  const value = (name: string) => env[`MARIADB_${name}`] || env[`MYSQL_${name}`];
  const database = value("DATABASE") || "";
  const username = value("USER");
  if (username) return { database, username, password: value("PASSWORD") || undefined };
  return { database, username: "root", password: value("ROOT_PASSWORD") || undefined };
}

function toCandidate(basic: BasicContainer, detail: DockerInspectEntry | undefined): (DockerDbCandidate & { password?: string }) | null {
  if (!detail) return null;
  const containerPort = DEFAULT_CONTAINER_PORT[basic.engine];
  const bindings = detail.NetworkSettings?.Ports?.[`${containerPort}/tcp`];
  // Only a container that actually publishes its db port to the host is
  // reachable at all from this app — an internal-network-only container
  // (common in a multi-service compose stack reached via another service,
  // not this machine) can't be suggested as a direct connection.
  const published = bindings?.find((b) => b?.HostPort);
  if (!published?.HostPort) return null;
  const creds = credsFor(basic.engine, envMap(detail.Config?.Env ?? []));
  return {
    containerId: basic.id,
    containerName: basic.name,
    image: basic.image,
    engine: basic.engine,
    host: "127.0.0.1",
    port: Number(published.HostPort),
    database: creds.database,
    username: creds.username,
    hasPassword: !!creds.password,
    password: creds.password,
  };
}

/** Suggestions for the UI — never includes the container's real password, only whether it has one. */
export async function listDockerSuggestions(): Promise<DockerDbCandidate[]> {
  const basics = await psRelevantContainers();
  if (basics.length === 0) return [];
  const details = await inspectContainers(basics.map((b) => b.id));
  const out: DockerDbCandidate[] = [];
  for (const basic of basics) {
    const detail = details.find((d) => d.Id?.startsWith(basic.id));
    const candidate = toCandidate(basic, detail);
    if (!candidate) continue;
    const { password: _password, ...suggestion } = candidate;
    out.push(suggestion);
  }
  return out;
}

/**
 * Re-inspects ONE container and returns it WITH its real password —
 * server-internal only, mirrors connections/store.ts's
 * getConnectionWithSecrets(): never wire this into a route that returns its
 * result to the browser. Used solely to build the ConnectionProfileInput
 * for createConnection() when the user accepts a suggestion.
 */
export async function getDockerCandidateWithSecret(containerId: string): Promise<(DockerDbCandidate & { password?: string }) | null> {
  const basics = await psRelevantContainers();
  const basic = basics.find((b) => b.id === containerId || b.id.startsWith(containerId));
  if (!basic) return null;
  const [detail] = await inspectContainers([basic.id]);
  return toCandidate(basic, detail);
}
