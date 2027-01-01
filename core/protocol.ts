import { StudioError } from "./errors";
import type { StudioRow } from "./types";

// The wire protocol every HTTP handler speaks. A host turns its framework's
// request into a StudioRequest and a StudioResponse back into its own
// response. json(), parseJsonBody() and requireObjectBody() build and read
// those shapes, so the studio and connection handlers share one copy.

export interface StudioRequest {
  method: string;
  /** Path relative to the mount point, e.g. "/Bill/rows". */
  path: string;
  /** The path already split and decoded. Set it when a value (a key with "/" in it) must stay in one piece. */
  segments?: string[];
  query: URLSearchParams;
  /** Raw request body text (JSON or CSV), if any. */
  bodyText?: string;
}

export type StudioResponse =
  | { kind: "json"; status: number; body: unknown; headers?: Record<string, string> }
  | { kind: "file"; status: number; body: string | Uint8Array; headers: Record<string, string> }
  | { kind: "empty"; status: number };

/** Audit metadata surfaced to the host for every handled request. */
export interface StudioAudit {
  action: string;
  targetModel?: string;
  targetId?: string;
  sqlText?: string;
  statementKind?: string;
  rowsAffected?: number;
  requestPayload?: unknown;
  confirmed?: boolean;
}

/** Content-Disposition for a download. Headers are Latin-1 only, so any other name goes in filename* too. */
export function attachment(fileName: string): string {
  const plain = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${plain}"${plain === fileName ? "" : `; filename*=UTF-8''${encodeURIComponent(fileName)}`}`;
}

export function pathSegments(req: StudioRequest): string[] {
  return req.segments ?? req.path.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
}

export function json(body: unknown, status = 200): StudioResponse {
  return { kind: "json", status, body };
}

export function parseJsonBody(req: StudioRequest): unknown {
  if (!req.bodyText) return null;
  try {
    return JSON.parse(req.bodyText);
  } catch {
    return null;
  }
}

export function requireObjectBody(req: StudioRequest): StudioRow {
  const body = parseJsonBody(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new StudioError(422, "Request body must be a JSON object", "VALIDATION_ERROR");
  }
  return body as StudioRow;
}
