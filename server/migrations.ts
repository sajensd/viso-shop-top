import type { DatabaseSync } from "node:sqlite";
import type { State } from "../contract";

export type Seed = Pick<State, "products" | "categories" | "settings">;

// Synchronous callbacks only. BEGIN IMMEDIATE reserves the writer before validation.
export function transaction<T>(
  db: DatabaseSync,
  run: () => T,
  readOnly = false,
): T {
  db.exec(readOnly ? "BEGIN" : "BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function createStore(db: DatabaseSync, seed: Seed) {
  db.exec(`
    CREATE TABLE config(id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data))) STRICT;
    CREATE TABLE products(id TEXT PRIMARY KEY, data TEXT NOT NULL
      CHECK(json_valid(data) AND json_extract(data,'$.id') IS id)) STRICT;
    CREATE TABLE users(id TEXT PRIMARY KEY, data TEXT NOT NULL
      CHECK(json_valid(data) AND json_extract(data,'$.id') IS id)) STRICT;
    CREATE TABLE orders(
      id TEXT PRIMARY KEY, customer TEXT NOT NULL REFERENCES users(id),
      key TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(customer,key),
      CHECK(json_valid(data) AND json_extract(data,'$.id') IS id AND json_extract(data,'$.userId') IS customer)
    ) STRICT;
    CREATE INDEX by_customer ON orders(customer);
    CREATE TABLE audit(date TEXT NOT NULL, user TEXT NOT NULL, action TEXT NOT NULL) STRICT;
  `);
  const config = db.prepare("INSERT INTO config(id,data) VALUES(?,?)");
  config.run("settings", JSON.stringify(seed.settings));
  config.run("categories", JSON.stringify(seed.categories));
  const insert = db.prepare("INSERT INTO products(id,data) VALUES(?,?)");
  for (const p of seed.products.toReversed())
    insert.run(p.id, JSON.stringify(p));
}

// The beta database has user_version 0. Keep all existing tables and snapshots.
function migrateV1(db: DatabaseSync) {
  for (const table of ["products", "users", "orders"]) {
    if (
      db
        .prepare(
          `SELECT 1 FROM ${table} WHERE id IS NULL OR NOT json_valid(data)
      OR json_extract(data,'$.id') IS NOT id LIMIT 1`,
        )
        .get()
    )
      throw new Error("Неверная запись в " + table);
  }
  if (
    db
      .prepare(
        `SELECT 1 FROM orders WHERE json_extract(data,'$.userId') IS NOT customer
     OR json_type(data,'$.items') IS NOT 'array'
     OR json_extract(data,'$.status') IS NULL OR json_extract(data,'$.status') NOT IN
      (SELECT value FROM config, json_each(config.data,'$.statuses') WHERE config.id='settings') LIMIT 1`,
      )
      .get()
  )
    throw new Error("Неверная запись заказа");
  db.exec(`
    CREATE INDEX by_status ON orders(json_extract(data,'$.status'));
    CREATE TABLE open_items(
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      variant TEXT NOT NULL, PRIMARY KEY(order_id, product_id, variant)
    ) STRICT, WITHOUT ROWID;
    CREATE INDEX by_product ON open_items(product_id,variant);
    INSERT INTO open_items(order_id, product_id, variant)
      SELECT o.id, json_extract(item.value,'$.id'), json_extract(item.value,'$.variant')
      FROM orders AS o, json_each(o.data,'$.items') AS item, config AS c
      WHERE c.id='settings' AND json_extract(o.data,'$.status') NOT IN
        (json_extract(c.data,'$.statuses[#-1]'), json_extract(c.data,'$.statuses[#-2]'));
    CREATE TABLE admin_revocations(hash TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT;
    CREATE INDEX by_expiry ON admin_revocations(expires);
    CREATE TABLE product_creations(
      creator TEXT NOT NULL REFERENCES users(id),
      key TEXT NOT NULL, PRIMARY KEY(creator,key)
    ) STRICT, WITHOUT ROWID;
    PRAGMA user_version=1;
  `);
  if (
    db
      .prepare(
        `SELECT 1 FROM open_items AS i JOIN products AS p ON i.product_id=p.id
    WHERE NOT EXISTS (SELECT 1 FROM json_each(p.data,'$.variants') AS v
    WHERE json_extract(v.value,'$.name')=i.variant) LIMIT 1`,
      )
      .get()
  )
    throw new Error("У активного заказа отсутствует вариант товара");
}

export function initialize(db: DatabaseSync, seed: Seed) {
  // A long wait here stalls the single Node.js event loop for all requests.
  db.exec(`
    PRAGMA busy_timeout=350;
    PRAGMA foreign_keys=ON;
    PRAGMA trusted_schema=OFF;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
  `);
  transaction(db, () => {
    const version = db.prepare("PRAGMA user_version").get()?.user_version;
    if (version !== 0 && version !== 1)
      throw new Error("Неизвестная версия базы данных");
    if (
      version === 0 &&
      !db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'",
        )
        .get()
    )
      createStore(db, seed);

    if (
      !db
        .prepare(
          `SELECT 1 FROM config AS s, config AS c WHERE s.id='settings'
      AND json_array_length(s.data,'$.statuses') >= 3 AND c.id='categories'
      AND json_type(c.data)='array'`,
        )
        .get()
    )
      throw new Error("Не найдена конфигурация магазина");
    if (version === 0) migrateV1(db);
    // Preparing also catches accidentally missing tables or columns before serving requests.
    for (const fields of [
      "id, data FROM products",
      "id, data FROM users",
      "date, user, action FROM audit",
      "id, customer, key, data FROM orders",
      "order_id, product_id, variant FROM open_items",
      "creator, key FROM product_creations",
      "hash, expires FROM admin_revocations",
    ])
      db.prepare("SELECT " + fields + " LIMIT 0");
    if (
      db.prepare("PRAGMA quick_check(1)").get()?.quick_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get()
    )
      throw new Error("Проверка целостности SQLite не пройдена");
  });
}
