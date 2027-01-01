import fs from "node:fs";
import path from "node:path";
import { generateStringId } from "../core/id";
import { StudioError } from "../core/errors";
import { studioHomeDir, encryptSecret, decryptSecret } from "./crypto";
import type { ConnectionEnvironment, ConnectionProfile, ConnectionProfileInput, ConnectionProfileWithSecrets, ConnectionTls } from "./types";

// Persistence for saved connection profiles: ~/.quipu-community/connections.json
// (overridable via QUIPU_COMMUNITY_HOME). Non-secret fields are plaintext; the
// three secret fields (db password, ssh private key, ssh passphrase) are
// AES-256-GCM blobs from connections/crypto.ts. getConnectionWithSecrets()
// is the only function that ever decrypts them — it must stay
// server-internal (imported only by connections/live.ts and connections/probe.ts), never wired
// into an HTTP-facing route.

interface StoredDirect {
  host: string;
  port: number;
  database: string;
  username: string;
  password?: string; // encrypted blob
  /** Absent on records saved before this existed, which means "off". */
  tls?: ConnectionTls;
  tlsCa?: string;
}

interface StoredSsh {
  host: string;
  port: number;
  username: string;
  privateKey?: string; // encrypted blob
  passphrase?: string; // encrypted blob
  localPort?: number;
  remoteHost: string;
  remotePort: number;
}

interface StoredConnectionRecord {
  id: string;
  name: string;
  engine: ConnectionProfile["engine"];
  mode: ConnectionProfile["mode"];
  createdAt: string;
  updatedAt: string;
  /** Optional on disk — absent on every record saved before this field existed. resolveEnvironment() defaults it on read. */
  environment?: ConnectionEnvironment;
  direct?: StoredDirect;
  filePath?: string;
  /** sqlite only. Set once a file has been seen at filePath. */
  fileKnown?: boolean;
  ssh?: StoredSsh;
}

interface StoredFile {
  version: 1;
  connections: StoredConnectionRecord[];
}

// Explicit allow-list rather than `value ?? "local"` — a corrupt or
// hand-edited value must not fall through as something truthy, and
// defaulting an unrecognized value to "production" would silently make
// every legacy connection (saved before this field existed) open
// read-only on upgrade. Used both when reading a persisted record and when
// writing one, so the two can never disagree about what a missing/invalid
// value means.
function resolveEnvironment(value: unknown): ConnectionEnvironment {
  return value === "production" || value === "staging" ? value : "local";
}

function connectionsFilePath(): string {
  return path.join(studioHomeDir(), "connections.json");
}

function readFile(): StoredFile {
  const file = connectionsFilePath();
  if (!fs.existsSync(file)) return { version: 1, connections: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || !Array.isArray(parsed.connections)) return { version: 1, connections: [] };
    return parsed as StoredFile;
  } catch {
    throw new StudioError(500, "The saved connections file is corrupted and could not be read", "CONNECTIONS_FILE_CORRUPTED");
  }
}

function writeFile(data: StoredFile): void {
  fs.writeFileSync(connectionsFilePath(), JSON.stringify(data, null, 2), { mode: 0o600 });
}

// Single-process write queue — this is a local JSON file, not a database;
// serializing read-modify-write cycles is enough to avoid corrupting it
// under concurrent requests.
let writeQueue: Promise<unknown> = Promise.resolve();
function enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
  const result = writeQueue.then(fn);
  writeQueue = result.catch(() => {});
  return result;
}

function toProfile(record: StoredConnectionRecord): ConnectionProfile {
  const profile: ConnectionProfile = {
    id: record.id,
    name: record.name,
    engine: record.engine,
    mode: record.mode,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    environment: resolveEnvironment(record.environment),
  };
  if (record.direct) {
    profile.direct = {
      host: record.direct.host,
      port: record.direct.port,
      database: record.direct.database,
      username: record.direct.username,
      hasPassword: !!record.direct.password,
      tls: record.direct.tls ?? "off",
      tlsCa: record.direct.tlsCa,
    };
  }
  if (record.filePath !== undefined) profile.filePath = record.filePath;
  if (record.ssh) {
    profile.ssh = {
      host: record.ssh.host,
      port: record.ssh.port,
      username: record.ssh.username,
      hasPrivateKey: !!record.ssh.privateKey,
      hasPassphrase: !!record.ssh.passphrase,
      localPort: record.ssh.localPort,
      remoteHost: record.ssh.remoteHost,
      remotePort: record.ssh.remotePort,
    };
  }
  return profile;
}

function requireRecord(data: StoredFile, id: string): StoredConnectionRecord {
  const record = data.connections.find((c) => c.id === id);
  if (!record) throw new StudioError(404, "Connection not found", "CONNECTION_NOT_FOUND");
  return record;
}

function validateInput(input: ConnectionProfileInput): void {
  if (!input.name?.trim()) throw new StudioError(422, "Connection name is required", "VALIDATION_ERROR");
  if (input.engine === "sqlite") {
    if (!input.filePath?.trim()) throw new StudioError(422, "A SQLite file path is required", "VALIDATION_ERROR");
  } else if (!input.direct) {
    throw new StudioError(422, "Database host/port/database/username are required", "VALIDATION_ERROR");
  }
  const tls = input.direct?.tls;
  if (tls !== undefined && tls !== "off" && tls !== "on" && tls !== "verify") {
    throw new StudioError(422, 'TLS must be "off", "on" or "verify"', "VALIDATION_ERROR");
  }
  if (input.mode === "ssh" && !input.ssh) {
    throw new StudioError(422, "SSH host/port/username/remote database host/port are required", "VALIDATION_ERROR");
  }
}

function buildDirect(input: ConnectionProfileInput, existing?: StoredDirect): StoredDirect | undefined {
  if (input.engine === "sqlite") return undefined;
  if (!input.direct) return existing;
  const password =
    input.direct.password === undefined ? existing?.password : input.direct.password === "" ? undefined : encryptSecret(input.direct.password);
  return {
    host: input.direct.host,
    port: input.direct.port,
    database: input.direct.database,
    username: input.direct.username,
    password,
    ...(input.direct.tls === undefined
      ? { tls: existing?.tls, tlsCa: existing?.tlsCa }
      : { tls: input.direct.tls, tlsCa: input.direct.tlsCa?.trim() || undefined }),
  };
}

function buildSsh(input: ConnectionProfileInput, existing?: StoredSsh): StoredSsh | undefined {
  if (input.mode !== "ssh") return undefined;
  if (!input.ssh) return existing;
  const privateKey =
    input.ssh.privateKey === undefined ? existing?.privateKey : input.ssh.privateKey === "" ? undefined : encryptSecret(input.ssh.privateKey);
  const passphrase =
    input.ssh.passphrase === undefined ? existing?.passphrase : input.ssh.passphrase === "" ? undefined : encryptSecret(input.ssh.passphrase);
  return {
    host: input.ssh.host,
    port: input.ssh.port,
    username: input.ssh.username,
    privateKey,
    passphrase,
    localPort: input.ssh.localPort,
    remoteHost: input.ssh.remoteHost,
    remotePort: input.ssh.remotePort,
  };
}

function sqliteFileExists(input: ConnectionProfileInput): boolean | undefined {
  return input.engine === "sqlite" ? fs.existsSync(input.filePath!.trim()) : undefined;
}

export async function listConnections(): Promise<ConnectionProfile[]> {
  return readFile().connections.map(toProfile);
}

export async function getConnection(id: string): Promise<ConnectionProfile | null> {
  const record = readFile().connections.find((c) => c.id === id);
  return record ? toProfile(record) : null;
}

/**
 * Decrypts and returns every secret for a profile. Server-internal only —
 * never call this from an HTTP-facing route; only connections/live.ts and connections/probe.ts
 * (and the test-draft path, which never touches disk) should import it.
 */
export async function getConnectionWithSecrets(id: string): Promise<ConnectionProfileWithSecrets | null> {
  const record = readFile().connections.find((c) => c.id === id);
  if (!record) return null;
  const profile = toProfile(record);
  return {
    ...profile,
    fileKnown: record.fileKnown,
    password: record.direct?.password ? decryptSecret(record.direct.password) : undefined,
    sshPrivateKey: record.ssh?.privateKey ? decryptSecret(record.ssh.privateKey) : undefined,
    sshPassphrase: record.ssh?.passphrase ? decryptSecret(record.ssh.passphrase) : undefined,
  };
}

export async function createConnection(input: ConnectionProfileInput): Promise<ConnectionProfile> {
  validateInput(input);
  return enqueue(() => {
    const data = readFile();
    const now = new Date().toISOString();
    const record: StoredConnectionRecord = {
      id: generateStringId(),
      name: input.name.trim(),
      engine: input.engine,
      mode: input.mode,
      createdAt: now,
      updatedAt: now,
      environment: resolveEnvironment(input.environment),
      direct: buildDirect(input),
      filePath: input.engine === "sqlite" ? input.filePath : undefined,
      fileKnown: sqliteFileExists(input),
      ssh: buildSsh(input),
    };
    data.connections.push(record);
    writeFile(data);
    return toProfile(record);
  });
}

export async function updateConnection(id: string, input: Partial<ConnectionProfileInput>): Promise<ConnectionProfile> {
  return enqueue(() => {
    const data = readFile();
    const record = requireRecord(data, id);
    // Reconstruct whichever sub-objects the caller didn't resend from the
    // existing record (secret fields left `undefined` = "unchanged", which
    // buildDirect/buildSsh below already interpret that way) so a partial
    // update (e.g. rename only) doesn't fail validation for fields it never
    // touched.
    const merged: ConnectionProfileInput = {
      name: input.name ?? record.name,
      engine: input.engine ?? record.engine,
      mode: input.mode ?? record.mode,
      // Same "unresolved input, fall back to what's on disk" merge as every
      // other field here — an update that doesn't mention environment (e.g.
      // a rename) must not silently reset it to "local". resolveEnvironment()
      // below is what actually normalizes whatever this ends up being.
      environment: input.environment ?? record.environment,
      direct:
        input.direct ??
        (record.direct
          ? { host: record.direct.host, port: record.direct.port, database: record.direct.database, username: record.direct.username }
          : undefined),
      filePath: input.filePath ?? record.filePath,
      ssh:
        input.ssh ??
        (record.ssh
          ? {
              host: record.ssh.host,
              port: record.ssh.port,
              username: record.ssh.username,
              localPort: record.ssh.localPort,
              remoteHost: record.ssh.remoteHost,
              remotePort: record.ssh.remotePort,
            }
          : undefined),
    };
    validateInput(merged);
    record.name = merged.name.trim();
    record.engine = merged.engine;
    record.mode = merged.mode;
    record.environment = resolveEnvironment(merged.environment);
    record.direct = buildDirect(merged, record.direct);
    const filePath = merged.engine === "sqlite" ? merged.filePath : undefined;
    if (filePath !== record.filePath) record.fileKnown = sqliteFileExists(merged);
    record.filePath = filePath;
    record.ssh = buildSsh(merged, record.ssh);
    record.updatedAt = new Date().toISOString();
    writeFile(data);
    return toProfile(record);
  });
}

/** Remembers that a sqlite connection's file exists (see fileKnown). Skipped if the path was edited meanwhile. */
export async function markFileKnown(id: string, filePath: string): Promise<void> {
  return enqueue(() => {
    const data = readFile();
    const record = data.connections.find((c) => c.id === id);
    if (!record || record.filePath !== filePath) return;
    record.fileKnown = true;
    writeFile(data);
  });
}

export async function deleteConnection(id: string): Promise<void> {
  return enqueue(() => {
    const data = readFile();
    const next = data.connections.filter((c) => c.id !== id);
    if (next.length === data.connections.length) throw new StudioError(404, "Connection not found", "CONNECTION_NOT_FOUND");
    writeFile({ ...data, connections: next });
  });
}
