import type {
  BlobFile,
  EngineInfo,
  ExportFile,
  FieldKind,
  ImportRowResult,
  ListRowsParams,
  ModelSummary,
  RowsPage,
  SchemaField,
  SchemaModel,
  SqlResult,
  StructureMutation,
  StudioRow,
} from "../core/types";

// ── Executor ────────────────────────────────────────────────────────────────
// The only thing a host must supply to run the generic SQL driver: a way to
// run SQL against its database. Any client works — node-postgres, mysql2,
// better-sqlite3, an ORM's raw escape hatch (see ../integrations/prisma.ts).

export interface SqlExecutor {
  /** Run a statement and return its result rows. */
  query(sql: string): Promise<StudioRow[]>;
  /** Run a statement and return the affected-row count. */
  execute(sql: string): Promise<number>;
  /**
   * Run one SQL console statement and return whatever it gives back. Rows are
   * arrays, so two columns with the same name are both kept. Without it the
   * console uses query/execute.
   */
  run?(sql: string): Promise<SqlRunResult>;
  /** Optionally run several statements atomically; falls back to sequential execution. */
  transaction?(statements: string[]): Promise<void>;
  /**
   * Run ONE statement that already passed core/readonly-gate.ts, on one pinned
   * connection, inside a read-only transaction that is always rolled back,
   * with a time limit and a row cap. The engine-specific half of
   * StudioDriver.queryReadOnly; an executor without it makes that method
   * refuse (fail closed). It must hand the connection back clean, or destroy
   * it, after a timeout, a SQL error or an attempted write.
   */
  readOnlyQuery?(sql: string, opts: ReadOnlyExecOptions): Promise<ReadOnlyExecResult>;
}

export interface SqlRunResult {
  /** null when the statement has no result set (a plain INSERT, DDL). */
  columns: string[] | null;
  rows: unknown[][];
  rowsAffected: number;
}

export interface ReadOnlyExecOptions {
  /** Rows to return at most; the executor reads one more to know whether more existed. */
  maxRows: number;
  timeoutMs: number;
  /** True for SELECT/WITH/VALUES/TABLE (may be wrapped in a cursor), false for SHOW/EXPLAIN/DESCRIBE. */
  isQuery: boolean;
}

export interface ReadOnlyExecResult {
  columns: string[];
  /** Raw driver values, one array per row, in `columns` order. */
  rows: unknown[][];
  truncated: boolean;
}

// ── Dialect ─────────────────────────────────────────────────────────────────
// Everything engine-specific lives here: introspection, quoting, literal
// rendering, type mapping and DDL generation. Adding a database engine to
// Quipu means writing one Dialect — the driver, server and UI are shared.

export interface DialectColumn {
  name: string;
  dbType: string;
  notNull: boolean;
  defaultValue: string | null;
  isPrimary: boolean;
  isUnique: boolean;
  relationTo: string | null;
  ordinal: number;
  isGenerated: boolean;
  isIdentity: boolean;
  enumValues: string[] | null;
  /**
   * For a column typed as a domain (CREATE DOMAIN ... AS ...) — the
   * underlying builtin type to classify by (e.g. "integer" for a domain
   * over integer), so a domain-typed column gets the right FieldKind
   * instead of falling to String because "positive_int" isn't a builtin
   * type name kindForDbType recognizes. `dbType` keeps reporting the
   * domain's own name (what the type tag should show); this is only
   * consulted for classification. Undefined for a non-domain column, and
   * for every dialect that has no concept of domains (MySQL, SQLite).
   */
  resolvedType?: string;
}

export interface DialectTable {
  columns: DialectColumn[];
  pkColumns: string[];
  indexes: { indexname: string; indexdef: string }[];
}

export interface Dialect {
  readonly engine: string;
  /** Quote an already-validated identifier. */
  quoteIdent(name: string): string;
  /** Quote a table name, with its schema where the engine has one. */
  quoteTable(name: string): string;
  /** Render a string as a SQL string literal. */
  literal(value: string): string;
  /** Map an engine column type to a canonical studio kind. */
  kindForDbType(dbType: string): FieldKind;
  /**
   * Render a JS value as a SQL literal for a column of the given kind/type.
   * `isArray` is the schema's own resolved array flag (correct even for a
   * domain over an array type, where dbType alone — the domain's name —
   * wouldn't show it); a dialect with no array columns (MySQL, SQLite)
   * ignores it.
   */
  valueLiteral(value: unknown, kind: FieldKind | string, dbType: string, isArray?: boolean): string;
  /**
   * True when the column still holds `value`, a non-NULL value as the grid
   * got it. Used to find a row of a table that has no key.
   */
  matchCondition(quotedColumn: string, value: unknown, field: SchemaField): string;
  /**
   * Case-insensitive LITERAL text match for the quick search and the Filter panel. `text` is raw
   * user input: the dialect escapes %, _ and its escape char so they match
   * themselves, and adds the ESCAPE clause. `mode` says where the text sits
   * in the cell value. Returns a boolean expression (NULL cells give NULL).
   */
  textMatchCondition(quotedColumn: string, text: string, mode: "contains" | "starts_with" | "ends_with"): string;
  /**
   * The column as comparable text: unchanged for a text-like column (keeps
   * indexes usable), cast for types that can't be compared with '' (uuid,
   * inet, enum-as-set ...).
   */
  textExpr(quotedColumn: string, dbType: string): string;
  /**
   * The column as the number or date the grid shows, for comparing with a
   * typed value: a 4-byte float holds 1.10000002 but shows 1.1, and SQLite
   * keeps dates in several forms. Unchanged when no conversion is needed.
   */
  comparableExpr(quotedColumn: string, field: SchemaField): string;
  /** Boolean test that is false for NULL: true => "is true", false => "is false". */
  booleanCondition(quotedColumn: string, value: boolean): string;
  /** Current-timestamp expression. */
  now(): string;
  /** Whether INSERT/UPDATE ... RETURNING * is supported. */
  readonly supportsReturning: boolean;
  /** What follows INSERT INTO <table> for a row made only of column defaults. */
  readonly insertDefaults: string;

  listTables(exec: SqlExecutor): Promise<string[]>;
  introspectTable(exec: SqlExecutor, table: string): Promise<DialectTable>;
  serverVersion(exec: SqlExecutor): Promise<string | null>;
  /** All table + column names, for case-normalizing SQL-console identifiers. Only for engines that fold unquoted names. */
  listIdentifiers?(exec: SqlExecutor): Promise<string[]>;
  /** True for a column type that has no order, so it can't be sorted by. */
  unsortable?(dbType: string): boolean;

  /**
   * A column's definition as the engine prints it, without the name. For
   * engines where changing one part of a column means restating all of it.
   */
  columnDefinition?(exec: SqlExecutor, table: string, column: string): Promise<string>;
  /**
   * Translate a structured DDL mutation into engine SQL. `current` is
   * columnDefinition's reply for an alterColumn. May throw StudioError 501 for unsupported operations.
   */
  structureSql(mutation: StructureMutation, current?: string): string[];
}

// ── Enricher ────────────────────────────────────────────────────────────────
// Optional host-side metadata layered over live introspection — an ORM's
// datamodel (enum names, relation fields, updated-at semantics, read-only
// models) without the driver knowing which ORM. See
// ../integrations/prisma-dmmf.ts for the Prisma implementation.

export interface SchemaEnricher {
  hasModel(table: string): boolean;
  isReadOnly(table: string): boolean;
  /** Extra fields for the sidebar summary of a known model (source label, field count…). */
  summarize(table: string): Partial<ModelSummary> | null;
  /** Merge ORM metadata into a live-introspected schema for a known model. */
  mergeSchema(live: SchemaModel): SchemaModel;
  /** Full logical models (including relation fields) for the ER diagram. */
  allLogicalModels(): SchemaModel[];
}

// ── Driver ──────────────────────────────────────────────────────────────────
// The backend contract the studio server exposes over the wire. The generic
// SQL driver implements it from (executor, dialect, enricher?); a fully
// custom backend (HTTP proxy, non-SQL store) can implement it directly.

export interface ReadOnlyQueryResult {
  columns: string[];
  rows: StudioRow[];
  rowCount: number;
  /** More rows existed than were returned. */
  truncated: boolean;
  elapsedMs: number;
}

export interface ExportParams extends ListRowsParams {
  format: "csv" | "json";
  includeBytesBase64?: boolean;
}

export interface StudioDriver {
  /** "postgres", "mysql", "sqlite"... Lets the SQL console read a statement the way the engine does. */
  readonly engine?: string;
  engineInfo(): Promise<EngineInfo>;
  listModels(): Promise<ModelSummary[]>;
  getSchema(model: string): Promise<SchemaModel>;
  getAllSchemas(): Promise<SchemaModel[]>;
  listRows(model: string, params: ListRowsParams): Promise<RowsPage>;
  createRow(model: string, body: StudioRow): Promise<StudioRow>;
  updateRow(model: string, id: string, body: StudioRow): Promise<StudioRow>;
  /**
   * Update by matching every scalar column's current value, for a table
   * with no single primary key to target with updateRow's plain `id`. Only
   * reachable via an explicit user opt-in in the UI (ui/table/TableView.tsx's
   * "edit at your own risk" flow for a keyless table) — `match` should be
   * every non-relation column's value as currently loaded, so the WHERE
   * clause is as precise as the row's own data allows. If two rows are
   * genuinely identical in every column, this can't tell them apart and
   * updates every one of them; `rowsAffected` on the result reports however
   * many that was, so the caller can warn.
   */
  updateRowByMatch(model: string, match: StudioRow, patch: StudioRow): Promise<{ rows: StudioRow[]; rowsAffected: number }>;
  deleteRows(model: string, ids: string[]): Promise<number>;
  /**
   * The SQL console: one statement, with name case corrected first. With
   * readOnly it goes through queryReadOnly, with that method's limits.
   */
  executeSql(sql: string, opts?: { readOnly?: boolean }): Promise<SqlResult>;
  /**
   * Read-only query for untrusted SQL (the MCP bridge). Checks the SQL with
   * core/readonly-gate.ts (StudioError 422 READ_ONLY_VIOLATION), then runs
   * it in a read-only transaction that is always rolled back. maxRows
   * defaults to 200 (cap 1000), timeoutMs to 15000 (cap 60000). Values are
   * JSON-safe (core/serialize.ts). Throws 501 READ_ONLY_UNSUPPORTED when the
   * executor can't pin a read-only transaction.
   */
  queryReadOnly(sql: string, opts?: { maxRows?: number; timeoutMs?: number }): Promise<ReadOnlyQueryResult>;
  mutateStructure(mutation: StructureMutation): Promise<{ sql: string[]; targetName: string }>;
  exportRows(model: string, params: ExportParams): Promise<ExportFile>;
  importRows(model: string, rows: StudioRow[]): Promise<ImportRowResult[]>;
  getBlob(model: string, id: string, field: string): Promise<BlobFile | null>;
}
