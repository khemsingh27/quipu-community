import { StudioError } from "../../core/errors";
import type { EngineInfo, ModelSummary, SchemaField, SchemaModel } from "../../core/types";
import type { DialectTable } from "../types";
import { existingName } from "../dialects/shared";
import type { SqlDriverContext } from "./context";

export type Introspection = ReturnType<typeof createIntrospection>;

export function createIntrospection(ctx: SqlDriverContext) {
  const { exec, dialect, enricher } = ctx;

  // ── introspection → protocol schema ──────────────────────────────────────

  function fieldFromColumn(c: DialectTable["columns"][number]): SchemaField {
    // A domain column (Postgres CREATE DOMAIN) classifies by its underlying
    // builtin type (resolvedType, from the dialect's own introspection —
    // undefined for every ordinary column, and for MySQL/SQLite which have
    // no domain concept), while dbType keeps reporting the domain's own
    // name for display.
    //
    // A native SQL array column (Postgres reports these as e.g. "integer[]",
    // "text[]" via format_type — MySQL/SQLite never produce a "[]"-suffixed
    // dbType, so this check is a no-op for them). kindForDbType only knows
    // scalar element types, so the suffix has to come off before mapping —
    // left on, "integer[]" still contains "integer" and silently mapped to
    // scalar Int, which is what made array columns unsaveable (an array
    // value rendered as a JSON string, then rejected as "not a number").
    const rawType = (c.resolvedType ?? c.dbType).trim();
    const isArrayType = !c.enumValues && rawType.endsWith("[]");
    const elementType = isArrayType ? rawType.slice(0, -2) : rawType;
    const kind = c.enumValues ? "Enum" : dialect.kindForDbType(elementType);
    const uiEligible = kind !== "Json" && kind !== "Bytes";
    return {
      name: c.name,
      kind,
      dbType: c.dbType,
      defaultValue: c.defaultValue,
      enumName: c.enumValues ? c.dbType.replace(/"/g, "") : null,
      enumValues: c.enumValues ?? undefined,
      isId: c.isPrimary,
      isRequired: c.notNull || c.isPrimary,
      isList: false,
      isArray: isArrayType,
      isUnique: c.isUnique,
      hasDefaultValue: c.defaultValue !== null || c.isGenerated || c.isIdentity,
      isUpdatedAt: false,
      isRelation: false,
      relationTo: c.relationTo,
      relationFromFields: c.relationTo ? [c.name] : [],
      searchable: kind === "String" || kind === "Enum",
      filterable: uiEligible,
      sortable: uiEligible && !dialect.unsortable?.(c.resolvedType ?? c.dbType),
      // isGenerated (a computed/stored column) is the only thing that's
      // never writable. isIdentity (serial/AUTO_INCREMENT) stays editable
      // here — it's only locked in the UI's insert form (ui/table/Inspector.tsx),
      // since the database itself only restricts *inserting* an explicit
      // value, not updating one.
      editable: !c.isGenerated,
      isGenerated: c.isGenerated,
      isIdentity: c.isIdentity,
    };
  }

  async function tableExists(name: string): Promise<boolean> {
    const tables = await dialect.listTables(exec);
    return tables.includes(name);
  }

  async function liveSchema(model: string): Promise<SchemaModel> {
    const name = existingName(model, "Table name");
    if (!(await tableExists(name))) {
      throw new StudioError(404, `Unknown table: ${name}`, "TABLE_NOT_FOUND");
    }
    const table = await dialect.introspectTable(exec, name);
    return {
      name,
      pkField: table.pkColumns.length === 1 ? table.pkColumns[0] : null,
      hasCompositeId: table.pkColumns.length > 1,
      uniqueFieldSets: [],
      readOnly: enricher?.isReadOnly(name) ?? false,
      dbOnly: !(enricher?.hasModel(name) ?? false),
      fields: table.columns.map(fieldFromColumn),
      indexes: table.indexes,
    };
  }

  async function mergedSchema(model: string): Promise<SchemaModel> {
    const live = await liveSchema(model);
    return enricher?.hasModel(live.name) ? enricher.mergeSchema(live) : live;
  }

  function requireWritable(schema: SchemaModel): void {
    if (schema.readOnly) {
      throw new StudioError(403, `${schema.name} is read-only (internal bookkeeping)`, "MODEL_READ_ONLY");
    }
  }

  function requirePkField(schema: SchemaModel): SchemaField {
    const pk = schema.pkField ? schema.fields.find((f) => f.name === schema.pkField && !f.isRelation) : null;
    if (!pk) {
      throw new StudioError(
        501,
        `${schema.name} has a composite key — not supported by row edit/delete. Use the SQL console instead.`,
        "COMPOSITE_KEY_UNSUPPORTED",
      );
    }
    return pk;
  }

  return { tableExists, liveSchema, mergedSchema, requireWritable, requirePkField };
}

/** The schema-level driver methods: engine info, the model list and schemas. */
export function createSchemaMethods(ctx: SqlDriverContext, introspection: Introspection) {
  const { exec, dialect, enricher, qTable } = ctx;
  const { liveSchema, mergedSchema } = introspection;

  return {
    async engineInfo(): Promise<EngineInfo> {
      return { engine: dialect.engine, version: await dialect.serverVersion(exec) };
    },

    async listModels(): Promise<ModelSummary[]> {
      const tables = await dialect.listTables(exec);
      return Promise.all(
        tables.map(async (name): Promise<ModelSummary> => {
          let rowCount: number | null = null;
          try {
            const rows = (await exec.query(`SELECT COUNT(*) AS count FROM ${qTable(name)}`)) as { count: unknown }[];
            rowCount = Number(rows[0]?.count ?? 0);
          } catch {
            rowCount = null;
          }
          const base: ModelSummary = {
            name,
            rowCount,
            pkField: null,
            hasCompositeId: false,
            fieldCount: null,
            source: "database",
          };
          return { ...base, ...(enricher?.summarize(name) ?? {}) };
        }),
      );
    },

    getSchema: mergedSchema,

    async getAllSchemas(): Promise<SchemaModel[]> {
      const logical = enricher?.allLogicalModels() ?? [];
      const logicalNames = new Set(logical.map((m) => m.name));
      const tables = await dialect.listTables(exec);
      const dbOnly = await Promise.all(tables.filter((t) => !logicalNames.has(t)).map((t) => liveSchema(t)));
      return [...logical, ...dbOnly];
    },
  };
}
