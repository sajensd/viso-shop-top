import { afterEach, beforeEach, expect, it, vi } from "vitest";
import express, { type ErrorRequestHandler } from "express";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { initialize, transaction } from "./migrations";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ZodError } from "zod";
import { ensureUser, installData } from "./data";
import { withRevision, type Product, type Settings } from "../contract";

const settings: Settings = {
  logo: "VISO",
  banner: "",
  subtitle: "",
  bannerProduct: "",
  notice: "",
  terms: "18+",
  support: "",
  accent: "#6600cc",
  maintenance: false,
  showNew: true,
  showPopular: true,
  payments: ["cash"],
  delivery: ["pickup"],
  statuses: ["new", "done", "cancel"],
  welcome: "hello",
  button: "open",
  orderText: "order",
  statusText: "status",
};
const groups = [
  { id: "parent", parent: "", name: "Audio", restricted: false },
  { id: "child", parent: "parent", name: "Headphones", restricted: false },
];
const p: Product = {
  id: "p",
  category: "child",
  name: "Headphones",
  brand: "VISO",
  images: ["/img/p.webp"],
  specs: {},
  description: "",
  variants: [{ name: "a", price: 100, stock: 1 }],
  archived: false,
  hidden: false,
  restricted: false,
  isNew: true,
  popular: true,
};
const line = { id: p.id, variant: "a", price: 100, qty: 1 };
const cart = {
  key: "demo-key-1",
  items: [line],
  contact: "test",
  payment: "cash",
  delivery: "pickup",
};
let db: DatabaseSync, server: Server;
let directory: string;
const notify = vi.fn();

beforeEach(async () => {
  directory = mkdtempSync(".db-test-");
  db = new DatabaseSync(directory + "/store.db");
  notify.mockClear();
  const app = express();
  app.use(express.json(), (req, res, next) => {
    const identity = req.get("identity") || "1";
    const user = ensureUser(db, identity, "Test");
    res.locals.user = identity === "owner" ? { ...user, role: "owner" } : user;
    next();
  });
  installData(
    app,
    db,
    { settings, categories: groups, products: [p] },
    notify,
    (url) => url === "/img/p.webp",
  );
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    res
      .status(err instanceof ZodError ? 400 : (err.status ?? 500))
      .json({ error: err.message });
  };
  app.use(errors);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
});
afterEach(() => {
  server.close();
  db.close();
  rmSync(directory, { recursive: true });
});
async function request(
  path: string,
  body?: unknown,
  status = 200,
  identity = "1",
) {
  const { port } = server.address() as AddressInfo;
  const result = await fetch("http://127.0.0.1:" + port + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { identity, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await result.json();
  expect(result.status, JSON.stringify(json)).toBe(status);
  return json;
}
async function admin(route: string, body?: object, status = 200) {
  const submitted =
    body &&
    withRevision(
      "/admin" + route,
      body,
      await request("admin", undefined, 200, "owner"),
    );
  return request("admin" + route, submitted, status, "owner");
}
const quantity = async () => (await admin("")).products[0].variants[0].stock;

it("rejects unauthorized writes, scopes roles and logs changes", async () => {
  await request("admin", undefined, 403);
  await request("profile", { role: "owner" }, 400);
  await request("admin/role", { id: "1", role: "owner" }, 403);
  await admin("/role", { id: "1", role: "manager" });
  expect((await request("admin")).users).toEqual([]);
  await request("admin/settings", settings, 403);
  await request(
    "admin/bulk",
    withRevision(
      "/admin/bulk",
      { ids: ["p"], stock: 3 },
      await request("admin"),
    ),
  );
  expect(await quantity()).toBe(3);
  expect((await admin("")).audit).toHaveLength(2);
  await admin("/role", { id: "1", role: "customer" });
  await request("admin", undefined, 403);
});

it("validates age, price, variant, stock, category ancestry and maintenance", async () => {
  await request("orders", cart, 403);
  await request("profile", { adult: true });
  for (const patch of [{ price: 80 }, { variant: "none" }, { qty: 2 }]) {
    await request("orders", { ...cart, items: [{ ...line, ...patch }] }, 409);
  }
  await request(
    "orders",
    { ...cart, items: [line, { ...line, id: "missing" }] },
    404,
  );
  expect(await quantity()).toBe(1);
  await admin(
    "/categories",
    { categories: [{ ...groups[0], parent: "child" }, groups[1]] },
    400,
  );
  await admin("/categories", {
    categories: [{ ...groups[0], restricted: true }, groups[1]],
  });
  await request("orders", cart, 409);
  await admin("/categories", { categories: groups });
  await admin("/product", { ...(await admin("")).products[0], hidden: true });
  expect((await request("state")).products).toEqual([]);
  await request("orders", cart, 404);
  await admin("/product", { ...(await admin("")).products[0], hidden: false });
  await admin("/settings", { ...settings, maintenance: true });
  await request("orders", cart, 503);
  expect(await quantity()).toBe(1);
  expect(notify).not.toHaveBeenCalled();
});

it("serializes competing writes, redacts internal notes and restocks only once", async () => {
  await request("profile", { adult: true });
  const snapshot = (await admin("")).products[0];
  const [a, b] = await Promise.all([
    request("orders", cart),
    request("orders", cart),
  ]);
  expect(a.id).toBe(b.id);
  expect(a.total).toBe(100);
  expect(notify).toHaveBeenCalledTimes(1);
  await request("orders", { ...cart, key: "demo-key-2" }, 409);
  await request("orders", { ...cart, contact: "changed" }, 409);
  expect(await quantity()).toBe(0);
  expect((await request("state", undefined, 200, "2")).orders).toHaveLength(0);
  await admin("/product", snapshot, 409);
  await admin("/delete", { id: p.id }, 409);
  const update = { id: a.id, status: "cancel", note: "private" };
  await admin("/order", update);
  await admin("/order", update);
  await admin("/order", { ...update, status: "new" }, 409);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(await quantity()).toBe(1);
  expect((await admin("")).orders[0].note).toBe("private");
  await admin("/delete", { id: p.id });
  const receipt = (await request("state")).orders[0];
  expect(receipt.note).toBe("");
  expect(receipt.history).toHaveLength(2);
  expect(receipt.items[0].name).toBe("Headphones");
});

it("rejects stale changes and replayed product creation atomically", async () => {
  const snapshot = await admin("");
  const draft = { ...p, id: "", key: crypto.randomUUID() };
  await admin("/product", { ...draft, images: ["/uploads/missing.webp"] }, 400);
  await admin("/product", draft);
  await admin("/product", draft, 409);
  expect((await admin("")).products).toHaveLength(2);
  await admin("/product", p, 409);
  await admin("/bulk", { ids: ["p"], stock: 9 });
  for (const [path, body] of [
    ["/admin/bulk", { ids: ["p"], stock: 3 }],
    ["/admin/delete", { id: "p" }],
  ] as const)
    await request(
      path.slice(1),
      withRevision(path, body, snapshot),
      409,
      "owner",
    );
  await admin("/settings", { ...settings, banner: "Updated" });
  await request(
    "admin/settings",
    withRevision("/admin/settings", settings, snapshot),
    409,
    "owner",
  );
  await admin(
    "/settings",
    { ...settings, statuses: ["bad\nlabel", "done", "cancel"] },
    400,
  );
  const state = await request("state");
  expect(
    state.products.find((item: Product) => item.id === "p").variants[0].stock,
  ).toBe(9);
  expect(state.settings.banner).toBe("Updated");
  expect((await admin("")).audit).toHaveLength(3);
});

it("handles multiple variants, status renames and cancellation at the stock cap", async () => {
  await request("profile", { adult: true, favorites: ["p"] });
  const variants = [...p.variants, { name: "b", price: 50, stock: 2 }];
  await admin("/product", { ...(await admin("")).products[0], variants });
  const order = await request("orders", {
    ...cart,
    items: [line, { ...line, variant: "b", price: 50, qty: 2 }],
  });
  expect(order.total).toBe(200);
  expect(
    (await request("state")).products[0].variants.map(
      (v: { stock: number }) => v.stock,
    ),
  ).toEqual([0, 0]);
  const first = await admin("");
  await admin(
    "/product",
    { ...first.products[0], variants: [variants[0]] },
    409,
  );
  await admin("/settings", {
    ...settings,
    statuses: ["open", "issued", "void"],
  });
  const update = { id: order.id, status: "void", note: "" };
  await request(
    "admin/order",
    withRevision("/admin/order", update, first),
    409,
    "owner",
  );
  await admin("/bulk", { ids: ["p"], stock: 10_000_000 });
  await admin("/order", update);
  await admin("/settings", {
    ...settings,
    statuses: ["open", "void", "issued"],
  });
  const state = await admin("");
  expect(
    state.orders[0].history.map((h: { status: string }) => h.status),
  ).toEqual(["new", "open", "void", "issued"]);
  expect(
    state.products[0].variants.map((v: { stock: number }) => v.stock),
  ).toEqual([10_000_001, 10_000_002]);
  await admin("/product", { ...state.products[0], hidden: true });
  await admin("/delete", { id: "p" });
  expect((await request("state")).user.favorites).toEqual([]);
});

it("serves isolated customer state and invalidates on external WAL commits", async () => {
  const other = new DatabaseSync(directory + "/store.db");
  try {
    expect((await request("state")).products).toHaveLength(1);
    other.exec("BEGIN IMMEDIATE");
    other.exec(
      "UPDATE products SET data=json_set(data,'$.hidden',json('true'))",
    );
    expect((await request("state", undefined, 200, "1")).products).toHaveLength(
      1,
    );
    db.exec("PRAGMA busy_timeout=1");
    expect(() => transaction(db, () => undefined)).toThrow(/locked/);
    other.exec("COMMIT");
    expect((await request("state")).products).toHaveLength(0);
    expect((await request("state", undefined, 200, "2")).user.id).toBe("2");
    await admin("/bulk", { ids: ["p"], hidden: false });
    expect((await request("state")).products).toHaveLength(1);
    expect(db.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe(
      "ok",
    );
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    other.close();
  }
});

it("atomically migrates a beta snapshot and rejects broken or newer schemas", async () => {
  await request("profile", { adult: true });
  const { id } = await request("orders", cart);
  const old = db.prepare("SELECT * FROM orders").all();
  // Remove only the new schema objects in this synthetic test fixture.
  db.exec(`
    DROP TABLE admin_revocations;
    DROP TABLE open_items;
    DROP TABLE product_creations;
    DROP INDEX by_status;
    PRAGMA user_version=0;
    UPDATE products SET data=json_set(data,'$.variants[0].name','removed');
  `);
  const seed = { settings, categories: [], products: [] };
  expect(() => initialize(db, seed)).toThrow(/вариант/);
  expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(0);
  expect(
    db.prepare("SELECT * FROM sqlite_schema WHERE name='open_items'").get(),
  ).toBeUndefined();
  db.exec("UPDATE products SET data=json_set(data,'$.variants[0].name','a')");
  initialize(db, seed);
  initialize(db, seed);
  expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(1);
  expect(db.prepare("SELECT * FROM orders").all()).toEqual(old);
  expect(db.prepare("SELECT * FROM open_items").all()).toEqual([
    { order_id: id, product_id: "p", variant: "a" },
  ]);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe(
    "ok",
  );
  db.exec("PRAGMA user_version=2");
  expect(() => initialize(db, seed)).toThrow(/версия/);
});
