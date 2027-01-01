import { StudioError, WRITES_LOCKED_MESSAGE } from "../core/errors";
import { attachment, json, parseJsonBody, pathSegments, requireObjectBody, type StudioAudit, type StudioRequest, type StudioResponse } from "../core/protocol";
import { classifyStatement, hasMultipleStatements, isTransactionCommand, TRANSACTION_COMMAND_MESSAGE } from "../core/sql-classify";
import { csvToRows } from "../core/csv";
import { parseFiltersParam } from "../core/filters";
import type { StructureMutation, StudioRow } from "../core/types";
import type { StudioDriver } from "../drivers/types";
export type { StudioAudit, StudioRequest, StudioResponse } from "../core/protocol";

// Framework-agnostic HTTP surface for a StudioDriver. The host adapts its
// framework's request into a StudioRequest, mounts this at any base path
// (e.g. /api/internal/db), applies its own auth in front, and translates the
// StudioResponse back. Routes:
//
//   GET    /models                          — sidebar model list (+ engine info)
//   GET    /schema                          — every model, for the ER diagram
//   GET    /:model/schema                   — one model's merged schema
//   GET    /:model/rows                     — paginated/searched/sorted browse
//   POST   /:model/rows                     — create one row
//   DELETE /:model/rows                     — bulk delete { ids }
//   PATCH  /:model/rows/:id                 — update one row
//   DELETE /:model/rows/:id                 — delete one row
//   GET    /:model/rows/:id/blob/:field     — download a Bytes column
//   GET    /:model/export?format=csv|json   — filtered export
//   POST   /:model/import?format=csv|json   — bulk import
//   POST   /sql                             — SQL console { sql, confirmed }
//   POST   /structure                       — structured DDL mutations

const MAX_BULK_DELETE = 1000;
const IMPORT_ROW_CAP = 5_000;

export interface HandleContext {
  /** Called with audit details as the request is processed. */
  note?: (detail: Partial<StudioAudit>) => void;
  /**
   * For a connection with a write lock: "locked" refuses every change, and the
   * SQL console then runs on the read-only path. Leave it out when there is no
   * such lock (a host with one fixed connection).
   */
  writes?: "locked" | "allowed";
}

/** Resolve the audit action for a request — lets hosts label audit rows before handling. */
export function resolveStudioAction(method: string, path: string): string {
  const seg = path.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  const m = method.toUpperCase();
  if (m === "GET" && seg[0] === "models") return "MODEL_LIST";
  if (m === "GET" && seg[0] === "schema") return "SCHEMA_VIEW_ALL";
  if (m === "POST" && seg[0] === "sql") return "SQL_EXECUTE";
  if (m === "POST" && seg[0] === "structure") return "SCHEMA_MUTATE";
  if (seg.length >= 2) {
    if (m === "GET" && seg[1] === "schema") return "SCHEMA_VIEW";
    if (m === "GET" && seg[1] === "export") return "EXPORT";
    if (m === "POST" && seg[1] === "import") return "IMPORT";
    if (seg[1] === "rows") {
      if (m === "GET" && seg[4] === undefined && seg[2] === undefined) return "ROWS_BROWSE";
      if (m === "GET" && seg[3] === "blob") return "BLOB_DOWNLOAD";
      if (m === "POST") return "ROW_CREATE";
      if (m === "PATCH") return "ROW_UPDATE";
      if (m === "DELETE") return "ROW_DELETE";
    }
  }
  return "STUDIO_REQUEST";
}

export function createStudioHandler(driver: StudioDriver) {
  return async function handle(req: StudioRequest, ctx: HandleContext = {}): Promise<StudioResponse> {
    const note = ctx.note ?? (() => {});
    try {
      return await route(driver, req, note, ctx.writes);
    } catch (err) {
      if (err instanceof StudioError) {
        return json({ success: false, message: err.message, code: err.code }, err.status);
      }
      const message = err instanceof Error ? err.message : String(err);
      // Studio hosts are developer-gated by design, so real driver errors
      // (e.g. "relation does not exist") are surfaced, not masked.
      return json({ success: false, message, code: "INTERNAL_ERROR" }, 500);
    }
  };
}

async function route(driver: StudioDriver, req: StudioRequest, note: (d: Partial<StudioAudit>) => void, writes?: "locked" | "allowed"): Promise<StudioResponse> {
  const seg = pathSegments(req);
  const m = req.method.toUpperCase();
  const isSql = m === "POST" && seg.length === 1 && seg[0] === "sql";
  const locked = writes === "locked";

  // Every other route that isn't a GET changes something. A new one is refused too.
  if (locked && m !== "GET" && !isSql) throw new StudioError(403, WRITES_LOCKED_MESSAGE, "WRITES_LOCKED");

  // GET /models
  if (m === "GET" && seg.length === 1 && seg[0] === "models") {
    const [models, engine] = await Promise.all([driver.listModels(), driver.engineInfo()]);
    return json({ success: true, models, engine, writes });
  }

  // GET /schema
  if (m === "GET" && seg.length === 1 && seg[0] === "schema") {
    return json({ success: true, models: await driver.getAllSchemas() });
  }

  // POST /sql
  if (isSql) {
    const body = parseJsonBody(req) as { sql?: unknown; confirmed?: unknown } | null;
    const sql = typeof body?.sql === "string" ? body.sql.trim() : "";
    const confirmed = body?.confirmed === true;
    if (!sql) throw new StudioError(422, "sql is required", "VALIDATION_ERROR");
    note({ sqlText: sql, confirmed });

    if (isTransactionCommand(sql, driver.engine)) throw new StudioError(422, TRANSACTION_COMMAND_MESSAGE, "TRANSACTION_COMMAND");
    if (hasMultipleStatements(sql, driver.engine)) {
      throw new StudioError(422, "Only one statement at a time is supported", "MULTI_STATEMENT");
    }
    const { kind } = classifyStatement(sql);
    note({ statementKind: kind });
    if (kind === "MUTATING" && locked) throw new StudioError(403, WRITES_LOCKED_MESSAGE, "WRITES_LOCKED");
    if (kind === "MUTATING" && !confirmed) {
      return json({ success: false, requiresConfirmation: true, statementKind: kind }, 409);
    }

    const result = await driver.executeSql(sql, { readOnly: locked });
    if (result.statementKind === "READ") {
      note({ rowsAffected: result.rows.length });
      return json({ success: true, statementKind: result.statementKind, columns: result.columns, rows: result.rows, truncated: result.truncated, normalizedSql: result.normalizedSql });
    }
    note({ rowsAffected: result.rowsAffected });
    return json({
      success: true,
      statementKind: result.statementKind,
      rowsAffected: result.rowsAffected,
      columns: result.columns,
      rows: result.rows,
      normalizedSql: result.normalizedSql,
    });
  }

  // POST /structure
  if (m === "POST" && seg.length === 1 && seg[0] === "structure") {
    const body = parseJsonBody(req);
    if (!body || typeof body !== "object" || typeof (body as { action?: unknown }).action !== "string") {
      throw new StudioError(422, "A structure action is required", "VALIDATION_ERROR");
    }
    note({ requestPayload: body });
    const result = await driver.mutateStructure(body as StructureMutation);
    note({ targetModel: result.targetName, statementKind: "MUTATING", sqlText: result.sql.join(";\n"), rowsAffected: 0 });
    return json({ success: true, targetName: result.targetName, sql: result.sql });
  }

  const model = seg[0];

  // GET /:model/schema
  if (m === "GET" && seg.length === 2 && seg[1] === "schema") {
    note({ targetModel: model });
    return json({ success: true, model: await driver.getSchema(model) });
  }

  // GET /:model/export
  if (m === "GET" && seg.length === 2 && seg[1] === "export") {
    const format = (req.query.get("format") ?? "json").toLowerCase();
    if (format !== "json" && format !== "csv") throw new StudioError(422, "format must be json or csv", "VALIDATION_ERROR");
    note({ targetModel: model, requestPayload: { format } });
    const file = await driver.exportRows(model, {
      format,
      q: req.query.get("q") ?? undefined,
      filters: parseFiltersParam(req.query.get("filters")),
      sortBy: req.query.get("sortBy") ?? undefined,
      sortDir: req.query.get("sortDir") === "asc" ? "asc" : "desc",
      includeBytesBase64: req.query.get("includeBytes") === "base64",
    });
    return {
      kind: "file",
      status: 200,
      body: file.body,
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": attachment(file.fileName),
        "Cache-Control": "no-store",
        ...(file.rowCount === undefined ? {} : { "X-Quipu-Exported-Rows": String(file.rowCount) }),
      },
    };
  }

  // POST /:model/import
  if (m === "POST" && seg.length === 2 && seg[1] === "import") {
    const format = (req.query.get("format") ?? "json").toLowerCase();
    if (format !== "json" && format !== "csv") throw new StudioError(422, "format must be json or csv", "VALIDATION_ERROR");
    note({ targetModel: model });

    if (format === "csv") {
      const schema = await driver.getSchema(model);
      const requiredBytes = schema.fields.find((f) => f.kind === "Bytes" && f.isRequired && !f.hasDefaultValue);
      if (requiredBytes) {
        throw new StudioError(
          422,
          `${schema.name} has a required binary field (${requiredBytes.name}) — CSV import isn't supported; use JSON with a base64 value.`,
          "IMPORT_UNSUPPORTED",
        );
      }
    }

    let rawRows: unknown;
    try {
      rawRows = format === "csv" ? csvToRows(req.bodyText ?? "") : JSON.parse(req.bodyText ?? "");
    } catch (err) {
      throw new StudioError(422, `Couldn't parse ${format} body: ${err instanceof Error ? err.message : String(err)}`, "VALIDATION_ERROR");
    }
    if (!Array.isArray(rawRows)) throw new StudioError(422, "Import body must be an array of row objects", "VALIDATION_ERROR");
    if (rawRows.length > IMPORT_ROW_CAP) throw new StudioError(422, `Too many rows (max ${IMPORT_ROW_CAP})`, "VALIDATION_ERROR");

    const results = await driver.importRows(model, rawRows as StudioRow[]);
    const succeeded = results.filter((r) => r.success).length;
    note({ rowsAffected: succeeded, requestPayload: { totalRows: rawRows.length, succeeded, failed: rawRows.length - succeeded } });
    return json({ success: true, results, succeeded, failed: rawRows.length - succeeded });
  }

  if (seg[1] === "rows") {
    // GET /:model/rows
    if (m === "GET" && seg.length === 2) {
      const page = await driver.listRows(model, {
        page: Number(req.query.get("page")) || undefined,
        pageSize: Number(req.query.get("pageSize")) || undefined,
        q: req.query.get("q") ?? undefined,
        filters: parseFiltersParam(req.query.get("filters")),
        sortBy: req.query.get("sortBy") ?? undefined,
        sortDir: req.query.get("sortDir") === "asc" ? "asc" : "desc",
      });
      return json({ success: true, ...page });
    }

    // POST /:model/rows
    if (m === "POST" && seg.length === 2) {
      const body = requireObjectBody(req);
      note({ targetModel: model, requestPayload: body });
      const row = await driver.createRow(model, body);
      const schema = await driver.getSchema(model);
      const id = schema.pkField ? row[schema.pkField] : undefined;
      note({ targetId: typeof id === "string" ? id : String(id ?? ""), rowsAffected: 1 });
      return json({ success: true, row }, 201);
    }

    // DELETE /:model/rows (bulk)
    if (m === "DELETE" && seg.length === 2) {
      const body = parseJsonBody(req) as { ids?: unknown } | null;
      const ids = Array.isArray(body?.ids) ? body.ids : null;
      if (!ids || ids.length === 0 || !ids.every((id) => typeof id === "string")) {
        throw new StudioError(422, "ids must be a non-empty array of strings", "VALIDATION_ERROR");
      }
      if (ids.length > MAX_BULK_DELETE) {
        throw new StudioError(422, `Cannot delete more than ${MAX_BULK_DELETE} rows at once`, "TOO_MANY_ROWS");
      }
      note({ targetModel: model, requestPayload: { ids } });
      const count = await driver.deleteRows(model, ids as string[]);
      note({ rowsAffected: count });
      return json({ success: true, rowsAffected: count });
    }

    // PATCH /:model/rows/by-match   { match, patch }
    // The "edit a keyless table at your own risk" path (ui/table/TableView.tsx) —
    // checked before the generic PATCH /:model/rows/:id route below, since
    // "by-match" would otherwise just be read as that route's :id.
    if (m === "PATCH" && seg.length === 3 && seg[2] === "by-match") {
      const body = requireObjectBody(req) as { match?: unknown; patch?: unknown };
      if (!body.match || typeof body.match !== "object" || Array.isArray(body.match)) {
        throw new StudioError(422, "match must be a JSON object", "VALIDATION_ERROR");
      }
      if (!body.patch || typeof body.patch !== "object" || Array.isArray(body.patch)) {
        throw new StudioError(422, "patch must be a JSON object", "VALIDATION_ERROR");
      }
      note({ targetModel: model, requestPayload: body });
      const { rows, rowsAffected } = await driver.updateRowByMatch(model, body.match as StudioRow, body.patch as StudioRow);
      note({ rowsAffected });
      return json({ success: true, rows, rowsAffected });
    }

    const id = seg[2];

    // PATCH /:model/rows/:id
    if (m === "PATCH" && seg.length === 3) {
      const body = requireObjectBody(req);
      note({ targetModel: model, targetId: id, requestPayload: body });
      const row = await driver.updateRow(model, id, body);
      note({ rowsAffected: 1 });
      return json({ success: true, row });
    }

    // DELETE /:model/rows/:id
    if (m === "DELETE" && seg.length === 3) {
      note({ targetModel: model, targetId: id });
      const count = await driver.deleteRows(model, [id]);
      note({ rowsAffected: count });
      return json({ success: true });
    }

    // GET /:model/rows/:id/blob/:field
    if (m === "GET" && seg.length === 5 && seg[3] === "blob") {
      note({ targetModel: model, targetId: id });
      const blob = await driver.getBlob(model, id, seg[4]);
      if (!blob) return { kind: "empty", status: 204 };
      return {
        kind: "file",
        status: 200,
        body: blob.bytes,
        headers: {
          "Content-Type": blob.mimeType,
          "Content-Disposition": attachment(blob.fileName),
          "Cache-Control": "no-store",
        },
      };
    }
  }

  throw new StudioError(404, `No studio route for ${m} ${req.path}`, "NOT_FOUND");
}
