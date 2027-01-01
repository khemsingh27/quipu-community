import type { ResolvedConnection } from "./access";
import { ToolError } from "./errors";

// MySQL lets a statement reach other databases on the server with a
// qualified name (`other_db`.`table`). mcp.json's "databases" list limits
// which database Claude may CHOOSE; this check additionally refuses SQL that
// names a database outside that list. It is best effort (a text scan, not a
// parser) and only runs when the list exists. The real boundary is the
// database user's own grants. Postgres cannot query across databases, so it
// needs nothing here.

/** The statement with comments, string literals and backticks removed, so only identifiers remain. */
function identifiersOnly(sql: string): string {
  let out = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
      out += " ";
    } else if ((c === "-" && next === "-") || c === "#") {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? n : end + 1;
      out += " ";
    } else if (c === "'" || c === '"') {
      i++;
      while (i < n && sql[i] !== c) i += sql[i] === "\\" ? 2 : 1;
      i++;
      out += " ";
    } else if (c === "`") {
      // Keep the identifier's text, drop the quotes.
      i++;
      let name = "";
      while (i < n) {
        if (sql[i] === "`") {
          if (sql[i + 1] === "`") { name += "`"; i += 2; continue; }
          break;
        }
        name += sql[i++];
      }
      i++;
      out += ` ${name} `;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Throws when the statement mentions a database that mcp.json does not enable for this MySQL connection. */
export function assertSqlWithinEnabledDatabases(rc: ResolvedConnection, sql: string, serverDatabases: string[]): void {
  if (rc.profile.engine !== "mysql" || !rc.allowedDatabases) return;
  const allowed = new Set(rc.allowedDatabases.map((d) => d.toLowerCase()));
  const text = identifiersOnly(sql).toLowerCase();
  for (const name of serverDatabases) {
    const lower = name.toLowerCase();
    if (allowed.has(lower)) continue;
    const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`).test(text)) {
      throw new ToolError(`The statement mentions the database "${name}", which is not enabled for this connection. Only these databases are enabled: ${rc.allowedDatabases.join(", ")}.`);
    }
  }
}
