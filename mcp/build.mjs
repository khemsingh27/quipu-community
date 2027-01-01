// Bundles src/main.ts and the repo code it reuses (connections/, drivers/,
// core/) plus the MCP SDK and zod into ONE plain-node CommonJS file:
// dist/quipu-mcp.cjs. esbuild is used because the repo's TypeScript imports
// siblings without a file extension and uses TS parameter properties
// (core/errors.ts), which plain `tsc` output cannot run under node without a
// rewrite step. pg, mysql2, ssh2 and better-sqlite3 are NOT bundled: they are
// loaded lazily by name (core/optional-import.ts) from node_modules at runtime.
import { build } from "esbuild";
import { chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outfile = join(here, "dist", "quipu-mcp.cjs");

await build({
  entryPoints: [join(here, "src", "main.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  banner: { js: "#!/usr/bin/env node" },
  external: ["pg", "mysql2", "mysql2/promise", "ssh2", "better-sqlite3"],
  legalComments: "eof",
  logLevel: "info",
});
chmodSync(outfile, 0o755);
