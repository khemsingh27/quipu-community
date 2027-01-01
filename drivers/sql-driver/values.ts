import { StudioError } from "../../core/errors";
import type { SchemaField, SchemaModel, StudioRow } from "../../core/types";
import { baseTypeToken } from "../dialects/shared";
import type { SqlDriverContext } from "./context";

export function base64ToBytes(value: string): Uint8Array {
  const bin = globalThis.atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return globalThis.btoa(bin);
}

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const isBlank = (value: unknown): boolean => value === "" || value === null || value === undefined;

/** What the grid gets instead of a binary value (core/serialize.ts). */
function byteLengthOf(value: unknown): number | null {
  const v = value as { kind?: unknown; byteLength?: unknown } | null;
  return typeof v === "object" && v?.kind === "bytes" && typeof v.byteLength === "number" ? v.byteLength : null;
}

export type ValueRendering = ReturnType<typeof createValueRendering>;

export function createValueRendering(ctx: SqlDriverContext) {
  const { exec, dialect, generateId, q, qTable } = ctx;

  // ── value rendering ───────────────────────────────────────────────────────

  function renderValue(raw: unknown, field: SchemaField): string {
    if (raw === null || raw === undefined || (raw === "" && !field.isRequired)) return "NULL";
    if (raw === "" && field.kind !== "String" && !field.isArray && !field.enumValues?.includes("")) {
      throw new StudioError(422, `${field.name} is required`, "VALIDATION_ERROR");
    }
    let value = raw;
    if (field.kind === "Bytes" && typeof raw === "string") value = base64ToBytes(raw);
    return dialect.valueLiteral(value, field.kind, field.dbType ?? "", field.isArray);
  }

  /** A condition that finds the rows whose column still shows `value`. */
  function matchCondition(value: unknown, field: SchemaField): string {
    const column = q(field.name);
    if (value === null || value === undefined) return `${column} IS NULL`;
    // The grid only gets the size of a binary value, so that is all there is to compare.
    const byteLength = byteLengthOf(value);
    if (byteLength !== null) return `${dialect.engine === "sqlite" ? "LENGTH" : "OCTET_LENGTH"}(${column}) = ${byteLength}`;
    return dialect.matchCondition(column, value, field);
  }

  interface WriteSet {
    columns: string[];
    values: string[];
  }

  function buildWriteSet(schema: SchemaModel, body: StudioRow, opts: { forUpdate: boolean }): WriteSet {
    const scalar = schema.fields.filter((f) => !f.isRelation);
    const supplied = scalar.filter(
      (f) => f.editable !== false && Object.prototype.hasOwnProperty.call(body, f.name),
    );
    // On an insert, a blank value on a required column that has its own default
    // means "let the default apply", and a blank text key means "generate one".
    // An update writes what it was given.
    const writable = supplied.filter((f) => {
      if (opts.forUpdate || !isBlank(body[f.name])) return true;
      return !(f.isRequired && f.hasDefaultValue) && !(f.name === schema.pkField && f.kind === "String");
    });

    const columns = writable.map((f) => q(f.name));
    const values = writable.map((f) => renderValue(body[f.name], f));

    // Auto-touch ORM-managed updated-at columns that carry no DB default.
    for (const f of scalar) {
      if (!f.isUpdatedAt || writable.some((w) => w.name === f.name)) continue;
      columns.push(q(f.name));
      values.push(dialect.now());
    }

    if (!opts.forUpdate) {
      // String PK with no database-side default (ORMs often mint these ids
      // client-side): generate one so plain-SQL inserts still work.
      const pk = schema.pkField ? scalar.find((f) => f.name === schema.pkField) : null;
      if (pk && pk.isRequired && !pk.isGenerated && !pk.defaultValue && dialect.kindForDbType(pk.dbType ?? "") === "String" && !columns.includes(q(pk.name))) {
        columns.push(q(pk.name));
        const id = generateId();
        const needsUuid = baseTypeToken(pk.dbType ?? "") === "uuid" && !UUID_RE.test(id);
        values.push(dialect.literal(needsUuid ? globalThis.crypto.randomUUID() : id));
      }
    }

    return { columns, values };
  }

  async function fetchByPk(schema: SchemaModel, pk: SchemaField, id: string): Promise<StudioRow | null> {
    const rows = await exec.query(`SELECT * FROM ${qTable(schema.name)} WHERE ${q(pk.name)} = ${renderValue(id, pk)}`);
    return rows[0] ?? null;
  }

  return { renderValue, matchCondition, buildWriteSet, fetchByPk };
}
