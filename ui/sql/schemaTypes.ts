// The part of the GET /schema response that the SQL editor reads: the tables
// ("models") and their columns ("fields"). Used by the editor, the console and
// the per-table query panel.

export interface AllSchemaField {
  name: string;
  kind: string;
  enumName: string | null;
  isId: boolean;
  isRequired?: boolean;
  isUnique?: boolean;
  /** Native SQL array column (e.g. Postgres `integer[]`) — `kind` is the element type. */
  isArray?: boolean;
  isRelation: boolean;
  relationTo: string | null;
  relationFromFields: string[];
}

export interface AllSchemaModel {
  name: string;
  pkField?: string | null;
  dbOnly?: boolean;
  fields: AllSchemaField[];
}

export interface AllSchemaResponse {
  models: AllSchemaModel[];
}
