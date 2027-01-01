// Quoting helpers for SQL identifiers (table and column names). MySQL quotes
// with backticks, Postgres and SQLite with double quotes. unquoteSqlIdentifier
// undoes either.

// Words that at least one of Postgres, MySQL and SQLite refuses as a bare name
// ("SELECT * FROM order"), or reads as something else ("FROM user" in Postgres
// is the login name). Quoting one of them where it isn't needed does no harm.
const RESERVED_WORDS = new Set(
  `accessible add all alter analyse analyze and any array as asc asensitive asymmetric authorization autoincrement
  before between bigint binary blob both by call cascade case change char character check collate collation column
  commit concurrently condition constraint continue convert create cross cube cume_dist current_catalog current_date
  current_role current_schema current_time current_timestamp current_user cursor database databases day_hour
  day_microsecond day_minute day_second dec decimal declare default deferrable delayed delete dense_rank desc describe
  deterministic distinct distinctrow div do double drop dual each else elseif empty enclosed end escape escaped except
  exists exit explain false fetch first_value float float4 float8 for force foreign freeze from full fulltext function
  generated get glob grant group grouping groups having high_priority hour_microsecond hour_minute hour_second if ignore
  ilike in index infile initially inner inout insensitive insert int int1 int2 int3 int4 int8 integer intersect interval
  into is isnull iterate join json_table key keys kill lag last_value lateral lead leading leave left like limit linear
  lines load localtime localtimestamp lock long longblob longtext loop low_priority manual match maxvalue mediumblob
  mediumint mediumtext middleint minute_microsecond minute_second mod modifies natural not notnull nth_value ntile null
  numeric of offset on only optimize option optionally or order out outer outfile over overlaps parallel partition
  percent_rank placing precision primary procedure purge qualify range rank read reads real recursive references regexp
  release rename repeat replace require resignal restrict return returning revoke right rlike row row_number rows schema
  schemas second_microsecond select sensitive separator session_user set show signal similar smallint some spatial
  specific sql sqlexception sqlstate sqlwarning ssl starting stored straight_join symmetric system system_user table
  tablesample terminated then tinyblob tinyint tinytext to trailing transaction trigger true undo union unique unlock
  unsigned update usage use user using utc_date utc_time utc_timestamp values varbinary varchar varcharacter variadic
  varying verbose virtual when where while window with write xor year_month zerofill`.split(/\s+/),
);

export function quoteSqlIdentifier(name: string, engine: string | null): string {
  return engine === "mysql" ? `\`${name.replace(/`/g, "``")}\`` : `"${name.replace(/"/g, '""')}"`;
}

/** The name as it can be typed in a query: quoted only when it has to be. */
export function sqlIdentifier(name: string, engine: string | null): string {
  // Postgres turns a bare name into lower case, so there a capital letter needs quotes too.
  const plain = engine === "mysql" || engine === "sqlite" ? /^[A-Za-z_][A-Za-z0-9_]*$/ : /^[a-z_][a-z0-9_]*$/;
  return plain.test(name) && !RESERVED_WORDS.has(name.toLowerCase()) ? name : quoteSqlIdentifier(name, engine);
}

export function unquoteSqlIdentifier(name: string): string {
  if (name.length > 1 && name.startsWith('"') && name.endsWith('"')) return name.slice(1, -1).replace(/""/g, '"');
  if (name.length > 1 && name.startsWith("`") && name.endsWith("`")) return name.slice(1, -1).replace(/``/g, "`");
  return name;
}

/** Regex source for one name in a query: "quoted", `quoted` or bare. Put it in a group and pass the match to unquoteSqlIdentifier. */
export const SQL_NAME = '"(?:[^"]|"")+"|`(?:[^`]|``)+`|[A-Za-z_][\\w$]*';

/** The tables named right after each FROM. */
export function tablesInFrom(sql: string): string[] {
  return [...sql.matchAll(new RegExp(`\\bfrom\\s+(${SQL_NAME})`, "gi"))].map((m) => unquoteSqlIdentifier(m[1]));
}

// A plain `SELECT ... FROM <table> ...` naming exactly one table is
// unambiguous. A join (`SELECT u.*, c.name FROM users u JOIN club c ...`) is
// deliberately excluded, and so are a CTE, a query with no FROM at all and a
// second FROM in a subquery: none of those points at one single table.
export function singleTableTarget(sql: string): string | null {
  const trimmed = sql.trim();
  if (!/^select\b/i.test(trimmed) || /\bjoin\b/i.test(trimmed)) return null;
  const tables = tablesInFrom(trimmed);
  return tables.length === 1 ? tables[0] : null;
}
