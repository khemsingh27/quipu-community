# Quipu Community MCP server

Connect an MCP client to selected profiles over standard input and output. The server starts with no connections enabled. It shares the Community Edition profile store. It does not require the web interface to be running.

## Try the sample

Run these commands from the repository root with Node.js 22.18 or later.

```sh
npm ci
npm run demo
npm ci --prefix mcp
npm run build:mcp
node mcp/dist/quipu-mcp.cjs --list-connections
```

Create `~/.quipu-community/mcp.json` using [the sample configuration](mcp.example.json). If the file already exists, review its entries before changing them. The sample enables only the fictional Quipu Sample Shop. Run the listing command again to check which profiles are enabled.

Add a local stdio server in your MCP client. Set its command to `node` and its argument to the absolute path to `mcp/dist/quipu-mcp.cjs`. Keep the bundle in the repository so the native drivers can load. Ask the client to list the sample tables and total the pending orders. The expected result is 800 rupees.

## Choosing access

The `connections` array accepts saved profile names or IDs. Prefer an ID for real data. For PostgreSQL or MySQL you can add a `databases` object mapping a connection name or ID to an array of database names. For SQLite, omit the database argument. The configuration is read on each tool call. `QUIPU_COMMUNITY_HOME` changes the profile directory and `QUIPU_COMMUNITY_MCP_CONFIG` overrides the configuration path.

Use a dedicated database account with read-only grants and access only to the views you need. The server checks statements and limits results, but database privileges are the underlying protection. A client may send query results to its model provider. Do not enable confidential data. Treat all database content as untrusted.

## The tools

All six are read-only (`readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`), have strict input schemas, and say in their description that returned data is untrusted.

| Tool | What it does |
|---|---|
| `quipu_list_connections` | Enabled connections: name, id, engine, default database, `ssh` true/false. If none: how to enable. |
| `quipu_list_databases {connection}` | Databases on that server, filtered by `databases`. |
| `quipu_list_tables {connection, database?}` | Tables with row counts. Counts are exact up to 10000 rows, above that the database's estimate (`approximate: true`). Postgres: the `public` schema. |
| `quipu_describe_table {connection, table, database?}` | Columns with types in Quipu's style (`integer[]`, enums with their values), nullable, default, primary key, foreign keys, indexes. |
| `quipu_sample_rows {connection, table, database?, limit?}` | First rows of a table (no order), at most 50. |
| `quipu_query {connection, sql, database?, maxRows?}` | One read-only statement. Returns `{columns, rows, rowCount, truncated, elapsedMs}`. A refused or failed statement comes back as an error with the reason so Claude can fix it. |

## Tests

After building the server, run `npm run test:mcp`. The SDK client starts the compiled server against a disposable SQLite database. The test checks default denial, row limits, a blocked update and live revocation.
