// Checks for the parts of ui/ that work without a browser: how values are shown
// and turned into text, the SQL the screens write, the ER links and the tab store.
// Run: node --experimental-transform-types tests/ui/run.mjs
// Needs no database server; the SQLite checks use one file in the temp folder.
import { createRequire, register } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

register("../ts-resolve-hook.mjs", import.meta.url);
register("./tsx-hook.mjs", import.meta.url);
const { cellFor, formatStudioDate, formatStudioNumber } = await import("../../ui/shared/cells.tsx");
const { isTimeColumn } = await import("../../ui/shared/schema.ts");
const { isEscapeFor, isKeyPressFor } = await import("../../ui/shared/keys.ts");
const { arrayText, fieldText } = await import("../../ui/table/fieldText.ts");
const { exportMessage } = await import("../../ui/table/exportMessage.ts");
const { toWire } = await import("../../ui/table/filters.ts");
const { singleTableTarget, sqlIdentifier, unquoteSqlIdentifier } = await import("../../ui/sql/sqlIdentifiers.ts");
const { sqlTemplatesFor } = await import("../../ui/sql/sqlTemplates.ts");
const { columnChange, starterColumns } = await import("../../ui/structure/columnDrafts.ts");
const { buildDiagram } = await import("../../ui/er/layout.ts");
const { createTableSql } = await import("../../ui/er/sql.ts");
const { createStudioStore } = await import("../../ui/state/store.tsx");
const { latestOnly } = await import("../../ui/api/latest.ts");
const { createSqlDriver } = await import("../../drivers/sql-driver.ts");
const { createSqliteExecutor } = await import("../../drivers/executors/sqlite.ts");
const { sqliteDialect } = await import("../../drivers/dialects/sqlite.ts");
const { mysqlDialect } = await import("../../drivers/dialects/mysql.ts");
const { postgresDialect } = await import("../../drivers/dialects/postgres.ts");
const Database = createRequire(import.meta.url)("better-sqlite3");

let pass = 0, fail = 0;
/** fn returns [actual, expected]; both are compared as JSON. */
async function test(label, fn) {
  let detail = "";
  try {
    const [actual, expected] = await fn();
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a !== e) detail = `expected ${e}, got ${a}`;
  } catch (err) {
    detail = `threw ${err.message}`;
  }
  if (detail) fail++;
  else pass++;
  console.log(`${detail ? "FAIL" : "PASS"}  ${label}${detail ? `  ${detail}` : ""}`);
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// ── values on screen ─────────────────────────────────────────────────────

await test("numbers keep every digit and their trailing zeros", () => [
  ["1234567.5000", "9007199254740993", "-1234567", "0.10", 1500].map(formatStudioNumber),
  ["12,34,567.5000", "9,00,71,99,25,47,40,993", "-12,34,567", "0.10", "1,500"],
]);
await test("what is not a plain number is shown as it came", () => [
  ["NaN", "Infinity", "1e-7", "abc", "-Infinity"].map(formatStudioNumber),
  ["NaN", "Infinity", "1e-7", "abc", "-Infinity"],
]);
await test("dates are shown as stored, and only full dates are formatted", () => [
  ["2026-03-09", "2026-03-09 18:45:10", "2026-03-09T18:45:00.000Z", "12", "10:30:00", "infinity"].map((v) => formatStudioDate(v).display),
  ["09 Mar 2026", "09 Mar 2026, 18:45", "09 Mar 2026, 18:45", "12", "10:30:00", "infinity"],
]);
await test("a true/false cell shows other values as they are", () => [
  [true, 0, "t", 5, "maybe"].map((v) => cellFor({ name: "ok", kind: "Boolean" }, v).node.props.children),
  ["true", "false", "true", "5", "maybe"],
]);
await test("NULL and empty text look different in the grid", () => [
  [null, ""].map((v) => cellFor({ name: "note", kind: "String" }, v).title),
  ["NULL", "Empty text"],
]);

// ── values in the row editor ─────────────────────────────────────────────

await test("a simple array is a comma list", () => [arrayText(["a", "b c", 3]), "a, b c, 3"]);
await test("an array a comma list would break is JSON", () => [
  [["a, b", "c"], [null, "x"], [""], [" x"], ['say "hi"'], ["{a}"], [[1, 2]], ["null"], []].map(arrayText),
  ['["a, b","c"]', '[null,"x"]', '[""]', '[" x"]', '["say \\"hi\\""]', '["{a}"]', "[[1,2]]", '["null"]', "[]"],
]);
const json = { kind: "Json" };
await test("a JSON string gets its quotes back on Postgres and MySQL", () => [
  ["postgres", "mysql"].flatMap((engine) => ["abc", "{not json", '{"n":1}'].map((v) => fieldText(json, v, engine))),
  ['"abc"', '"{not json"', '"{\\"n\\":1}"', '"abc"', '"{not json"', '"{\\"n\\":1}"'],
]);
await test("a JSON document sent as raw text, for its long number, is not quoted", () => [
  ['{"n":9007199254740993}', "[1.00000000000000001]", '{"n":9007199254740993'].map((v) => fieldText(json, v, "postgres")),
  ['{"n":9007199254740993}', "[1.00000000000000001]", '"{\\"n\\":9007199254740993"'],
]);
await test("SQLite JSON is the text in the column", () => [fieldText(json, '{"a": 1}', "sqlite"), '{"a": 1}']);
await test("parsed JSON is written out", () => [fieldText(json, { a: [1, null] }, "postgres"), '{"a":[1,null]}']);

await test("export message gives the count, or says the file was cut", () => [
  [
    exportMessage({ fileName: "a.csv", rows: 1, total: 1, hasBinary: false }),
    exportMessage({ fileName: "a.csv", rows: 100000, total: 250000, hasBinary: false }),
    exportMessage({ fileName: "a.csv", rows: 12, total: 12, hasBinary: true }),
    exportMessage({ fileName: "a.csv", rows: null, total: 12, hasBinary: false }),
  ],
  [
    "Exported a.csv (1 row)",
    "Exported the first 100,000 of 250,000 rows to a.csv",
    "Exported a.csv (12 rows). Binary columns are left out",
    "Exported a.csv",
  ],
]);

// ── filters ──────────────────────────────────────────────────────────────

await test("a date range runs to the end of its last day", () => [
  toWire({ id: 1, column: "at", op: "between", value: ["2026-01-01", "2026-01-31"] }, { kind: "DateTime", dbType: "timestamp" }).value,
  ["2026-01-01", "2026-01-31 23:59:59.999"],
]);
await test("a time column takes times, and a half-typed one is not sent", () => [
  ["10:30", "10:", "09:15:30"].map((value) => toWire({ id: 1, column: "at", op: "gt", value }, { kind: "DateTime", dbType: "time(6)" }).value),
  ["10:30", "", "09:15:30"],
]);
await test("only time types count as time columns", () => [
  ["time", "time(3)", "timetz", "time without time zone", "timestamp", "timestamptz", "date"].map((dbType) => isTimeColumn({ kind: "DateTime", dbType })),
  [true, true, true, true, false, false, false],
]);

// ── names in SQL ─────────────────────────────────────────────────────────

const engines = ["postgres", "mysql", "sqlite"];
await test("a plain name stays bare on every engine", () => [engines.map((e) => sqlIdentifier("orders", e)), ["orders", "orders", "orders"]]);
await test("a reserved word is quoted the engine's way", () => [
  engines.flatMap((e) => [sqlIdentifier("user", e), sqlIdentifier("order", e)]),
  ['"user"', '"order"', "`user`", "`order`", '"user"', '"order"'],
]);
await test("capital letters need quotes on Postgres only", () => [engines.map((e) => sqlIdentifier("createdAt", e)), ['"createdAt"', "createdAt", "createdAt"]]);
await test("spaces and quotes inside a name survive", () => [
  engines.map((e) => unquoteSqlIdentifier(sqlIdentifier('my "odd` name', e))),
  Array(3).fill('my "odd` name'),
]);
await test("the table of a query is found with either quote", () => [
  ['SELECT * FROM "Order" LIMIT 5', "select * from `my table`", "SELECT * FROM a JOIN b ON a.id = b.id", "SELECT (SELECT 1 FROM b) FROM a"].map(singleTableTarget),
  ["Order", "my table", null, null],
]);
await test("templates use the engine's quotes", () => [
  engines.map((e) => sqlTemplatesFor(e).find((t) => t.id === "select-all").snippet.split("\n")[1]),
  ['FROM "${1:table_name}"', "FROM `${1:table_name}`", 'FROM "${1:table_name}"'],
]);
await test("SQLite is not offered TRUNCATE", () => [
  engines.map((e) => sqlTemplatesFor(e).some((t) => t.id === "truncate-table")),
  [true, true, false],
]);

// ── schema designer ──────────────────────────────────────────────────────

const nameField = { name: "name", kind: "String", dbType: "text", isRequired: true };
await test("a rename sends only the new name", () => [columnChange(nameField, { name: " full_name ", type: "text", required: true }), { newName: "full_name" }]);
await test("only the parts that changed are sent", () => [
  [
    columnChange(nameField, { name: "name", type: "varchar", required: true }),
    columnChange(nameField, { name: "name", type: "text", required: false }),
    columnChange(nameField, { name: "name", type: "text", required: true, defaultValue: " " }),
    columnChange(nameField, { name: "name", type: "text", required: true }),
  ],
  [{ type: "varchar" }, { nullable: true }, { defaultValue: null }, {}],
]);
const starterSql = (dialect, engine) =>
  dialect.structureSql({
    action: "createTable",
    tableName: "t1",
    columns: starterColumns(engine).map((c) => ({ ...c, nullable: !c.required, defaultValue: c.defaultValue || null })),
  });
await test("the starter columns fit each engine", () => [
  [starterSql(postgresDialect, "postgres"), starterSql(mysqlDialect, "mysql")].map((sql) => /DEFAULT (\w+\(\d*\))/.exec(sql.join(" "))[1]),
  ["now()", "CURRENT_TIMESTAMP(3)"],
]);
await test("the starter table can be created in SQLite and fills in the time", () => {
  const db = new Database(":memory:");
  for (const sql of starterSql(sqliteDialect, "sqlite")) db.exec(sql);
  db.exec("INSERT INTO t1 (id) VALUES ('a')");
  return [/^\d{4}-\d{2}-\d{2} /.test(db.prepare("SELECT createdAt FROM t1").get().createdAt), true];
});

// ── ER diagram ───────────────────────────────────────────────────────────

const col = (name, extra = {}) => ({
  name, kind: "Int", dbType: "integer", enumName: null, isId: false, isRequired: false, isUnique: false,
  isList: false, isRelation: false, relationTo: null, relationFromFields: [], ...extra,
});
const fk = (name, to, extra = {}) => col(name, { relationTo: to, relationFromFields: [name], ...extra });
const table = (name, fields) => {
  const keys = fields.filter((f) => f.isId);
  return { name, pkField: keys.length === 1 ? keys[0].name : null, hasCompositeId: keys.length > 1, uniqueFieldSets: [], fields };
};
const diagramOf = (...models) => buildDiagram(models, "hierarchical", {}, new Set(), new Set());
const users = table("users", [col("id", { isId: true, isRequired: true })]);

await test("a plain foreign key column is tagged FK and linked", () => {
  const d = diagramOf(users, table("orders", [col("id", { isId: true }), fk("user_id", "users")]));
  const field = d.cards[1].fields.find((f) => f.name === "user_id");
  return [[field.tag, field.relationTo, field.referencedColumn, d.links.some((l) => l.id === field.linkId)], ["FK", "users", "id", true]];
});
await test("a relation listed on both the column and the relation field is one link", () => {
  const relation = col("user", { isRelation: true, relationTo: "users", relationFromFields: ["user_id"] });
  return [diagramOf(users, table("orders", [col("id", { isId: true }), fk("user_id", "users"), relation])).links.length, 1];
});
await test("half of a composite key is 1 to N, a unique or whole key is 1 to 1", () => {
  const d = diagramOf(
    users,
    table("members", [fk("user_id", "users", { isId: true }), col("team_id", { isId: true })]),
    table("profiles", [fk("user_id", "users", { isId: true })]),
    table("settings", [col("id", { isId: true }), fk("user_id", "users", { isUnique: true })]),
  );
  return [d.links.map((l) => `${l.to} ${l.cardinality}`), ["members 1 -> N", "profiles 1 -> 1", "settings 1 -> 1"]];
});

// ── Copy CREATE TABLE ────────────────────────────────────────────────────

const ddl = (engine, model, ...others) => createTableSql(model, new Map([model, ...others].map((m) => [m.name, m])), engine);
await test("Postgres: types, serial, identity, computed and default", () => [
  ddl("postgres", table("Order", [
    col("id", { isId: true, isRequired: true, defaultValue: "nextval('order_id_seq'::regclass)" }),
    col("no", { dbType: "bigint", isIdentity: true, isRequired: true }),
    col("status", { kind: "Enum", dbType: '"OrderStatus"', enumName: "OrderStatus", defaultValue: `'NEW'::"OrderStatus"` }),
    col("total", { dbType: "numeric(10,2)", isGenerated: true, defaultValue: "(price * qty)" }),
    col("email", { dbType: "text", isUnique: true }),
  ])),
  `CREATE TABLE "Order" (
  "id" serial NOT NULL,
  "no" bigint NOT NULL GENERATED BY DEFAULT AS IDENTITY,
  "status" "OrderStatus" DEFAULT 'NEW'::"OrderStatus",
  "total" numeric(10,2) GENERATED ALWAYS AS ((price * qty)) STORED,
  "email" text UNIQUE,
  PRIMARY KEY ("id")
);`,
]);
await test("MySQL: backticks, enum values as they are, text defaults quoted", () => [
  ddl("mysql", table("orders", [
    col("id", { dbType: "int", isId: true, isRequired: true, isIdentity: true }),
    col("status", { kind: "Enum", dbType: "enum('new','Paid')", enumName: "status", defaultValue: "new" }),
    col("qty", { dbType: "int", defaultValue: "1" }),
    col("note", { kind: "String", dbType: "varchar(20)", defaultValue: "it's" }),
    col("code", { kind: "String", dbType: "varchar(36)", defaultValue: "uuid()" }),
    col("at", { kind: "DateTime", dbType: "timestamp(3)", defaultValue: "CURRENT_TIMESTAMP(3)" }),
  ])),
  `CREATE TABLE \`orders\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`status\` enum('new','Paid') DEFAULT 'new',
  \`qty\` int DEFAULT 1,
  \`note\` varchar(20) DEFAULT 'it''s',
  \`code\` varchar(36) DEFAULT (uuid()),
  \`at\` timestamp(3) DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (\`id\`)
);`,
]);
await test("a composite key and a foreign key over both its columns", () => {
  const parent = table("members", [col("team_id", { isId: true, isRequired: true }), col("user_id", { isId: true, isRequired: true })]);
  const child = table("notes", [col("id", { isId: true }), fk("member_user", "members"), fk("team_id", "members")]);
  return [
    [ddl("postgres", parent).split("\n").at(-2).trim(), ddl("postgres", child, parent).split("\n").at(-2).trim()],
    [
      'PRIMARY KEY ("team_id", "user_id")',
      'CONSTRAINT "notes_member_user_team_id_fkey" FOREIGN KEY ("member_user", "team_id") REFERENCES "members" ("user_id", "team_id")',
    ],
  ];
});
await test("two columns to the same table are two foreign keys", () => [
  ddl("postgres", table("docs", [fk("created_by", "users"), fk("updated_by", "users")]), users).match(/FOREIGN KEY \("\w+"\) REFERENCES "users" \("id"\)/g).length,
  2,
]);

const folder = mkdtempSync(join(tmpdir(), "quipu-ui-test-"));
const original = new Database(join(folder, "a.db"));
const lite = await createSqliteExecutor({ filePath: join(folder, "a.db") });
try {
  const driver = createSqlDriver({ executor: lite.executor, dialect: sqliteDialect });
  original.exec(`
    CREATE TABLE team (org TEXT NOT NULL, code TEXT NOT NULL, PRIMARY KEY (org, code));
    CREATE TABLE "order" (id INTEGER PRIMARY KEY, org TEXT, code TEXT, label TEXT DEFAULT 'it''s', qty INT NOT NULL DEFAULT 1,
       at TEXT DEFAULT CURRENT_TIMESTAMP, day TEXT DEFAULT (date('now')), anything, email TEXT UNIQUE, FOREIGN KEY (org, code) REFERENCES team (org, code));
  `);
  const models = await Promise.all(["team", "order"].map((name) => driver.getSchema(name)));
  const byName = new Map(models.map((m) => [m.name, m]));
  await test("SQLite: the copied CREATE TABLE makes the same table again", async () => {
    const copy = new Database(":memory:");
    for (const m of models) copy.exec(createTableSql(m, byName, "sqlite"));
    const facts = (all) => [
      all('PRAGMA table_info("order")').map((c) => [c.name, c.type, c.dflt_value, c.pk]),
      all('PRAGMA foreign_key_list("order")').map((c) => [c.table, c.from, c.to]),
    ];
    copy.exec(`INSERT INTO "order" (label) VALUES ('x')`);
    return [
      [...facts((sql) => copy.prepare(sql).all()), copy.prepare('SELECT id FROM "order"').get().id],
      [...facts((sql) => original.prepare(sql).all()), 1],
    ];
  });
} finally {
  original.close();
  await lite.close();
  rmSync(folder, { recursive: true, force: true });
}

// ── tabs ─────────────────────────────────────────────────────────────────

const newStore = (id) => createStudioStore(`ui-test-${id}`);
await test("SQL of a closed pane comes back with Reopen", () => {
  const s = newStore("pane");
  s.getState().splitActivePane();
  const pane = s.getState().panes[1].id;
  const tab = s.getState().openSpecial("sql", pane);
  s.getState().updateSqlTab(tab, { sql: "SELECT 42" });
  s.getState().closePane(pane);
  const gone = s.getState().sqlTabs[tab] === undefined;
  while (s.getState().closedTabs.length && !s.getState().sqlTabs[tab]) s.getState().reopenClosedTab();
  return [[gone, s.getState().panes.length, s.getState().sqlTabs[tab]?.sql], [true, 1, "SELECT 42"]];
});
await test("a renamed table is renamed in open and closed tabs, a typed title stays", () => {
  const s = newStore("rename");
  const all = () => s.getState().panes[0].tabs;
  s.getState().openTable("orders");
  const copy = () => {
    const before = new Set(all().map((t) => t.id));
    s.getState().duplicateTab("pane_1", all().find((t) => !t.title || t.title === "orders").id);
    return all().find((t) => !before.has(t.id)).id;
  };
  copy();
  s.getState().renameTab("pane_1", copy(), "My list");
  s.getState().closeTab("pane_1", copy());
  s.getState().replaceTableName("orders", "sales");
  return [
    [all().map((t) => `${t.table}: ${t.title ?? t.table}`).sort(), s.getState().closedTabs[0].tab.table, s.getState().closedTabs[0].tab.title],
    [["sales: My list", "sales: sales", "sales: sales copy"], "sales", "sales copy"],
  ];
});
await test("a dropped table can't be reopened", () => {
  const s = newStore("drop");
  s.getState().openTable("orders");
  s.getState().closeTab("pane_1", s.getState().panes[0].tabs[0].id);
  s.getState().openTable("orders");
  s.getState().closeTableTabs("orders");
  return [[s.getState().panes[0].tabs.length, s.getState().closedTabs.length], [0, 0]];
});
await test("a toast in one database doesn't keep another one's toast open", async () => {
  const [a, b] = [newStore("toast-a"), newStore("toast-b")];
  a.getState().showToast("first");
  b.getState().showToast("second");
  await wait(2500);
  return [[a.getState().toast, b.getState().toast], [null, null]];
});

// ── replies and keys ─────────────────────────────────────────────────────

await test("only the newest request counts", () => {
  const start = latestOnly();
  const first = start();
  const before = first();
  const second = start();
  return [[before, first(), second()], [true, false, true]];
});

// Just enough of a page: a pane with a panel in it, and a button and a text box outside the panes.
class FakeElement {
  constructor({ pane, scope, text = false, shown = true } = {}) {
    Object.assign(this, { pane, scope, text, shown });
  }
  getClientRects() { return this.shown ? [{}] : []; }
  closest(selector) { return (selector === "[data-pane]" ? this.pane : this.scope) ?? null; }
  matches() { return this.text; }
}
globalThis.Element = FakeElement;
globalThis.document = { body: { classList: { contains: () => false } } };
const activePane = { getAttribute: () => "active" };
const idlePane = { getAttribute: () => "idle" };
const outside = new FakeElement();
await test("a key goes to the panel in the focused or active pane, never to a hidden one", () => [
  [
    isKeyPressFor(new FakeElement({ pane: activePane }), { target: outside }),
    isKeyPressFor(new FakeElement({ pane: idlePane }), { target: outside }),
    isKeyPressFor(new FakeElement({ pane: idlePane }), { target: new FakeElement({ pane: idlePane }) }),
    isKeyPressFor(new FakeElement({ pane: activePane, shown: false }), { target: outside }),
    isKeyPressFor(new FakeElement({ pane: activePane }), { target: new FakeElement({ text: true }) }),
  ],
  [true, false, true, false, false],
]);
await test("Escape closes one thing: not the panel when a dialog already took it", () => {
  const panel = new FakeElement({ pane: activePane });
  const other = new FakeElement({ pane: activePane });
  return [
    [
      isEscapeFor(panel, { key: "Escape", target: outside }),
      isEscapeFor(panel, { key: "Escape", target: outside, defaultPrevented: true }),
      isEscapeFor(panel, { key: "Escape", target: new FakeElement({ pane: activePane, scope: other }) }),
      isEscapeFor(panel, { key: "a", target: outside }),
    ],
    [true, false, false, false],
  ];
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
