// The Quipu wire protocol — plain JSON shapes exchanged between the UI
// and any backend that implements them. The reference implementation is the
// generic SQL driver in ../drivers, but the protocol is deliberately
// language-independent: a Go or Python service returning these shapes can
// host the same UI unchanged.

/** Canonical field kinds. Dialects map engine types into these. */
export type FieldKind =
  | "String"
  | "Int"
  | "Float"
  | "Boolean"
  | "DateTime"
  | "Decimal"
  | "BigInt"
  | "Json"
  | "Bytes"
  | "Enum"
  | "Relation";

export interface SchemaField {
  name: string;
  kind: FieldKind | string;
  dbType?: string;
  defaultValue?: string | null;
  enumName: string | null;
  enumValues?: string[];
  isId: boolean;
  isRequired: boolean;
  isList: boolean;
  /**
   * A native SQL array column (e.g. Postgres `integer[]`) — `kind` is the
   * *element* type (Int, String, …), same convention as `isList` on an ORM
   * relation. Distinct from `isList`: that flags a to-many relation with no
   * column of its own (filtered out of the grid/inspector everywhere those
   * check `!isList`), while an array column has real data and must render
   * and stay editable.
   */
  isArray?: boolean;
  isUnique: boolean;
  hasDefaultValue: boolean;
  isUpdatedAt?: boolean;
  isRelation: boolean;
  relationTo?: string | null;
  relationFromFields?: readonly string[];
  searchable?: boolean;
  filterable?: boolean;
  sortable?: boolean;
  editable?: boolean;
  isGenerated?: boolean;
  isIdentity?: boolean;
}

export interface SchemaModel {
  name: string;
  pkField: string | null;
  hasCompositeId: boolean;
  uniqueFieldSets?: string[][];
  readOnly?: boolean;
  dbOnly?: boolean;
  fields: SchemaField[];
  indexes?: { indexname: string; indexdef: string }[];
}

export interface ModelSummary {
  name: string;
  rowCount: number | null;
  pkField: string | null;
  hasCompositeId: boolean;
  fieldCount: number | null;
  /** Origin label, e.g. "prisma" for enriched logical models, "database" for raw tables. */
  source: string;
}

export interface EngineInfo {
  engine: string;
  version: string | null;
}

export type StudioRow = Record<string, unknown>;

export interface RowsPage {
  rows: StudioRow[];
  page: number;
  pageSize: number;
  total: number;
}

export type FilterOp =
  | "eq"
  | "neq"
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "between"
  | "is_true"
  | "is_false"
  | "is_empty"
  | "is_not_empty"
  | "is_null"
  | "is_not_null";

export interface RowFilter {
  column: string;
  op: FilterOp;
  /** string for most ops, [from, to] for `between`, absent for ops that take no value. */
  value?: string | string[];
}

export interface ListRowsParams {
  page?: number;
  pageSize?: number;
  q?: string;
  /** Per-column conditions, ANDed together and with `q`. See ./filters. */
  filters?: RowFilter[];
  sortBy?: string;
  sortDir?: "asc" | "desc";
}

export type StatementKind = "READ" | "MUTATING";

export type SqlResult =
  /** truncated: more rows were there than a read-only run returns. */
  | { statementKind: "READ"; columns: string[]; rows: StudioRow[]; truncated?: boolean; normalizedSql?: string }
  /** columns and rows are set when the statement also returned rows (RETURNING, CALL, PRAGMA). */
  | { statementKind: "MUTATING"; rowsAffected: number; columns?: string[]; rows?: StudioRow[]; normalizedSql?: string };

export interface StructureColumnInput {
  name: string;
  type: string;
  nullable?: boolean;
  primaryKey?: boolean;
  unique?: boolean;
  defaultValue?: string | null;
}

export type StructureMutation =
  | { action: "createTable"; tableName: string; columns: StructureColumnInput[] }
  | { action: "renameTable"; tableName: string; newTableName: string }
  | { action: "dropTable"; tableName: string; cascade?: boolean }
  | { action: "addColumn"; tableName: string; column: StructureColumnInput }
  | {
      action: "alterColumn";
      tableName: string;
      columnName: string;
      newName?: string;
      type?: string;
      nullable?: boolean;
      defaultValue?: string | null;
    }
  | { action: "dropColumn"; tableName: string; columnName: string; cascade?: boolean };

export interface ImportRowResult {
  index: number;
  success: boolean;
  id?: string;
  error?: string;
}

export interface ExportFile {
  fileName: string;
  contentType: string;
  body: string;
  /** Rows in the file. Lower than the table's total when the export was cut at the row limit. */
  rowCount?: number;
}

export interface BlobFile {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}
