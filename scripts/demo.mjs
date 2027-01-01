// Create a local, fictional SQLite shop. Never replace an existing file or profile.
import { register } from "node:module";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";

register("../tests/ts-resolve-hook.mjs", import.meta.url);
const { studioHomeDir } = await import("../connections/crypto.ts");
const { listConnections, createConnection } =
  await import("../connections/store.ts");
const filePath = join(studioHomeDir(), "sample-shop.sqlite");
const name = "Quipu Sample Shop";
if ((await listConnections()).some((c) => c.name === name)) {
  console.log("Sample profile already exists. Your data is unchanged.");
} else {
  closeSync(openSync(filePath, "wx", 0o600));
  const db = new Database(filePath);
  try {
    db.exec(`
      BEGIN;
      CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL);
      CREATE TABLE orders (
        id INTEGER PRIMARY KEY,
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        item TEXT NOT NULL,
        amount_rupees INTEGER NOT NULL CHECK(amount_rupees >= 0),
        status TEXT NOT NULL CHECK(status IN ('paid','pending','refunded'))
      );
      INSERT INTO customers VALUES (1,'Meera','Jaipur'), (2,'Jay','Pune'), (3,'Ira','Kochi');
      INSERT INTO orders VALUES
        (101,1,'Notebook',240,'paid'), (102,2,'Pencil set',120,'pending'),
        (103,3,'Travel journal',460,'pending'), (104,1,'Ink',375,'refunded'),
        (105,2,'Sketchbook',550,'paid'), (106,1,'Brushes',220,'pending');
      COMMIT;
    `);
  } finally {
    db.close();
  }
  await createConnection({
    name,
    engine: "sqlite",
    mode: "direct",
    environment: "local",
    filePath,
  });
  console.log("Created Quipu Sample Shop. Select it in the connection list.");
}
