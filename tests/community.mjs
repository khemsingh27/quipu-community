import { register } from "node:module";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

register("./ts-resolve-hook.mjs", import.meta.url);
const home = mkdtempSync(join(tmpdir(), "quipu-ce-"));
process.env.QUIPU_COMMUNITY_HOME = home;
process.env.QUIPU_HOME = join(home, "private");
try {
  const { isOwnRequest } = await import("../dev/lib/own-requests.ts");
  const host = "127.0.0.1:4317";
  assert.ok(isOwnRequest(new Headers({ host, origin: "http://" + host })));
  assert.ok(
    !isOwnRequest(new Headers({ host, origin: "https://example.org" })),
  );
  assert.ok(!isOwnRequest(new Headers({ host: "example.org" })));
  const demo = () =>
    execFileSync(
      process.execPath,
      ["--experimental-transform-types", "scripts/demo.mjs"],
      { encoding: "utf8" },
    );
  assert.match(demo(), /Created/);
  assert.match(demo(), /unchanged/);
  const { listConnections, updateConnection } =
    await import("../connections/store.ts");
  const { activateConnection, deactivateConnection } =
    await import("../connections/registry.ts");
  const { getActiveHandle } = await import("../server/active.ts");
  const profiles = await listConnections();
  assert.equal(profiles.length, 1);
  const { id } = profiles[0];
  await activateConnection(id);
  try {
    const send = (path, sql, confirmed = false) =>
      getActiveHandle(id)({
        method: sql ? "POST" : "GET",
        path,
        query: new URLSearchParams(),
        bodyText: sql ? JSON.stringify({ sql, confirmed }) : undefined,
      });
    for (const route of [
      "/models",
      "/schema",
      "/orders/rows",
      "/customers/schema",
    ]) {
      const result = await send(route);
      assert.equal(
        result.status,
        200,
        route + " " + JSON.stringify(result.body),
      );
    }
    const pending = await send(
      "/sql",
      "SELECT SUM(amount_rupees) AS pending FROM orders WHERE status='pending'",
    );
    assert.equal(Number(pending.body.rows[0].pending), 800);
    const change = "UPDATE orders SET status='paid' WHERE id=102";
    assert.equal((await send("/sql", change)).status, 409);
    assert.equal((await send("/sql", change, true)).status, 200);
    await updateConnection(id, { environment: "production" });
    assert.equal((await send("/sql", change, true)).status, 403);
    assert.equal(existsSync(process.env.QUIPU_HOME), false);
  } finally {
    await deactivateConnection(id);
  }
  console.log(
    "PASS Community origin checks, isolated data, sample, schema, browse, SQL, confirmation and production write lock",
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
