import { generateStringId } from "../core/id";
import type { Dialect, SchemaEnricher, SqlExecutor, StudioDriver } from "./types";
import type { SqlDriverContext } from "./sql-driver/context";
import { createIntrospection, createSchemaMethods } from "./sql-driver/introspection";
import { createValueRendering } from "./sql-driver/values";
import { createFilterConditions } from "./sql-driver/conditions";
import { createBrowse } from "./sql-driver/browse";
import { createIdentifierMap } from "./sql-driver/identifiers";
import { createRowMethods } from "./sql-driver/rows";
import { createSqlConsoleMethods } from "./sql-driver/sql-console";
import { createReadOnlyMethods } from "./sql-driver/readonly";
import { createExportMethods } from "./sql-driver/export-rows";

// The generic SQL driver: one StudioDriver over any SqlExecutor + Dialect.
// This file assembles it; each part lives in ./sql-driver/ and is built per
// driver from the same shared context, so per-driver state (the identifier
// cache) is never shared between two drivers.

export interface SqlDriverOptions {
  executor: SqlExecutor;
  dialect: Dialect;
  enricher?: SchemaEnricher;
  /** Generates ids for string PKs with no database default (defaults to a cuid-shaped id). */
  generateId?: () => string;
}

export function createSqlDriver(options: SqlDriverOptions): StudioDriver {
  const { executor: exec, dialect, enricher } = options;
  const generateId = options.generateId ?? generateStringId;
  const ctx: SqlDriverContext = { exec, dialect, enricher, generateId, q: dialect.quoteIdent, qTable: dialect.quoteTable };

  const introspection = createIntrospection(ctx);
  const values = createValueRendering(ctx);
  const browse = createBrowse(ctx, createFilterConditions(ctx, values));
  const identifiers = createIdentifierMap(ctx);

  const schema = createSchemaMethods(ctx, introspection);
  const rows = createRowMethods(ctx, introspection, values, browse);
  const readOnly = createReadOnlyMethods(ctx);
  const sqlConsole = createSqlConsoleMethods(ctx, introspection, identifiers, readOnly);
  const exporter = createExportMethods(ctx, introspection, browse);

  // Same method order as the StudioDriver contract. importRows calls
  // this.createRow, which resolves to this object when called as
  // driver.importRows(...).
  return {
    engine: dialect.engine,
    engineInfo: schema.engineInfo,
    listModels: schema.listModels,
    getSchema: schema.getSchema,
    getAllSchemas: schema.getAllSchemas,
    listRows: rows.listRows,
    createRow: rows.createRow,
    updateRow: rows.updateRow,
    updateRowByMatch: rows.updateRowByMatch,
    deleteRows: rows.deleteRows,
    executeSql: sqlConsole.executeSql,
    queryReadOnly: readOnly.queryReadOnly,
    mutateStructure: sqlConsole.mutateStructure,
    exportRows: exporter.exportRows,
    importRows: rows.importRows,
    getBlob: rows.getBlob,
  };
}
