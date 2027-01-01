import type { SchemaField } from "../shared/schema";

// What the Schema Designer starts a column with, and what it sends for an
// edited one. No React here, so tests can load it.

export interface ColumnDraft {
  id: string;
  name: string;
  type: string;
  required: boolean;
  primaryKey: boolean;
  unique: boolean;
  defaultValue: string;
}

let draftCounter = 0;
function draftId(): string {
  draftCounter += 1;
  return `col_${Date.now().toString(36)}_${draftCounter.toString(36)}`;
}

export function newColumn(name = ""): ColumnDraft {
  return { id: draftId(), name, type: "text", required: false, primaryKey: false, unique: false, defaultValue: "" };
}

/**
 * "The current time" as a column default. SQLite has no now(), and MySQL wants
 * the same number of decimals as the column (its timestamps here are (3)).
 */
export function currentTimeDefault(engine: string | null): string {
  if (engine === "mysql") return "CURRENT_TIMESTAMP(3)";
  return engine === "sqlite" ? "CURRENT_TIMESTAMP" : "now()";
}

/** The two columns a new table starts with. MySQL can't use TEXT as a key, so the id is a varchar there. */
export function starterColumns(engine: string | null): ColumnDraft[] {
  return [
    { ...newColumn("id"), type: engine === "mysql" ? "varchar" : "text", required: true, primaryKey: true },
    { ...newColumn("createdAt"), type: "timestamptz", required: true, defaultValue: currentTimeDefault(engine) },
  ];
}

export function fieldType(f: SchemaField | undefined): string {
  if (!f) return "text";
  return f.dbType ?? (f.enumName ? f.enumName : f.kind.toLowerCase());
}

export interface ColumnChange {
  newName?: string;
  type?: string;
  nullable?: boolean;
  defaultValue?: string | null;
}

/**
 * Only the parts that differ from the column as it is now: SQLite can rename a
 * column but refuses the whole request when it also names a type or NOT NULL.
 * `defaultValue` is undefined while "Change default" is not ticked.
 */
export function columnChange(field: SchemaField, edited: { name: string; type: string; required: boolean; defaultValue?: string }): ColumnChange {
  const change: ColumnChange = {};
  const name = edited.name.trim();
  const type = edited.type.trim();
  if (name && name !== field.name) change.newName = name;
  if (type && type !== fieldType(field)) change.type = type;
  if (edited.required !== Boolean(field.isRequired)) change.nullable = !edited.required;
  if (edited.defaultValue !== undefined) change.defaultValue = edited.defaultValue.trim() || null;
  return change;
}
