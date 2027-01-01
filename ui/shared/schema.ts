// Shared shapes for the per-model schema returned by
// /api/internal/db/[model]/schema, plus the FK-column derivation both the
// grid (link-tinted cells), the inspector (jump buttons) and the structure
// view (FK badges) rely on.

export interface SchemaField {
  name: string;
  kind: string;
  dbType?: string;
  defaultValue?: string | null;
  enumName: string | null;
  enumValues?: string[];
  isId: boolean;
  isRequired: boolean;
  isList: boolean;
  /** Native SQL array column (e.g. Postgres `integer[]`) — `kind` is the element type. */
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
}

export interface SchemaResponse {
  model: SchemaModel;
}

/**
 * The one place a field's type gets turned into display text — every panel
 * that shows a column's type (Inspector, Structure view, Schema Designer,
 * ER diagram) should render THIS, not `f.kind` directly. `kind` alone drops
 * the one bit that actually matters for an array column ("Int" instead of
 * "Int[]", looking exactly like a plain scalar column) and the enum name.
 */
export function typeLabel(f: Pick<SchemaField, "kind" | "enumName" | "isArray">): string {
  const base = f.enumName ? `enum ${f.enumName}` : f.kind;
  return f.isArray ? `${base}[]` : base;
}

/** A time-of-day column. It has kind DateTime like a date, but holds "10:30:00" and no date. */
export function isTimeColumn(f: Pick<SchemaField, "kind" | "dbType">): boolean {
  return f.kind === "DateTime" && /^time(tz)?(?![a-z])/i.test(f.dbType ?? "");
}

// FK column name → referenced model name.
export function fkColumnsOf(fields: SchemaField[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of fields) {
    if (f.isRelation && f.relationTo && f.relationFromFields?.length) {
      out.set(f.relationFromFields[0], f.relationTo);
    } else if (!f.isRelation && f.relationTo) {
      out.set(f.name, f.relationTo);
    }
  }
  return out;
}
