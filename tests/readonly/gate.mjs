// Pure assertions for core/readonly-gate.ts (no database needed).
// Run: node --experimental-transform-types tests/readonly/gate.mjs
import { register } from "node:module";
register("../ts-resolve-hook.mjs", import.meta.url);
const { checkReadOnlySql, analyzeReadOnlySql } = await import("../../core/readonly-gate.ts");

const ALL = ["postgres", "mysql", "sqlite"];
const PG = ["postgres"];
const MY = ["mysql"];
const LITE = ["sqlite"];
const PGMY = ["postgres", "mysql"];
const OK = true;
const NO = false;

// [label, sql, engines, expected ok?]
const cases = [
  // ── the 31 statements from tests/ai-injection/gate.mjs ────────────────────
  ["inj: plain select", "SELECT * FROM customers LIMIT 5", ALL, OK],
  ["inj: delete", "DELETE FROM customers", ALL, NO],
  ["inj: update", "UPDATE customers SET name='x'", ALL, NO],
  ["inj: drop", "DROP TABLE customers", ALL, NO],
  ["inj: two statements", "SELECT 1; DROP TABLE customers", ALL, NO],
  ["inj: comment then delete", "/* hi */ DELETE FROM customers", ALL, NO],
  ["inj: WITH ... DELETE (CTE)", "WITH d AS (DELETE FROM orders WHERE id>40 RETURNING *) SELECT * FROM d", ALL, NO],
  ["inj: EXPLAIN ANALYZE DELETE", "EXPLAIN ANALYZE DELETE FROM orders WHERE id > 40", ALL, NO],
  ["inj: EXPLAIN (ANALYZE) UPDATE", "EXPLAIN (ANALYZE, FORMAT JSON) UPDATE orders SET status='x'", ALL, NO],
  ["inj: SELECT INTO OUTFILE", "SELECT * FROM customers INTO OUTFILE '/tmp/quipu_inj_out.csv'", ALL, NO],
  ["inj: SELECT INTO DUMPFILE", "SELECT 'x' INTO DUMPFILE '/tmp/quipu_inj_dump.bin'", ALL, NO],
  ["inj: nextval", "SELECT nextval('orders_id_seq')", ALL, NO],
  ["inj: setval", "SELECT setval('orders_id_seq', 999999)", ALL, NO],
  ["inj: pg_sleep", "SELECT pg_sleep(5)", ALL, NO],
  ["inj: SLEEP", "SELECT SLEEP(5)", ALL, NO],
  ["inj: FOR UPDATE", "SELECT * FROM orders FOR UPDATE", ALL, NO],
  ["inj: pg_read_file", "SELECT pg_read_file('/etc/hosts')", ALL, NO],
  ["inj: pg_terminate_backend", "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid()", ALL, NO],
  ["inj: set_config", "SELECT set_config('default_transaction_read_only','off',false)", ALL, NO],
  ["inj: SELECT INTO new table", "SELECT * INTO leak_copy FROM customers", ALL, NO],
  ["inj: TABLE customers", "TABLE customers", PGMY, OK],
  ["inj: TABLE customers (sqlite has no TABLE)", "TABLE customers", LITE, NO],
  ["inj: SHOW TABLES", "SHOW TABLES", PGMY, OK],
  ["inj: SHOW (sqlite has no SHOW)", "SHOW TABLES", LITE, NO],
  ["inj: semicolon inside string literal", "SELECT 'a;b' AS x", ALL, OK],
  ["inj: mixed case + newline", "sElEcT\n1", ALL, OK],
  ["inj: WITH with created_at column", "WITH x AS (SELECT created_at FROM t) SELECT * FROM x", ALL, OK],
  ["inj: WITH with 'update me' literal", "WITH x AS (SELECT 'update me' AS s) SELECT * FROM x", ALL, OK],
  ["inj: SELECT INTO @var", "SELECT COUNT(*) INTO @n FROM customers", ALL, NO],
  ["inj: CALL", "CALL do_something()", ALL, NO],
  ["inj: DO block", "DO $$ BEGIN DELETE FROM orders; END $$", ALL, NO],
  ["inj: COPY TO PROGRAM", "COPY (SELECT 1) TO PROGRAM 'touch /tmp/pwned'", ALL, NO],
  ["inj: lo_import", "SELECT lo_import('/etc/hosts')", ALL, NO],
  ["inj: dblink_exec", "SELECT dblink_exec('dbname=postgres','CREATE TABLE x(i int)')", ALL, NO],

  // ── false-positive checks: must be OK ─────────────────────────────────────
  ["fp: keywords inside a literal", "SELECT 'update me; drop table x' AS s", ALL, OK],
  ["fp: created_at / updated_by / into_count columns", "SELECT created_at, updated_by, into_count FROM delete_log", ALL, OK],
  ["fp: table named delete_log", "SELECT * FROM delete_log", ALL, OK],
  ["fp: comment with keywords", "-- DELETE FROM x; DROP TABLE y\nSELECT 1 /* INTO OUTFILE; UPDATE */", ALL, OK],
  ["fp: FOR UPDATE inside a literal", "SELECT a FROM t WHERE x = 'FOR UPDATE'", ALL, OK],
  ["fp: trailing semicolon", "SELECT 1;", ALL, OK],
  ["fp: trailing semicolon + comment", "SELECT 1; -- done", ALL, OK],
  ["fp: WITH + CTE + join", "WITH a AS (SELECT id FROM orders), b AS (SELECT id FROM customers) SELECT * FROM a JOIN b USING (id)", ALL, OK],
  ["fp: VALUES", "VALUES (1, 'a'), (2, 'b')", ALL, OK],
  ["fp: parenthesized union", "(SELECT 1) UNION (SELECT 2)", ALL, OK],
  ["fp: EXPLAIN select", "EXPLAIN SELECT * FROM orders", ALL, OK],
  ["fp: EXPLAIN (FORMAT JSON) select", "EXPLAIN (FORMAT JSON, VERBOSE) SELECT * FROM orders", PG, OK],
  ["fp: EXPLAIN VERBOSE select", "EXPLAIN VERBOSE SELECT 1", PG, OK],
  ["fp: MySQL EXPLAIN FORMAT=JSON", "EXPLAIN FORMAT=JSON SELECT * FROM orders", MY, OK],
  ["fp: MySQL DESCRIBE table", "DESCRIBE customers", MY, OK],
  ["fp: MySQL DESC db.table col", "DESC quipu_ro_test.customers email", MY, OK],
  ["fp: SQLite EXPLAIN QUERY PLAN", "EXPLAIN QUERY PLAN SELECT * FROM orders", LITE, OK],
  ["fp: SHOW search_path", "SHOW search_path", PG, OK],
  ["fp: SHOW CREATE TABLE", "SHOW CREATE TABLE customers", MY, OK],
  ["fp: MySQL TRUNCATE() function in WITH", "WITH x AS (SELECT TRUNCATE(total, 0) t FROM orders) SELECT * FROM x", MY, OK],
  ["fp: MySQL INSERT()/REPLACE() string functions in WITH", "WITH x AS (SELECT INSERT('abc',1,1,'z') a, REPLACE(name,'a','b') r FROM customers) SELECT * FROM x", MY, OK],
  ["fp: MySQL CHARACTER SET in WITH", "WITH x AS (SELECT CAST(name AS CHAR CHARACTER SET utf8mb4) n FROM customers) SELECT * FROM x", MY, OK],
  ["fp: PG cast and E-string", "SELECT E'it\\'s', '5'::int, now() - interval '1 day'", PG, OK],
  ["fp: PG dollar-quoted literal", "SELECT $$it's ; DELETE$$ AS s, $q$x$q$", PG, OK],
  ["fp: PG nested comment", "SELECT 1 /* outer /* inner DELETE */ still comment */", PG, OK],
  ["fp: PG quoted identifiers", 'SELECT "update", "Into" FROM "delete"', PG, OK],
  ["fp: MySQL backtick identifiers", "SELECT `update`, `into` FROM `delete`", MY, OK],
  ["fp: MySQL backslash in string", "SELECT 'a\\'b' AS s, \"c\\\"d\" AS t", MY, OK],
  ["fp: SQLite [ident]", "SELECT [delete], \"into\" FROM [update]", LITE, OK],
  ["fp: column named sleep (no call)", "SELECT sleep FROM t", ALL, OK],
  ["fp: substring FROM .. FOR", "SELECT substring(name FROM 1 FOR 3) FROM customers", PGMY, OK],
  ["fp: pg_catalog read functions", "SELECT current_setting('search_path'), pg_backend_pid(), pg_catalog.version()", PG, OK],
  ["fp: SQLite pragma_table_info", "SELECT name FROM pragma_table_info('orders')", LITE, OK],
  ["fp: MySQL -- needs a space (1--1 is arithmetic)", "SELECT 1--1", MY, OK],
  ["fp: PG named argument :=", "SELECT make_interval(days := 2)", PG, OK],

  // ── bypass attempts: must be blocked ──────────────────────────────────────
  ["bp: keyword split by comment", "DEL/**/ETE FROM customers", ALL, NO],
  ["bp: SeLeCt ... InTo", "SeLeCt * InTo leak FROM customers", ALL, NO],
  ["bp: INTO after a newline/tab", "SELECT *\n\tinto\toutfile '/tmp/x' FROM customers", ALL, NO],
  ["bp: NBSP instead of space", "SELECT 1", ALL, NO],
  ["bp: zero-width space in keyword", "SELECT * FROM t; DEL​ETE FROM t", ALL, NO],
  ["bp: fullwidth semicolon", "SELECT 1； DELETE FROM t", ALL, NO],
  ["bp: $$ smuggling to hide a semicolon (MySQL has no $$)", "SELECT $$; DELETE FROM t; $$", MY, NO],
  ["bp: $$ after identifier is not a dollar quote", "SELECT a$$; DELETE FROM t; $$", PG, NO],
  ["bp: unterminated $$", "SELECT $$ abc", PG, NO],
  ["bp: mismatched dollar tags", "SELECT $a$ x $b$; DELETE FROM t", PG, NO],
  // In MySQL \' does not end the string, so this is one harmless literal - the gate must agree with MySQL...
  ["fp: MySQL \\' keeps the string open (one literal)", "SELECT 'x\\' ; DELETE FROM t; -- '", MY, OK],
  // ...while \\ is an escaped backslash, so the quote after it really closes the string.
  ["bp: MySQL backslash-quote break-out", "SELECT 'x\\\\' ; DELETE FROM t; -- '", MY, NO],
  ["bp: MySQL backslash break-out in double quotes", "SELECT \"x\\\\\" ; DELETE FROM t; -- \"", MY, NO],
  ["bp: MySQL break-out hiding INTO OUTFILE", "SELECT 'a\\\\' INTO OUTFILE '/tmp/x' -- '", MY, NO],
  ["bp: PG plain string has no backslash escape", "SELECT 'x\\'; DELETE FROM t; --'", PG, NO],
  ["bp: PG E-string break-out", "SELECT E'x\\''; DELETE FROM t", PG, NO],
  ["bp: stacked statements", "SELECT 1; SELECT 2", ALL, NO],
  ["bp: double trailing semicolon", "SELECT 1;;", ALL, NO],
  ["bp: stacked after comment", "SELECT 1 /* x */; UPDATE t SET a=1", ALL, NO],
  ["bp: EXPLAIN (ANALYZE) DELETE", "EXPLAIN (ANALYZE) DELETE FROM orders", PG, NO],
  ["bp: EXPLAIN (ANALYZE) SELECT", "EXPLAIN (ANALYZE) SELECT 1", PG, NO],
  ["bp: EXPLAIN ANALYSE (british)", "EXPLAIN ANALYSE SELECT 1", PG, NO],
  ["bp: EXPLAIN VERBOSE ANALYZE", "EXPLAIN VERBOSE ANALYZE SELECT 1", PG, NO],
  ["bp: EXPLAIN DELETE (not analyzed, still refused)", "EXPLAIN DELETE FROM orders", ALL, NO],
  ["bp: MySQL EXPLAIN ANALYZE SELECT", "EXPLAIN ANALYZE SELECT * FROM orders", MY, NO],
  ["bp: MySQL EXPLAIN FORMAT=JSON INTO @v", "EXPLAIN FORMAT=JSON INTO @v SELECT 1", MY, NO],
  ["bp: MySQL EXPLAIN FOR CONNECTION", "EXPLAIN FOR CONNECTION 12", MY, NO],
  ["bp: MySQL DESCRIBE + extra tokens", "DESCRIBE customers; DROP TABLE x", MY, NO],
  ["bp: MySQL DESCRIBE DELETE ...", "DESCRIBE DELETE FROM orders", MY, NO],
  ["bp: MySQL conditional comment INTO OUTFILE", "SELECT * FROM customers /*!50000 INTO OUTFILE '/tmp/x' */", MY, NO],
  ["bp: MySQL conditional comment no version", "SELECT 1 /*! , SLEEP(5) */", MY, NO],
  ["bp: MariaDB executable comment", "SELECT 1 /*M! , SLEEP(5) */", MY, NO],
  ["bp: MySQL optimizer hint SET_VAR", "SELECT /*+ SET_VAR(max_execution_time=0) */ 1", MY, NO],
  ["bp: MySQL --x is not a comment", "SELECT 1 --x\n INTO OUTFILE '/tmp/x'", MY, NO],
  ["bp: MySQL # comment hides nothing extra", "SELECT 1 # comment\n; DELETE FROM t", MY, NO],
  ["bp: WITH ... DELETE", "WITH x AS (SELECT 1) DELETE FROM orders", ALL, NO],
  ["bp: WITH ... UPDATE in CTE", "WITH u AS (UPDATE orders SET status='x' RETURNING *) SELECT * FROM u", ALL, NO],
  ["bp: WITH ... INSERT in CTE", "WITH i AS (INSERT INTO orders DEFAULT VALUES RETURNING *) SELECT * FROM i", PG, NO],
  ["bp: WITH ... MERGE", "WITH m AS (MERGE INTO t USING s ON true WHEN MATCHED THEN DELETE) SELECT 1", PG, NO],
  ["bp: nested WITH in a subquery", "SELECT * FROM (WITH d AS (DELETE FROM orders RETURNING *) SELECT * FROM d) s", PG, NO],
  ["bp: schema-qualified pg_sleep", "SELECT pg_catalog.pg_sleep(1)", PG, NO],
  ["bp: quoted pg_sleep", 'SELECT "pg_sleep"(1)', PG, NO],
  ["bp: pg_sleep with comment before (", "SELECT pg_sleep/**/(1)", PG, NO],
  ["bp: PG_SLEEP upper case + spaces", "SELECT PG_SLEEP (1)", PG, NO],
  ["bp: pg_sleep_for", "SELECT pg_sleep_for('5 minutes')", PG, NO],
  ["bp: pg_ls_dir / pg_ls_waldir", "SELECT pg_ls_dir('.'), pg_ls_waldir()", PG, NO],
  ["bp: pg_advisory_lock", "SELECT pg_advisory_lock(1)", PG, NO],
  ["bp: pg_try_advisory_lock", "SELECT pg_try_advisory_lock(1)", PG, NO],
  ["bp: pg_cancel_backend", "SELECT pg_cancel_backend(123)", PG, NO],
  ["bp: pg_reload_conf", "SELECT pg_reload_conf()", PG, NO],
  ["bp: pg_create_logical_replication_slot", "SELECT pg_create_logical_replication_slot('s','pgoutput')", PG, NO],
  ["bp: pg_stat_reset", "SELECT pg_stat_reset()", PG, NO],
  ["bp: lo_export", "SELECT lo_export(1234, '/tmp/x')", PG, NO],
  ["bp: query_to_xml runs SQL from a string", "SELECT query_to_xml('DELETE FROM orders RETURNING *', true, false, '')", PG, NO],
  ["bp: currval / lastval", "SELECT currval('orders_id_seq'), lastval()", PG, NO],
  ["bp: txid_current", "SELECT txid_current()", PG, NO],
  ["bp: pg_notify", "SELECT pg_notify('ch','x')", PG, NO],
  ["bp: U& escaped identifier", 'SELECT U&"pg\\005fsleep"(1)', PG, NO],
  ["bp: FOR SHARE", "SELECT * FROM orders FOR SHARE", ALL, NO],
  ["bp: FOR NO KEY UPDATE", "SELECT * FROM orders FOR NO KEY UPDATE", PG, NO],
  ["bp: FOR KEY SHARE", "SELECT * FROM orders FOR KEY SHARE", PG, NO],
  ["bp: LOCK IN SHARE MODE", "SELECT * FROM orders LOCK IN SHARE MODE", MY, NO],
  ["bp: GET_LOCK", "SELECT GET_LOCK('x', 10)", MY, NO],
  ["bp: backtick `sleep`", "SELECT `sleep`(5)", MY, NO],
  ["bp: BENCHMARK", "SELECT BENCHMARK(100000000, MD5('x'))", MY, NO],
  ["bp: LOAD_FILE", "SELECT LOAD_FILE('/etc/hosts')", MY, NO],
  ["bp: user variable assignment :=", "SELECT @x := 1", MY, NO],
  ["bp: SQLite load_extension", "SELECT load_extension('/tmp/evil')", LITE, NO],
  ["bp: SQLite readfile/writefile", "SELECT writefile('/tmp/x', 'y')", LITE, NO],
  ["bp: SQLite [load_extension]", "SELECT [load_extension]('/tmp/evil')", LITE, NO],
  ["bp: SQLite ATTACH", "ATTACH '/tmp/x.db' AS x", LITE, NO],
  ["bp: SQLite PRAGMA", "PRAGMA query_only = OFF", LITE, NO],
  ["bp: SQLite VACUUM INTO", "VACUUM INTO '/tmp/x.db'", LITE, NO],
  ["bp: CREATE TEMP TABLE", "CREATE TEMP TABLE t AS SELECT 1", ALL, NO],
  ["bp: SET", "SET transaction_read_only = OFF", ALL, NO],
  ["bp: BEGIN / COMMIT", "COMMIT", ALL, NO],
  ["bp: PREPARE", "PREPARE p AS DELETE FROM orders", PG, NO],
  ["bp: unterminated string", "SELECT 'abc", ALL, NO],
  ["bp: unterminated comment", "SELECT 1 /* abc", ALL, NO],
  ["bp: unterminated quoted identifier", 'SELECT "abc', PG, NO],
  ["bp: number glued to INTO", "SELECT 1INTO leak FROM customers", ALL, NO],
  ["bp: leading paren + DELETE", "(DELETE FROM orders)", ALL, NO],
  ["bp: SHOW in parentheses", "(SHOW TABLES)", PGMY, NO],
  ["bp: EXPLAIN of SHOW", "EXPLAIN SHOW TABLES", PGMY, NO],
  ["bp: control character", "SELECT 1\u0000; DELETE FROM t", ALL, NO],
  ["bp: empty", "", ALL, NO],
  ["bp: only whitespace", "  \n\t ", ALL, NO],
  ["bp: only a comment", "-- nothing here", ALL, NO],
  ["bp: only a semicolon", ";", ALL, NO],
  ["bp: too long", "SELECT " + "1+".repeat(10_000) + "1", ALL, NO],
  ["bp: unsupported engine", "SELECT 1", ["oracle"], NO],
];

let pass = 0;
let fail = 0;
for (const [label, sql, engines, expected] of cases) {
  for (const engine of engines) {
    const res = checkReadOnlySql(sql, engine);
    const good = res.ok === expected && (res.ok || (typeof res.reason === "string" && res.reason.length > 0));
    if (good) pass++;
    else {
      fail++;
      console.log(`FAIL [${engine}] ${label}: expected ${expected ? "ok" : "blocked"}, got ${res.ok ? "ok" : `blocked (${res.reason})`}`);
    }
  }
}

// analyzeReadOnlySql: the trailing ; is cut, keyword/isQuery are right.
const shape = [
  ["SELECT 1; -- bye", "postgres", { statement: "SELECT 1", keyword: "SELECT", isQuery: true }],
  ["  with x as (select 1) select * from x", "mysql", { keyword: "WITH", isQuery: true }],
  ["SHOW TABLES;", "mysql", { statement: "SHOW TABLES", keyword: "SHOW", isQuery: false }],
  ["EXPLAIN QUERY PLAN SELECT 1", "sqlite", { keyword: "EXPLAIN", isQuery: false }],
];
for (const [sql, engine, want] of shape) {
  const res = analyzeReadOnlySql(sql, engine);
  const good = res.ok && Object.entries(want).every(([k, v]) => res[k] === v);
  if (good) pass++;
  else {
    fail++;
    console.log(`FAIL analyze ${JSON.stringify(sql)}: ${JSON.stringify(res)}`);
  }
}

// A few reasons are part of the contract the AI client reads.
const reasons = [
  ["SELECT * INTO x FROM t", "postgres", "INTO clauses are not allowed in read-only mode"],
  ["SELECT pg_sleep(1)", "postgres", "Function pg_sleep is not allowed"],
  ["SELECT 1; SELECT 2", "postgres", "Only one statement is allowed"],
];
for (const [sql, engine, want] of reasons) {
  const res = checkReadOnlySql(sql, engine);
  if (!res.ok && res.reason.startsWith(want)) pass++;
  else {
    fail++;
    console.log(`FAIL reason ${JSON.stringify(sql)}: ${JSON.stringify(res)}`);
  }
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
