export type SqlTemplateCategory =
  | "Basic Queries"
  | "Filtering"
  | "Aggregations"
  | "Joins"
  | "Data Modification"
  | "Table Operations"
  | "Indexes"
  | "Common Database Utilities"
  | "Foreign Keys"
  | "Constraints";

export interface SqlTemplate {
  id: string;
  category: SqlTemplateCategory;
  title: string;
  description: string;
  snippet: string;
  tags?: string[];
}

export const SQL_TEMPLATE_CATEGORIES: SqlTemplateCategory[] = [
  "Basic Queries",
  "Filtering",
  "Aggregations",
  "Joins",
  "Data Modification",
  "Table Operations",
  "Indexes",
  "Common Database Utilities",
  "Foreign Keys",
  "Constraints",
];

export const SQL_TEMPLATES: SqlTemplate[] = [
  {
    id: "select-all",
    category: "Basic Queries",
    title: "SELECT *",
    description: "Read every column from a table with a safe row cap.",
    snippet: 'SELECT *\nFROM "${1:table_name}"\nLIMIT ${2:20};',
  },
  {
    id: "select-columns",
    category: "Basic Queries",
    title: "SELECT specific columns",
    description: "Read only the columns needed by the result set.",
    snippet: 'SELECT ${1:column_name}, ${2:another_column}\nFROM "${3:table_name}";',
  },
  {
    id: "where",
    category: "Basic Queries",
    title: "WHERE",
    description: "Filter rows by a condition.",
    snippet: 'SELECT *\nFROM "${1:table_name}"\nWHERE ${2:column_name} = ${3:value};',
  },
  {
    id: "order-by",
    category: "Basic Queries",
    title: "ORDER BY",
    description: "Sort rows by one or more columns.",
    snippet: 'SELECT *\nFROM "${1:table_name}"\nORDER BY ${2:column_name} ${3:DESC};',
  },
  {
    id: "limit",
    category: "Basic Queries",
    title: "LIMIT",
    description: "Limit the number of rows returned.",
    snippet: 'SELECT *\nFROM "${1:table_name}"\nLIMIT ${2:20}\nOFFSET ${3:0};',
  },
  {
    id: "distinct",
    category: "Basic Queries",
    title: "DISTINCT",
    description: "Return unique values for selected columns.",
    snippet: 'SELECT DISTINCT ${1:column_name}\nFROM "${2:table_name}";',
  },
  {
    id: "like",
    category: "Filtering",
    title: "LIKE",
    description: "Match text using a wildcard pattern.",
    snippet: 'SELECT *\nFROM "${1:table_name}"\nWHERE ${2:column_name} LIKE ${3:\'%term%\'};',
  },
  {
    id: "in",
    category: "Filtering",
    title: "IN",
    description: "Match a value against a list.",
    snippet: 'SELECT *\nFROM "${1:table_name}"\nWHERE ${2:column_name} IN (${3:value_1}, ${4:value_2});',
  },
  {
    id: "between",
    category: "Filtering",
    title: "BETWEEN",
    description: "Filter values inside an inclusive range.",
    snippet: 'SELECT *\nFROM "${1:table_name}"\nWHERE ${2:column_name} BETWEEN ${3:start_value} AND ${4:end_value};',
  },
  {
    id: "is-null",
    category: "Filtering",
    title: "IS NULL",
    description: "Find rows where a value is missing.",
    snippet: 'SELECT *\nFROM "${1:table_name}"\nWHERE ${2:column_name} IS NULL;',
  },
  {
    id: "exists",
    category: "Filtering",
    title: "EXISTS",
    description: "Filter rows when a related query returns at least one row.",
    snippet:
      'SELECT *\nFROM "${1:table_name}" t\nWHERE EXISTS (\n  SELECT 1\n  FROM "${2:related_table}" r\n  WHERE r.${3:foreign_key} = t.${4:id}\n);',
  },
  {
    id: "count",
    category: "Aggregations",
    title: "COUNT",
    description: "Count matching rows.",
    snippet: 'SELECT COUNT(*) AS ${1:total_count}\nFROM "${2:table_name}";',
  },
  {
    id: "sum",
    category: "Aggregations",
    title: "SUM",
    description: "Add numeric values across rows.",
    snippet: 'SELECT SUM(${1:amount_column}) AS ${2:total_amount}\nFROM "${3:table_name}";',
  },
  {
    id: "avg",
    category: "Aggregations",
    title: "AVG",
    description: "Calculate an average value.",
    snippet: 'SELECT AVG(${1:numeric_column}) AS ${2:average_value}\nFROM "${3:table_name}";',
  },
  {
    id: "min",
    category: "Aggregations",
    title: "MIN",
    description: "Find the smallest value.",
    snippet: 'SELECT MIN(${1:column_name}) AS ${2:min_value}\nFROM "${3:table_name}";',
  },
  {
    id: "max",
    category: "Aggregations",
    title: "MAX",
    description: "Find the largest value.",
    snippet: 'SELECT MAX(${1:column_name}) AS ${2:max_value}\nFROM "${3:table_name}";',
  },
  {
    id: "group-by",
    category: "Aggregations",
    title: "GROUP BY",
    description: "Group rows and aggregate each group.",
    snippet:
      'SELECT ${1:group_column}, COUNT(*) AS ${2:total_count}\nFROM "${3:table_name}"\nGROUP BY ${1:group_column}\nORDER BY ${2:total_count} DESC;',
  },
  {
    id: "having",
    category: "Aggregations",
    title: "HAVING",
    description: "Filter aggregated groups.",
    snippet:
      'SELECT ${1:group_column}, COUNT(*) AS ${2:total_count}\nFROM "${3:table_name}"\nGROUP BY ${1:group_column}\nHAVING COUNT(*) > ${4:1};',
  },
  {
    id: "inner-join",
    category: "Joins",
    title: "INNER JOIN",
    description: "Return rows that match in both tables.",
    snippet:
      'SELECT a.*, b.*\nFROM "${1:left_table}" a\nINNER JOIN "${2:right_table}" b ON b.${3:id} = a.${4:right_table_id};',
  },
  {
    id: "left-join",
    category: "Joins",
    title: "LEFT JOIN",
    description: "Return all left rows and matching right rows.",
    snippet:
      'SELECT a.*, b.*\nFROM "${1:left_table}" a\nLEFT JOIN "${2:right_table}" b ON b.${3:id} = a.${4:right_table_id};',
  },
  {
    id: "right-join",
    category: "Joins",
    title: "RIGHT JOIN",
    description: "Return all right rows and matching left rows.",
    snippet:
      'SELECT a.*, b.*\nFROM "${1:left_table}" a\nRIGHT JOIN "${2:right_table}" b ON b.${3:id} = a.${4:right_table_id};',
  },
  {
    id: "full-outer-join",
    category: "Joins",
    title: "FULL OUTER JOIN",
    description: "Return matching and unmatched rows from both tables.",
    snippet:
      'SELECT a.*, b.*\nFROM "${1:left_table}" a\nFULL OUTER JOIN "${2:right_table}" b ON b.${3:id} = a.${4:right_table_id};',
  },
  {
    id: "self-join",
    category: "Joins",
    title: "SELF JOIN",
    description: "Join a table to itself using aliases.",
    snippet:
      'SELECT child.*, parent.*\nFROM "${1:table_name}" child\nLEFT JOIN "${1:table_name}" parent ON parent.${2:id} = child.${3:parent_id};',
  },
  {
    id: "cross-join",
    category: "Joins",
    title: "CROSS JOIN",
    description: "Return every combination of rows from two tables.",
    snippet: 'SELECT a.*, b.*\nFROM "${1:left_table}" a\nCROSS JOIN "${2:right_table}" b;',
  },
  {
    id: "insert",
    category: "Data Modification",
    title: "INSERT",
    description: "Create a new row.",
    snippet:
      'INSERT INTO "${1:table_name}" (${2:column_name}, ${3:another_column})\nVALUES (${4:value_1}, ${5:value_2})\nRETURNING *;',
  },
  {
    id: "update",
    category: "Data Modification",
    title: "UPDATE",
    description: "Modify rows that match a condition.",
    snippet:
      'UPDATE "${1:table_name}"\nSET ${2:column_name} = ${3:new_value}\nWHERE ${4:id} = ${5:value}\nRETURNING *;',
  },
  {
    id: "delete",
    category: "Data Modification",
    title: "DELETE",
    description: "Delete rows that match a condition.",
    snippet: 'DELETE FROM "${1:table_name}"\nWHERE ${2:id} = ${3:value};',
  },
  {
    id: "create-table",
    category: "Table Operations",
    title: "CREATE TABLE",
    description: "Create a table with common audit columns.",
    snippet:
      'CREATE TABLE "${1:table_name}" (\n  id TEXT PRIMARY KEY,\n  ${2:name} TEXT NOT NULL,\n  "createdAt" TIMESTAMP NOT NULL DEFAULT NOW(),\n  "updatedAt" TIMESTAMP NOT NULL DEFAULT NOW()\n);',
  },
  {
    id: "alter-table-add-column",
    category: "Table Operations",
    title: "ALTER TABLE",
    description: "Add a column to an existing table.",
    snippet: 'ALTER TABLE "${1:table_name}"\nADD COLUMN ${2:column_name} ${3:TEXT};',
  },
  {
    id: "drop-table",
    category: "Table Operations",
    title: "DROP TABLE",
    description: "Remove a table from the database.",
    snippet: 'DROP TABLE IF EXISTS "${1:table_name}";',
  },
  {
    id: "truncate-table",
    category: "Table Operations",
    title: "TRUNCATE TABLE",
    description: "Delete all rows while keeping the table structure.",
    snippet: 'TRUNCATE TABLE "${1:table_name}" RESTART IDENTITY CASCADE;',
  },
  {
    id: "create-index",
    category: "Indexes",
    title: "CREATE INDEX",
    description: "Add an index for faster filtering or sorting.",
    snippet: 'CREATE INDEX ${1:index_name}\nON "${2:table_name}" (${3:column_name});',
  },
  {
    id: "drop-index",
    category: "Indexes",
    title: "DROP INDEX",
    description: "Remove an index by name.",
    snippet: "DROP INDEX IF EXISTS ${1:index_name};",
  },
  {
    id: "show-tables",
    category: "Common Database Utilities",
    title: "Show Tables",
    description: "List all tables.",
    snippet:
      "SELECT table_name\nFROM information_schema.tables\nWHERE table_schema = 'public'\nORDER BY table_name;",
  },
  {
    id: "describe-table",
    category: "Common Database Utilities",
    title: "Describe Table",
    description: "Inspect columns, defaults, and nullable flags.",
    snippet:
      "SELECT column_name, data_type, is_nullable, column_default\nFROM information_schema.columns\nWHERE table_schema = 'public'\n  AND table_name = '${1:table_name}'\nORDER BY ordinal_position;",
  },
  {
    id: "show-indexes",
    category: "Common Database Utilities",
    title: "Show Indexes",
    description: "List indexes for a table.",
    snippet:
      "SELECT indexname, indexdef\nFROM pg_indexes\nWHERE schemaname = 'public'\n  AND tablename = '${1:table_name}'\nORDER BY indexname;",
  },
  {
    id: "list-foreign-keys",
    category: "Foreign Keys",
    title: "List foreign keys",
    description: "Show foreign key relationships for one table.",
    snippet:
      "SELECT\n  tc.constraint_name,\n  kcu.column_name,\n  ccu.table_name AS foreign_table_name,\n  ccu.column_name AS foreign_column_name\nFROM information_schema.table_constraints tc\nJOIN information_schema.key_column_usage kcu\n  ON tc.constraint_name = kcu.constraint_name\nJOIN information_schema.constraint_column_usage ccu\n  ON ccu.constraint_name = tc.constraint_name\nWHERE tc.constraint_type = 'FOREIGN KEY'\n  AND tc.table_name = '${1:table_name}';",
  },
  {
    id: "add-foreign-key",
    category: "Foreign Keys",
    title: "Add foreign key",
    description: "Create a foreign key relationship between tables.",
    snippet:
      'ALTER TABLE "${1:table_name}"\nADD CONSTRAINT ${2:constraint_name}\nFOREIGN KEY (${3:column_name})\nREFERENCES "${4:referenced_table}" (${5:id});',
  },
  {
    id: "drop-foreign-key",
    category: "Foreign Keys",
    title: "Drop foreign key",
    description: "Remove a foreign key constraint.",
    snippet: 'ALTER TABLE "${1:table_name}"\nDROP CONSTRAINT IF EXISTS ${2:constraint_name};',
  },
  {
    id: "list-constraints",
    category: "Constraints",
    title: "List constraints",
    description: "Inspect constraints for a table.",
    snippet:
      "SELECT constraint_name, constraint_type\nFROM information_schema.table_constraints\nWHERE table_schema = 'public'\n  AND table_name = '${1:table_name}'\nORDER BY constraint_type, constraint_name;",
  },
  {
    id: "unique-constraint",
    category: "Constraints",
    title: "UNIQUE constraint",
    description: "Ensure column values are unique.",
    snippet: 'ALTER TABLE "${1:table_name}"\nADD CONSTRAINT ${2:constraint_name} UNIQUE (${3:column_name});',
  },
  {
    id: "check-constraint",
    category: "Constraints",
    title: "CHECK constraint",
    description: "Require values to match a boolean expression.",
    snippet:
      'ALTER TABLE "${1:table_name}"\nADD CONSTRAINT ${2:constraint_name} CHECK (${3:column_name} ${4:>} ${5:0});',
  },
  {
    id: "not-null",
    category: "Constraints",
    title: "NOT NULL",
    description: "Require a column to always have a value.",
    snippet: 'ALTER TABLE "${1:table_name}"\nALTER COLUMN ${2:column_name} SET NOT NULL;',
  },
  {
    id: "drop-constraint",
    category: "Constraints",
    title: "Drop constraint",
    description: "Remove a named table constraint.",
    snippet: 'ALTER TABLE "${1:table_name}"\nDROP CONSTRAINT IF EXISTS ${2:constraint_name};',
  },
];

// SQL_TEMPLATES is written for Postgres. These are the texts that don't run on
// the other two; null means the engine has no such statement, so the template
// is not offered there.
const MYSQL_TEXT: Record<string, string | null> = {
  "full-outer-join": null,
  insert:
    "INSERT INTO `${1:table_name}` (${2:column_name}, ${3:another_column})\nVALUES (${4:value_1}, ${5:value_2});",
  update: "UPDATE `${1:table_name}`\nSET ${2:column_name} = ${3:new_value}\nWHERE ${4:id} = ${5:value};",
  "create-table":
    "CREATE TABLE `${1:table_name}` (\n  id VARCHAR(36) PRIMARY KEY,\n  ${2:name} TEXT NOT NULL,\n  createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,\n  updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP\n);",
  "truncate-table": "TRUNCATE TABLE `${1:table_name}`;",
  "drop-index": "DROP INDEX ${1:index_name} ON `${2:table_name}`;",
  "show-tables":
    "SELECT table_name\nFROM information_schema.tables\nWHERE table_schema = DATABASE()\nORDER BY table_name;",
  "describe-table":
    "SELECT column_name, column_type, is_nullable, column_default\nFROM information_schema.columns\nWHERE table_schema = DATABASE()\n  AND table_name = '${1:table_name}'\nORDER BY ordinal_position;",
  "show-indexes":
    "SELECT index_name, seq_in_index, column_name, non_unique\nFROM information_schema.statistics\nWHERE table_schema = DATABASE()\n  AND table_name = '${1:table_name}'\nORDER BY index_name, seq_in_index;",
  "list-foreign-keys":
    "SELECT constraint_name, column_name, referenced_table_name, referenced_column_name\nFROM information_schema.key_column_usage\nWHERE table_schema = DATABASE()\n  AND table_name = '${1:table_name}'\n  AND referenced_table_name IS NOT NULL;",
  "drop-foreign-key": "ALTER TABLE `${1:table_name}`\nDROP FOREIGN KEY ${2:constraint_name};",
  "list-constraints":
    "SELECT constraint_name, constraint_type\nFROM information_schema.table_constraints\nWHERE table_schema = DATABASE()\n  AND table_name = '${1:table_name}'\nORDER BY constraint_type, constraint_name;",
  "not-null": "ALTER TABLE `${1:table_name}`\nMODIFY ${2:column_name} ${3:VARCHAR(255)} NOT NULL;",
  "drop-constraint": "ALTER TABLE `${1:table_name}`\nDROP CONSTRAINT ${2:constraint_name};",
};

const SQLITE_TEXT: Record<string, string | null> = {
  "create-table":
    'CREATE TABLE "${1:table_name}" (\n  id TEXT PRIMARY KEY,\n  ${2:name} TEXT NOT NULL,\n  "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,\n  "updatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP\n);',
  "truncate-table": null,
  "show-tables": "SELECT name\nFROM sqlite_master\nWHERE type = 'table'\n  AND name NOT LIKE 'sqlite_%'\nORDER BY name;",
  "describe-table": "SELECT name, type, \"notnull\", dflt_value, pk\nFROM pragma_table_info('${1:table_name}');",
  "show-indexes": "SELECT name, sql\nFROM sqlite_master\nWHERE type = 'index'\n  AND tbl_name = '${1:table_name}'\nORDER BY name;",
  "list-foreign-keys":
    "SELECT \"from\" AS column_name, \"table\" AS foreign_table_name, \"to\" AS foreign_column_name\nFROM pragma_foreign_key_list('${1:table_name}');",
  "add-foreign-key": null,
  "drop-foreign-key": null,
  "list-constraints": null,
  "unique-constraint": 'CREATE UNIQUE INDEX ${2:index_name}\nON "${1:table_name}" (${3:column_name});',
  "check-constraint": null,
  "not-null": null,
  "drop-constraint": null,
};

/** The templates that run on this engine, with names quoted its way. */
export function sqlTemplatesFor(engine: string | null): SqlTemplate[] {
  if (engine !== "mysql" && engine !== "sqlite") return SQL_TEMPLATES;
  const own = engine === "mysql" ? MYSQL_TEXT : SQLITE_TEXT;
  return SQL_TEMPLATES.flatMap((template) => {
    const text = own[template.id];
    if (text === null) return [];
    const snippet = text ?? (engine === "mysql" ? template.snippet.replace(/"([^"]*)"/g, "`$1`") : template.snippet);
    return [{ ...template, snippet }];
  });
}

export function sqlTemplatePreview(snippetText: string): string {
  return snippetText
    .replace(/\$\{\d+:([^}]+)\}/g, "$1")
    .replace(/\$\{([^}:]+)\}/g, "$1")
    .replace(/\$\{\d+\}/g, "")
    .replace(/\$\{\}/g, "");
}
