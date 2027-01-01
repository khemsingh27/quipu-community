import { StudioError } from "../../core/errors";
import { serializeRow } from "../../core/serialize";
import type { BlobFile, ImportRowResult, ListRowsParams, RowsPage, StudioRow } from "../../core/types";
import type { SqlDriverContext } from "./context";
import type { Introspection } from "./introspection";
import type { ValueRendering } from "./values";
import type { Browse } from "./browse";

const MAX_PAGE_SIZE = 200;
const DEFAULT_PAGE_SIZE = 25;

/** Row methods: browse a page, create, update (by key or by full-row match), delete, import, read a blob. */
export function createRowMethods(ctx: SqlDriverContext, introspection: Introspection, values: ValueRendering, browse: Browse) {
  const { exec, dialect, q, qTable } = ctx;
  const { liveSchema, mergedSchema, requireWritable, requirePkField } = introspection;
  const { renderValue, matchCondition, buildWriteSet, fetchByPk } = values;
  const { browseClauses } = browse;

  return {
    async listRows(model: string, params: ListRowsParams): Promise<RowsPage> {
      const schema = await liveSchema(model);
      const page = Math.max(1, Number(params.page) || 1);
      const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(params.pageSize) || DEFAULT_PAGE_SIZE));
      const scalar = schema.fields.filter((f) => !f.isRelation);
      const columns = scalar.map((f) => q(f.name)).join(", ");
      const { where, order } = browseClauses(schema, params);
      const offset = (page - 1) * pageSize;

      const [rows, totals] = await Promise.all([
        exec.query(`SELECT ${columns || "*"} FROM ${qTable(schema.name)}${where}${order} LIMIT ${pageSize} OFFSET ${offset}`),
        exec.query(`SELECT COUNT(*) AS count FROM ${qTable(schema.name)}${where}`) as Promise<{ count: unknown }[]>,
      ]);

      return { rows: rows.map(serializeRow), page, pageSize, total: Number(totals[0]?.count ?? 0) };
    },

    async createRow(model: string, body: StudioRow): Promise<StudioRow> {
      const schema = await mergedSchema(model);
      requireWritable(schema);
      const { columns, values } = buildWriteSet(schema, body, { forUpdate: false });
      const insert =
        columns.length === 0
          ? `INSERT INTO ${qTable(schema.name)} ${dialect.insertDefaults}`
          : `INSERT INTO ${qTable(schema.name)} (${columns.join(", ")}) VALUES (${values.join(", ")})`;

      if (dialect.supportsReturning) {
        const rows = await exec.query(`${insert} RETURNING *`);
        return serializeRow(rows[0] ?? {});
      }
      await exec.execute(insert);
      const pk = schema.pkField ? schema.fields.find((f) => f.name === schema.pkField) : null;
      const pkIdx = pk ? columns.indexOf(q(pk.name)) : -1;
      if (pk && pkIdx >= 0) {
        const raw = values[pkIdx].replace(/^'([\s\S]*)'$/, "$1").replace(/''/g, "'");
        const row = await fetchByPk(schema, pk, raw);
        if (row) return serializeRow(row);
      }
      return serializeRow(body);
    },

    async updateRow(model: string, id: string, body: StudioRow): Promise<StudioRow> {
      const schema = await mergedSchema(model);
      requireWritable(schema);
      const pk = requirePkField(schema);
      const { columns, values } = buildWriteSet(schema, body, { forUpdate: true });
      if (columns.length === 0) throw new StudioError(422, "No editable fields supplied", "VALIDATION_ERROR");
      const assignments = columns.map((c, i) => `${c} = ${values[i]}`).join(", ");
      const update = `UPDATE ${qTable(schema.name)} SET ${assignments} WHERE ${q(pk.name)} = ${renderValue(id, pk)}`;

      if (dialect.supportsReturning) {
        const rows = await exec.query(`${update} RETURNING *`);
        if (!rows[0]) throw new StudioError(404, `Row not found: ${id}`, "ROW_NOT_FOUND");
        return serializeRow(rows[0]);
      }
      const affected = await exec.execute(update);
      if (affected === 0) throw new StudioError(404, `Row not found: ${id}`, "ROW_NOT_FOUND");
      // The pk itself may have just been the edited column (SET id = ... is
      // allowed above like any other column) — refetch by whatever it is now,
      // not the pre-edit id, or a renamed row would wrongly read back 404.
      const newPk = Object.prototype.hasOwnProperty.call(body, pk.name) && body[pk.name] !== null && body[pk.name] !== undefined && body[pk.name] !== ""
        ? String(body[pk.name])
        : id;
      const row = await fetchByPk(schema, pk, newPk);
      return serializeRow(row ?? {});
    },

    // See drivers/types.ts's doc comment — this is the "edit at your own
    // risk" path for a table with no single primary key. `match` must name
    // every scalar column (enforced below) so the WHERE clause is as
    // precise as the row's own data can make it.
    async updateRowByMatch(model: string, match: StudioRow, patch: StudioRow): Promise<{ rows: StudioRow[]; rowsAffected: number }> {
      const schema = await mergedSchema(model);
      requireWritable(schema);
      const scalarFields = schema.fields.filter((f) => !f.isRelation);
      const missing = scalarFields.filter((f) => !Object.prototype.hasOwnProperty.call(match, f.name));
      if (missing.length > 0) {
        throw new StudioError(
          422,
          `A keyless-row match must include every column (missing: ${missing.map((f) => f.name).join(", ")})`,
          "VALIDATION_ERROR",
        );
      }
      const where = scalarFields.map((f) => matchCondition(match[f.name], f)).join(" AND ");

      const { columns, values } = buildWriteSet(schema, patch, { forUpdate: true });
      if (columns.length === 0) throw new StudioError(422, "No editable fields supplied", "VALIDATION_ERROR");
      const assignments = columns.map((c, i) => `${c} = ${values[i]}`).join(", ");
      const update = `UPDATE ${qTable(schema.name)} SET ${assignments} WHERE ${where}`;

      if (dialect.supportsReturning) {
        const rows = await exec.query(`${update} RETURNING *`);
        if (rows.length === 0) throw new StudioError(404, "No row matched those values — it may have changed or been deleted since you opened it", "ROW_NOT_FOUND");
        return { rows: rows.map(serializeRow), rowsAffected: rows.length };
      }
      const affected = await exec.execute(update);
      if (affected === 0) throw new StudioError(404, "No row matched those values — it may have changed or been deleted since you opened it", "ROW_NOT_FOUND");
      // No RETURNING — refetch by the NEW values (old match values may no
      // longer be true after the patch applied) to show the caller what the
      // row(s) now look like. Capped at a handful; this is a display
      // convenience, not a correctness requirement (rowsAffected is the
      // number that matters, and it's already accurate from `affected`).
      const newMatch = scalarFields
        .map((f) => {
          if (!Object.prototype.hasOwnProperty.call(patch, f.name)) return matchCondition(match[f.name], f);
          const written = renderValue(patch[f.name], f);
          return written === "NULL" ? `${q(f.name)} IS NULL` : `${q(f.name)} = ${written}`;
        })
        .join(" AND ");
      const rows = await exec.query(`SELECT * FROM ${qTable(schema.name)} WHERE ${newMatch} LIMIT 20`);
      return { rows: rows.map(serializeRow), rowsAffected: affected };
    },

    async deleteRows(model: string, ids: string[]): Promise<number> {
      const schema = await mergedSchema(model);
      requireWritable(schema);
      const pk = requirePkField(schema);
      const idList = ids.map((id) => renderValue(id, pk)).join(", ");
      return exec.execute(`DELETE FROM ${qTable(schema.name)} WHERE ${q(pk.name)} IN (${idList})`);
    },

    async importRows(model: string, rows: StudioRow[]): Promise<ImportRowResult[]> {
      const schema = await mergedSchema(model);
      requireWritable(schema);
      const results: ImportRowResult[] = [];
      for (let i = 0; i < rows.length; i++) {
        try {
          const created = await this.createRow(model, rows[i]);
          const id = schema.pkField ? created[schema.pkField] : undefined;
          results.push({ index: i, success: true, id: typeof id === "string" ? id : String(id ?? "") });
        } catch (err) {
          results.push({ index: i, success: false, error: err instanceof Error ? err.message : String(err) });
        }
      }
      return results;
    },

    async getBlob(model: string, id: string, field: string): Promise<BlobFile | null> {
      const schema = await liveSchema(model);
      const f = schema.fields.find((x) => x.name === field && !x.isRelation);
      if (!f || f.kind !== "Bytes") {
        throw new StudioError(400, `${field} is not a Bytes field on ${schema.name}`, "VALIDATION_ERROR");
      }
      const pk = requirePkField(schema);
      const mimeField = schema.fields.find((x) => x.name === "mimeType" && !x.isRelation)?.name;
      const nameField = schema.fields.find((x) => x.name === "fileName" && !x.isRelation)?.name;
      const select = [q(f.name), mimeField && q(mimeField), nameField && q(nameField)].filter(Boolean).join(", ");

      const rows = await exec.query(`SELECT ${select} FROM ${qTable(schema.name)} WHERE ${q(pk.name)} = ${renderValue(id, pk)}`);
      const row = rows[0];
      if (!row) throw new StudioError(404, "Row not found", "NOT_FOUND");

      const bytes = row[f.name] as Uint8Array | null;
      if (!bytes) return null;
      return {
        bytes,
        mimeType: ((mimeField ? row[mimeField] : null) as string | null) ?? "application/octet-stream",
        fileName: ((nameField ? row[nameField] : null) as string | null) ?? `${schema.name}-${id}-${f.name}`,
      };
    },
  };
}
