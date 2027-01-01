import type { ConnectionEngine } from "../executors/errors";
import type { Dialect } from "../types";
import { mysqlDialect } from "./mysql";
import { postgresDialect } from "./postgres";
import { sqliteDialect } from "./sqlite";

/** The dialect that builds SQL for a connection's engine. */
export function dialectFor(engine: ConnectionEngine): Dialect {
  if (engine === "postgres") return postgresDialect;
  if (engine === "mysql") return mysqlDialect;
  return sqliteDialect;
}
