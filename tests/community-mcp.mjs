import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const requireMcp = createRequire(
  new URL("../mcp/package.json", import.meta.url),
);
const { Client } = requireMcp("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = requireMcp(
  "@modelcontextprotocol/sdk/client/stdio.js",
);
const home = mkdtempSync(join(tmpdir(), "quipu-ce-mcp-"));
const env = { PATH: process.env.PATH, QUIPU_COMMUNITY_HOME: home };
const client = new Client({ name: "community-smoke", version: "0.1.0" });
try {
  execFileSync(
    process.execPath,
    ["--experimental-transform-types", "scripts/demo.mjs"],
    { env },
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["mcp/dist/quipu-mcp.cjs"],
      env,
    }),
  );
  assert.equal((await client.listTools()).tools.length, 6);
  const connection = "Quipu Sample Shop";
  const query = (sql) =>
    client.callTool({ name: "quipu_query", arguments: { connection, sql } });
  const select = "SELECT item FROM orders ORDER BY id";
  assert.equal((await query(select)).isError, true);
  const config = join(home, "mcp.json");
  writeFileSync(
    config,
    JSON.stringify({ connections: [connection], maxRows: 2 }),
  );
  const result = await query(select);
  assert.ok(!result.isError, result.content[0].text);
  assert.equal(result.structuredContent.rows.length, 2);
  assert.equal(result.structuredContent.rows[0].item, "Notebook");
  assert.equal((await query("UPDATE orders SET status='paid'")).isError, true);
  writeFileSync(config, "{}");
  assert.equal((await query(select)).isError, true);
  console.log(
    "PASS MCP stdio, six tools, default deny, SQLite reads, row limit, refused write, access revocation",
  );
} finally {
  await client.close();
  rmSync(home, { recursive: true, force: true });
}
