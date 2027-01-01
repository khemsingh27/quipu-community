// Schema-aware SQL completion: table, column, alias, keyword, function and
// snippet options for the editor, plus the schema namespace handed to the SQL
// language. Pure functions, no React; everything is driven by the model list
// from /schema. The console and the per-table query panel both use it.

import { snippetCompletion, type Completion, type CompletionSource } from "@codemirror/autocomplete";
import type { SQLNamespace } from "@codemirror/lang-sql";
import { sqlTemplatesFor } from "./sqlTemplates";
import { RESERVED_ALIAS_WORDS, SQL_FUNCTIONS, SQL_KEYWORDS } from "./sqlKeywords";
import { SQL_NAME, sqlIdentifier, tablesInFrom, unquoteSqlIdentifier } from "./sqlIdentifiers";
import type { AllSchemaField, AllSchemaModel } from "./schemaTypes";

function findModel(models: AllSchemaModel[], name: string): AllSchemaModel | undefined {
  const clean = unquoteSqlIdentifier(name);
  return models.find((m) => m.name === clean) ?? models.find((m) => m.name.toLowerCase() === clean.toLowerCase());
}

function nonRelationFields(model: AllSchemaModel | undefined): AllSchemaField[] {
  return model?.fields.filter((field) => !field.isRelation) ?? [];
}

function collectAliases(sqlText: string, models: AllSchemaModel[]): Map<string, AllSchemaModel> {
  const aliases = new Map<string, AllSchemaModel>();
  const pattern = new RegExp(`\\b(?:FROM|JOIN)\\s+(${SQL_NAME})(?:\\s+(?:AS\\s+)?([A-Za-z_][\\w$]*))?`, "gi");
  for (const match of sqlText.matchAll(pattern)) {
    const alias = match[2];
    const model = findModel(models, match[1]);
    if (!model || !alias || RESERVED_ALIAS_WORDS.has(alias.toUpperCase())) continue;
    aliases.set(alias, model);
  }
  return aliases;
}

function recentFromModel(sqlText: string, models: AllSchemaModel[]): AllSchemaModel | undefined {
  const last = tablesInFrom(sqlText).at(-1);
  return last === undefined ? undefined : findModel(models, last);
}

function sqlCompletionMode(before: string): "table" | "column" | "general" {
  const tail = before.slice(-320);
  if (
    /(?:\bFROM|\bJOIN|\bUPDATE|\bINTO|\bDESCRIBE|\bTRUNCATE\s+TABLE|\bALTER\s+TABLE|\bDROP\s+TABLE|\bCREATE\s+INDEX\s+\S+\s+ON)\s+(?:["`]?[A-Za-z_][\w$]*["`]?)?$/i.test(
      tail,
    )
  ) {
    return "table";
  }
  if (/(?:\bSELECT|\bWHERE|\bON|\bHAVING|\bSET|\bORDER\s+BY|\bGROUP\s+BY)\s+[\s\S]*$/i.test(tail)) return "column";
  return "general";
}

function columnDetail(field: AllSchemaField, modelName?: string): string {
  const badges = [field.isArray ? `${field.kind}[]` : field.kind];
  if (field.isId) badges.push("PK");
  if (field.isUnique) badges.push("unique");
  if (modelName) badges.push(modelName);
  return badges.join(" ");
}

function columnCompletions(model: AllSchemaModel | undefined, boost: number, engine: string | null): Completion[] {
  return nonRelationFields(model).map((field) => ({
    label: field.name,
    apply: sqlIdentifier(field.name, engine),
    detail: columnDetail(field, model?.name),
    info: field.enumName ? `Enum: ${field.enumName}` : undefined,
    type: field.isId ? "constant property" : "property",
    boost,
    section: "Columns",
  }));
}

export function buildSqlNamespace(models: AllSchemaModel[]): SQLNamespace {
  const namespace: Record<string, readonly Completion[]> = {};
  for (const model of models) {
    namespace[model.name] = nonRelationFields(model).map((field) => ({
      label: field.name,
      detail: field.kind,
      type: "property",
    }));
  }
  return namespace;
}

function sqlFunctionSnippet(fn: (typeof SQL_FUNCTIONS)[number]): string {
  switch (fn) {
    case "COUNT":
      return "COUNT(${1:*})";
    case "COALESCE":
      return "COALESCE(${1:value}, ${2:fallback})";
    case "NOW":
      return "NOW()";
    case "DATE_TRUNC":
      return "DATE_TRUNC('${1:day}', ${2:timestamp_column})";
    case "EXTRACT":
      return "EXTRACT(${1:day} FROM ${2:timestamp_column})";
    case "CAST":
      return "CAST(${1:value} AS ${2:TEXT})";
    case "COUNT DISTINCT":
      return "COUNT(DISTINCT ${1:column_name})";
    default:
      return `${fn}(\${1:column_name})`;
  }
}

/**
 * `preferredTable` biases completions toward one table — the per-table query
 * panel is scoped to the table it's docked under, so that table's columns
 * should rank above every other table's even before a FROM clause exists.
 * Omitted (the main console) keeps the original, table-neutral ranking.
 * `engine` decides how names are quoted and which snippets are offered.
 */
export function createSqlCompletionSource(models: AllSchemaModel[], engine: string | null, preferredTable?: string): CompletionSource {
  const preferredModel = preferredTable ? findModel(models, preferredTable) : undefined;
  const tableOptions: Completion[] = models.map((model) => ({
    label: model.name,
    apply: sqlIdentifier(model.name, engine),
    detail: model.dbOnly ? "table" : "model",
    info: `${nonRelationFields(model).length} columns`,
    type: "class",
    boost: model === preferredModel ? 75 : 65,
    section: "Tables",
  }));
  const keywordOptions: Completion[] = SQL_KEYWORDS.map((keyword) => ({
    label: keyword,
    detail: "keyword",
    type: "keyword",
    boost: 20,
    section: "Keywords",
  }));
  const functionOptions: Completion[] = SQL_FUNCTIONS.map((fn) =>
    snippetCompletion(sqlFunctionSnippet(fn), {
      label: fn === "COUNT DISTINCT" ? "COUNT(DISTINCT)" : `${fn}()`,
      detail: "function",
      type: "function",
      boost: 35,
      section: "Functions",
    }),
  );
  const templateOptions: Completion[] = sqlTemplatesFor(engine).map((template) =>
    snippetCompletion(template.snippet, {
      label: template.title,
      detail: `${template.category} template`,
      info: template.description,
      type: "text",
      boost: 8,
      section: "Snippets",
    }),
  );

  return (context) => {
    const before = context.state.sliceDoc(0, context.pos);
    const word = context.matchBefore(/[A-Za-z_][\w$]*$/);
    const dotMatch = new RegExp(`(${SQL_NAME})\\.$`).exec(before.slice(-160));
    if (dotMatch) {
      const qualifier = unquoteSqlIdentifier(dotMatch[1]);
      const aliases = collectAliases(before, models);
      const qualifiedModel = aliases.get(qualifier) ?? findModel(models, qualifier);
      return {
        from: context.pos,
        options: columnCompletions(qualifiedModel, 95, engine),
        validFor: /^[A-Za-z_][\w$]*$/,
      };
    }

    const mode = sqlCompletionMode(before);
    if (!context.explicit && !word && mode !== "table") return null;
    const activeModel = recentFromModel(before, models) ?? preferredModel;
    const aliases = collectAliases(before, models);
    const aliasOptions: Completion[] = [...aliases.keys()].map((alias) => ({
      label: alias,
      apply: alias,
      detail: `alias for ${aliases.get(alias)?.name}`,
      type: "variable",
      boost: 50,
      section: "Aliases",
    }));
    const options =
      mode === "table"
        ? [
            ...tableOptions.map((option) => ({ ...option, boost: option.boost === 75 ? 99 : 95 })),
            { label: "public", detail: "schema", type: "namespace", boost: 30, section: "Schemas" },
          ]
        : mode === "column"
          ? [
              ...columnCompletions(activeModel, 82, engine),
              ...aliasOptions,
              ...functionOptions,
              ...keywordOptions,
              ...tableOptions.map((option) => ({ ...option, boost: 5 })),
            ]
          : [...keywordOptions, ...functionOptions, ...tableOptions, ...columnCompletions(activeModel, 35, engine), ...aliasOptions, ...templateOptions];

    return {
      from: word?.from ?? context.pos,
      options,
      validFor: /^[A-Za-z_][\w$]*$/,
    };
  };
}
