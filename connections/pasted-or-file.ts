import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StudioError } from "../core/errors";

/**
 * Key and certificate fields take either the pasted PEM text or a path to the
 * file, such as ~/.ssh/id_ed25519. The file is read on every connect rather
 * than on save, so the connection keeps working when the file changes.
 */
export function pastedOrFile(value: string, unreadable: (file: string) => StudioError): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("-----BEGIN")) return trimmed;
  const expanded = trimmed.startsWith("~") ? path.join(os.homedir(), trimmed.slice(1)) : trimmed;
  try {
    return fs.readFileSync(expanded, "utf8");
  } catch {
    throw unreadable(trimmed);
  }
}
