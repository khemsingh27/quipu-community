import type { Dialect, SchemaEnricher, SqlExecutor } from "../types";

/** What every part of one SQL driver shares: its executor, its dialect and the options it was built with. */
export interface SqlDriverContext {
  exec: SqlExecutor;
  dialect: Dialect;
  enricher?: SchemaEnricher;
  generateId: () => string;
  /** Quote a column name. */
  q: (name: string) => string;
  /** Quote a table name. */
  qTable: (name: string) => string;
}
