import { rowsToCsv } from "../../core/csv";
import { serializeRow, serializeValue } from "../../core/serialize";
import type { ExportFile, StudioRow } from "../../core/types";
import type { ExportParams } from "../types";
import type { SqlDriverContext } from "./context";
import type { Introspection } from "./introspection";
import type { Browse } from "./browse";
import { bytesToBase64 } from "./values";

// The file is built in memory, so there has to be a limit. rowCount tells the
// caller when it was reached.
const EXPORT_ROW_CAP = 100_000;

/** Filtered export to CSV or JSON, capped at EXPORT_ROW_CAP rows. */
export function createExportMethods(ctx: SqlDriverContext, introspection: Introspection, browse: Browse) {
  const { exec, q, qTable } = ctx;
  const { liveSchema } = introspection;
  const { browseClauses } = browse;

  return {
    async exportRows(model: string, params: ExportParams): Promise<ExportFile> {
      const schema = await liveSchema(model);
      const scalar = schema.fields.filter((f) => !f.isRelation);
      const includeBytes = params.format === "json" && params.includeBytesBase64;
      const exportFields = scalar.filter((f) => f.kind !== "Bytes" || includeBytes);
      const { where, order } = browseClauses(schema, params);
      const rows = await exec.query(
        `SELECT ${exportFields.map((f) => q(f.name)).join(", ") || "*"} FROM ${qTable(schema.name)}${where}${order} LIMIT ${EXPORT_ROW_CAP}`,
      );

      if (params.format === "csv") {
        const columns = exportFields.filter((f) => f.kind !== "Bytes").map((f) => f.name);
        return {
          fileName: `${schema.name}.csv`,
          contentType: "text/csv; charset=utf-8",
          body: rowsToCsv(rows.map(serializeRow), columns),
          rowCount: rows.length,
        };
      }

      const serialized = rows.map((r) => {
        if (!includeBytes) return serializeRow(r);
        const out: StudioRow = {};
        for (const [k, v] of Object.entries(r)) out[k] = v instanceof Uint8Array ? bytesToBase64(v) : serializeValue(v);
        return out;
      });
      return {
        fileName: `${schema.name}.json`,
        contentType: "application/json",
        body: JSON.stringify({ success: true, rows: serialized }, null, 2),
        rowCount: rows.length,
      };
    },
  };
}
