import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StudioError } from "../core/errors";

// At-rest encryption for saved connection secrets (DB password, SSH private
// key, SSH passphrase) — a machine-local AES-256-GCM key, no OS keychain and
// no new dependency (Node's built-in `crypto`). Everything else in a saved
// connection profile stays plaintext for easy inspection/debugging; only
// these three fields ever pass through here.

const KEY_BYTES = 32;
const IV_BYTES = 12;
const ALGO = "aes-256-gcm";

/** ~/.quipu-community by default; override with QUIPU_COMMUNITY_HOME (e.g. for the dev harness or tests). */
export function studioHomeDir(): string {
  const override = process.env.QUIPU_COMMUNITY_HOME?.trim();
  const dir = override || path.join(os.homedir(), ".quipu-community");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

let cachedKey: Buffer | null = null;

/** Loads (or creates, on first run) the machine-local symmetric key. 0600 permissions. */
export function getOrCreateKey(): Buffer {
  if (cachedKey) return cachedKey;
  const keyPath = path.join(studioHomeDir(), "key");
  if (fs.existsSync(keyPath)) {
    fs.chmodSync(keyPath, 0o600); // defensive: reassert perms in case umask/copy changed them
    cachedKey = fs.readFileSync(keyPath);
    if (cachedKey.length !== KEY_BYTES) {
      throw new StudioError(500, "The quipu encryption key file is corrupted", "KEY_CORRUPTED");
    }
    return cachedKey;
  }
  const key = crypto.randomBytes(KEY_BYTES);
  fs.writeFileSync(keyPath, key, { mode: 0o600 });
  cachedKey = key;
  return key;
}

/** Encrypts one secret field into a self-contained, JSON-safe base64 string. */
export function encryptSecret(plaintext: string, key: Buffer = getOrCreateKey()): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv.toString("base64"), authTag.toString("base64"), ciphertext.toString("base64")].join(".");
}

/** Inverse of encryptSecret. Throws a clean StudioError (never a raw crypto exception) on failure. */
export function decryptSecret(blob: string, key: Buffer = getOrCreateKey()): string {
  const parts = blob.split(".");
  if (parts.length !== 3) {
    throw new StudioError(500, "Could not decrypt stored secret — the value is malformed", "SECRET_DECRYPT_FAILED");
  }
  const [ivB64, tagB64, dataB64] = parts;
  try {
    const iv = Buffer.from(ivB64, "base64");
    const authTag = Buffer.from(tagB64, "base64");
    const ciphertext = Buffer.from(dataB64, "base64");
    const decipher = crypto.createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new StudioError(
      500,
      "Could not decrypt stored secret — the encryption key file may have changed. Re-enter this connection's credentials.",
      "SECRET_DECRYPT_FAILED",
    );
  }
}
