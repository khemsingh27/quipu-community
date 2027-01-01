# Quipu Community Edition

A local database studio for **PostgreSQL, MySQL and SQLite**. Browse related records, edit a row, run SQL and explore an entity relationship diagram in the same workspace. An optional read-only MCP server lets an AI client inspect selected databases.

## Try it with sample data

Use Node.js 22.18 or newer and npm. The sample needs no database server, credentials or API key.

```sh
git clone https://github.com/khemsingh27/quipu-community.git
cd quipu-community
npm ci
npm run demo
npm run dev
```

Open [127.0.0.1:4317](http://127.0.0.1:4317) and select **Quipu Sample Shop**. Open the SQL console and run the following query.

```sql
SELECT c.name, SUM(o.amount_rupees) AS pending_rupees
FROM customers AS c
JOIN orders AS o ON o.customer_id = c.id
WHERE o.status = 'pending'
GROUP BY c.id, c.name
ORDER BY pending_rupees DESC;
```

You should see Ira (460), Meera (220) and Jay (120). Open the ER diagram to see how orders link to customers. In the grid, change order 102 to paid and run the query again. Jay should disappear from the results. The demo keeps your changes and never replaces an existing sample profile.

## Work with your own database

Choose a new connection, select the engine, then enter a SQLite file path or database credentials. Start with a disposable database. Mark production connections as **Production** to use the initial write lock. Use database permissions to limit actual access.

| Feature | Community Edition |
| --- | --- |
| Tables | Search, sort, filter, edit rows and export CSV or JSON |
| SQL | Query editor with results, templates and confirmation for detected mutations |
| Schema | Inspect columns and indexes, follow foreign keys and explore diagrams |
| Connections | Multiple workspaces, SSH tunnels and TLS options for PostgreSQL and MySQL |
| AI clients | Six tools through an optional [MCP server](mcp/README.md) with explicit access settings |

Schema changes and backup options vary by engine. Some operations require local database command-line tools. The sample and SQLite support require the optional native dependency better-sqlite3. If it was skipped, install a supported Node version and rerun npm ci with optional dependencies enabled.

## Local data and privacy

- Run this single-user application only on a trusted computer. The start commands bind to the loopback address. There is no login. Do not forward the port or expose it to a network.
- Profiles live under `~/.quipu-community`. Set `QUIPU_COMMUNITY_HOME` to an absolute path to change that directory. This edition does not migrate profiles from other editions.
- Connection secrets use a local encryption key in the profile directory. Protect the entire folder. Names, addresses and other profile metadata are stored as plain text. The browser may also retain workspace state.
- The MCP server is optional. Its allow-list starts empty. Review the [MCP guide](mcp/README.md) before connecting an AI client.
- This release runs in a browser on your own machine. It excludes the hosted service and built-in AI chat.

## Build and verify

```sh
npm run typecheck
npm test
npm run build
npm start
```

For MCP, install with `npm ci --prefix mcp`, then run `npm run typecheck:mcp`, `npm run build:mcp` and `npm run test:mcp`. Tests use synthetic data and temporary storage. The web app and MCP server are separate processes.

## Contribute

Start with [the contribution guide](CONTRIBUTING.md). Reports that include an engine version, a minimal synthetic schema, expected results and actual results are especially useful. See [security guidance](SECURITY.md) for private reporting.

Released under the [MIT License](LICENSE).
