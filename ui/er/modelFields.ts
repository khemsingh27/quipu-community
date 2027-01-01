// Reads from a table model: its plain columns and its primary key.

import type { SchemaField, SchemaModel } from "./types";

export function scalarFields(model: SchemaModel): SchemaField[] {
  return model.fields.filter((f) => !f.isRelation && !f.isList);
}

/** Every column of the primary key: more than one for a composite key. */
export function pkColumnsOf(model: SchemaModel): string[] {
  return scalarFields(model).filter((f) => f.isId).map((f) => f.name);
}

/** The parent column a foreign key column points at. In a composite key the column with the same name is the best match. */
export function referencedColumn(parent: SchemaModel | undefined, column: string): string {
  if (parent?.hasCompositeId && pkColumnsOf(parent).includes(column)) return column;
  return pkFieldOf(parent) ?? "id";
}

export function pkFieldOf(model: SchemaModel | undefined): string | null {
  if (!model) return null;
  return model.pkField ?? scalarFields(model).find((f) => f.isId)?.name ?? null;
}
