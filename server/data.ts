import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Express } from "express";
import { z } from "zod";
import type { Category, Product, Settings, Order, User } from "../contract";
import { initialize, transaction, type Seed } from "./migrations";

function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}

const now = () => new Date().toISOString();
const short = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !/\p{Cc}/u.test(value));
const price = z.number().int().min(1).max(100_000_000);
const maxStock = 10_000_000;
const stock = z.number().int().min(0);

const id = short.regex(/^[\p{L}\p{N}_-]+$/u);
const unique = (values: string[]) => new Set(values).size === values.length;
const methods = z.array(short).min(1).max(30).refine(unique);
const long = z.string().trim().max(8000);
// The admin form echoes this revision on save. Reject stale inventory snapshots
// if a checkout or another administrator changed the product in the meantime.
const revision = (p: unknown) =>
  createHash("sha256").update(JSON.stringify(p)).digest("hex");
const revisionField = z.string().regex(/^[0-9a-f]{64}$/);
function checkRevision(current: unknown, expected: string | undefined) {
  if (expected !== revision(current))
    fail("Данные изменились. Обновите страницу перед сохранением");
}
const versioned = <T>(item: T) => ({ ...item, revision: revision(item) });
const productSchema = z.object({
  revision: revisionField.optional(),
  key: z.uuid().optional(),
  id: z.union([id, z.literal("")]),
  name: short,
  brand: short,
  category: id,
  description: long,
  images: z
    .array(
      z
        .string()
        .max(300)
        .regex(
          /^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.(?:png|webp|jpe?g|avif|svg)$/,
        ),
    )
    .max(15),
  specs: z.record(short, short).refine((obj) => Object.keys(obj).length <= 100),
  variants: z
    .array(z.object({ name: short, price, stock }))
    .min(1)
    .max(100)
    .refine((rows) => unique(rows.map((v) => v.name))),
  hidden: z.boolean(),
  archived: z.boolean(),
  restricted: z.boolean(),
  isNew: z.boolean(),
  popular: z.boolean(),
});
const categorySchema = z
  .array(
    z.object({
      id,
      name: short,
      parent: z.union([id, z.literal("")]),
      restricted: z.boolean(),
    }),
  )
  .max(500)
  .refine((rows) => unique(rows.map((row) => row.id)));
const settingsSchema = z.object({
  revision: revisionField,
  logo: short,
  banner: long,
  subtitle: long,
  bannerProduct: z.union([id, z.literal("")]),
  notice: long,
  terms: long.min(1),
  support: z
    .string()
    .regex(/^[A-Za-z0-9_]{5,32}$/)
    .or(z.literal("")),
  accent: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  maintenance: z.boolean(),
  showNew: z.boolean(),
  showPopular: z.boolean(),
  payments: methods,
  delivery: methods,
  statuses: methods.refine((a) => a.length >= 3),
  welcome: long.min(1).max(3000),
  button: short,
  orderText: long.min(1).max(3000),
  statusText: long.min(1).max(3000),
});
const profileSchema = z
  .object({
    adult: z.boolean(),
    notifications: z.boolean(),
    favorites: z.array(id).max(500).refine(unique),
  })
  .partial()
  .strict();
const checkoutSchema = z.object({
  key: z
    .string()
    .min(8)
    .max(128)
    .refine((value) => !/\p{Cc}/u.test(value)),
  delivery: short,
  payment: short,
  contact: long.min(1).max(300),
  items: z
    .array(
      z.object({
        id,
        variant: short,
        price,
        qty: z.number().int().min(1).max(999),
      }),
    )
    .min(1)
    .max(100),
});
const bulkSchema = z
  .object({
    revisions: z.array(revisionField).min(1).max(1000),
    ids: z.array(id).min(1).max(1000).refine(unique),
    price: price.optional(),
    stock: stock.max(maxStock).optional(),
    hidden: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .strict();

// Only a fixed set of SQL strings is cached. User data is always bound separately.
const prepared = new WeakMap<
  DatabaseSync,
  Map<string, ReturnType<DatabaseSync["prepare"]>>
>();
function statement(db: DatabaseSync, sql: string) {
  let cache = prepared.get(db);
  if (!cache) {
    cache = new Map();
    prepared.set(db, cache);
  }
  let stmt = cache.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
    cache.set(sql, stmt);
  }
  return stmt;
}

type Collection = "config" | "users" | "products" | "orders";
function read<T>(
  db: DatabaseSync,
  table: Collection,
  key: string,
): T | undefined {
  const row = statement(db, "SELECT data FROM " + table + " WHERE id=?").get(
    key,
  );
  return row && JSON.parse(String(row.data));
}
function write(
  db: DatabaseSync,
  table: Exclude<Collection, "orders">,
  key: string,
  value: unknown,
) {
  const result = statement(
    db,
    "UPDATE " + table + " SET data=? WHERE id=?",
  ).run(JSON.stringify(value), key);
  if (!result.changes) fail("Запись больше не существует");
}
function list<T>(db: DatabaseSync, table: Collection): T[] {
  return statement(db, "SELECT data FROM " + table + " ORDER BY rowid DESC")
    .all()
    .map((row) => JSON.parse(String(row.data)));
}
export function audit(db: DatabaseSync, user: string, action: string) {
  statement(db, "INSERT INTO audit VALUES(?,?,?)").run(now(), user, action);
}
export const getSettings = (db: DatabaseSync) =>
  read<Settings>(db, "config", "settings")!;
const categories = (db: DatabaseSync) =>
  read<Category[]>(db, "config", "categories")!;
const product = (db: DatabaseSync, key: string) =>
  read<Product>(db, "products", key) ?? fail("Товар не найден", 404);
export const getUser = (db: DatabaseSync, key: string) =>
  read<User>(db, "users", key);
export function ensureUser(db: DatabaseSync, key: string, name: string): User {
  const existing = getUser(db, key);
  if (existing && (!name || existing.name === name)) return existing;
  // Update only the name even if another connection changed the role or profile.
  const user: User = {
    id: key,
    name,
    role: "customer",
    adult: false,
    notifications: true,
    favorites: [],
  };
  const row = statement(
    db,
    `INSERT INTO users (id,data) VALUES(?,?)
    ON CONFLICT(id) DO UPDATE SET data=json_set(users.data,'$.name',?)
    RETURNING data`,
  ).get(key, JSON.stringify(user), name);
  return JSON.parse(String(row!.data));
}

function productsById(db: DatabaseSync, keys: string[]) {
  const rows = statement(
    db,
    "SELECT data FROM products WHERE id IN (SELECT value FROM json_each(?))",
  ).all(JSON.stringify(keys));
  const result = new Map<string, Product>();
  for (const row of rows) {
    const p: Product = JSON.parse(String(row.data));
    result.set(p.id, p);
  }
  if (result.size !== new Set(keys).size) fail("Товар не найден", 404);
  return result;
}
function writeProducts(db: DatabaseSync, products: Map<string, Product>) {
  for (const p of products.values()) write(db, "products", p.id, p);
}

function categoryIndex(groups: Category[]) {
  return new Map(groups.map((group) => [group.id, group]));
}
function allowed(groups: Map<string, Category>, category: string) {
  const visited = new Set<string>();
  let permitted = true;
  while (category) {
    const group = groups.get(category);
    if (!group || visited.has(category))
      fail("Проверьте родительские категории", 400);
    if (group.restricted) permitted = false;
    visited.add(category);
    category = group.parent;
  }
  return permitted;
}

function receipt(order: Order): Order {
  return { ...order, note: "" };
}
function saveOrder(db: DatabaseSync, order: Order) {
  statement(db, "UPDATE orders SET data=? WHERE id=?").run(
    JSON.stringify(order),
    order.id,
  );
}

function checkout(db: DatabaseSync, user: User, body: unknown) {
  const input = checkoutSchema.parse(body);
  const existing = statement(
    db,
    "SELECT data FROM orders WHERE customer=? AND key=?",
  ).get(user.id, input.key);
  if (existing) {
    const order: Order = JSON.parse(String(existing.data));
    const { items, delivery, payment, contact } = input;
    if (
      order.delivery !== delivery ||
      order.payment !== payment ||
      order.contact !== contact ||
      items.length !== order.items.length ||
      items.some((v, i) => {
        const line = order.items[i];
        return (
          line.id !== v.id ||
          line.variant !== v.variant ||
          line.price !== v.price ||
          line.qty !== v.qty
        );
      })
    )
      fail("Этот ключ уже использован для другого заказа");
    return { order, created: false };
  }
  const settings = getSettings(db);
  if (settings.maintenance) fail("В магазине технические работы", 503);
  if (!getUser(db, user.id)?.adult) fail("Подтвердите совершеннолетие", 403);
  if (
    !settings.payments.includes(input.payment) ||
    !settings.delivery.includes(input.delivery)
  )
    fail("Способ оплаты или получения больше недоступен");
  const groups = categoryIndex(categories(db));
  const products = productsById(
    db,
    input.items.map((line) => line.id),
  );
  const seen = new Set<string>();
  const items = input.items.map((line) => {
    const key = JSON.stringify([line.id, line.variant]);
    if (seen.has(key)) fail("В заказе повторяется позиция", 400);
    seen.add(key);
    const p = products.get(line.id)!;
    if (p.hidden || p.archived) fail("Товар не найден", 404);
    if (p.restricted || !allowed(groups, p.category))
      fail("Дистанционный заказ недоступен для товара «" + p.name + "»");
    const variant = p.variants.find((v) => v.name === line.variant);
    if (!variant || variant.stock < line.qty)
      fail("Недостаточно товара «" + p.name + "»");
    if (line.price !== variant.price) fail("Цена изменилась. Обновите корзину");
    variant.stock -= line.qty;
    return { ...line, name: p.name };
  });
  writeProducts(db, products);
  const created = now();
  const status = settings.statuses[0];
  const order: Order = {
    id: randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase(),
    userId: user.id,
    name: user.name,
    items,
    total: items.reduce((sum, v) => sum + v.price * v.qty, 0),
    status,
    delivery: input.delivery,
    payment: input.payment,
    contact: input.contact,
    note: "",
    created,
    history: [{ status, date: created }],
  };
  statement(db, "INSERT INTO orders VALUES(?,?,?,?)").run(
    order.id,
    user.id,
    input.key,
    JSON.stringify(order),
  );
  statement(
    db,
    `INSERT INTO open_items(order_id, product_id, variant)
    SELECT ?, json_extract(value,'$.id'), json_extract(value,'$.variant')
    FROM json_each(?)`,
  ).run(order.id, JSON.stringify(items));
  return { order, created: true };
}

function checkOpenOrders(db: DatabaseSync, key: string, variants: string[]) {
  if (
    statement(
      db,
      `SELECT 1 FROM open_items WHERE product_id=?
    AND variant NOT IN (SELECT value FROM json_each(?)) LIMIT 1`,
    ).get(key, JSON.stringify(variants))
  )
    fail(
      "Этот вариант входит в активный заказ. Завершите заказ или скройте товар",
    );
}

function updateSettings(db: DatabaseSync, value: unknown) {
  const { revision: expected, ...settings } = settingsSchema.parse(value);
  const current = getSettings(db);
  checkRevision(current, expected);
  if (settings.bannerProduct) product(db, settings.bannerProduct);
  const old = current.statuses;
  const next = settings.statuses;
  if (JSON.stringify(old) !== JSON.stringify(next)) {
    const changes: [string, string][] = [];
    const used = statement(
      db,
      "SELECT DISTINCT json_extract(data,'$.status') AS status FROM orders",
    ).all();
    for (const row of used) {
      // Preserve the meaning of terminal states when the owner edits their labels.
      const previous = String(row.status);
      const offset = old.indexOf(previous) - old.length;
      const status =
        offset >= -2
          ? next.at(offset)
          : next.slice(0, -2).includes(previous)
            ? previous
            : old.length === next.length
              ? next.at(offset)
              : undefined;
      if (!status)
        fail(
          "Статус используется в активных заказах. Сначала переведите их в другой статус",
        );
      if (previous !== status) changes.push([previous, status]);
    }
    // A single statement handles swapped labels and avoids materialising order history in JS.
    if (changes.length)
      statement(
        db,
        `
      UPDATE orders SET data=json_set(orders.data,
        '$.status', json_extract(change.value,'$[1]'),
        '$.history[#]', json_object('status',json_extract(change.value,'$[1]'),'date',?))
      FROM json_each(?) AS change
      WHERE json_extract(orders.data,'$.status')=json_extract(change.value,'$[0]')
    `,
      ).run(now(), JSON.stringify(changes));
  }
  write(db, "config", "settings", settings);
}

function updateOrder(db: DatabaseSync, body: unknown) {
  const {
    id: key,
    status,
    note,
    revision: expected,
  } = z
    .object({ id, status: short, note: long, revision: revisionField })
    .parse(body);
  const order = read<Order>(db, "orders", key) ?? fail("Заказ не найден", 404);
  const statuses = getSettings(db).statuses;
  checkRevision([order, statuses], expected);
  if (!statuses.includes(status)) fail("Проверьте статус", 400);
  const changed = status !== order.status;
  if (changed) {
    if (statuses.slice(-2).includes(order.status)) fail("Заказ уже закрыт");
    if (status === statuses.at(-1)) {
      const products = productsById(
        db,
        order.items.map((line) => line.id),
      );
      for (const line of order.items) {
        const p = products.get(line.id)!;
        const variant = p.variants.find((v) => v.name === line.variant);
        if (!variant) fail("Не удалось вернуть остаток");
        variant.stock += line.qty;
        if (!Number.isSafeInteger(variant.stock))
          fail("Слишком большой остаток");
      }
      writeProducts(db, products);
    }
    if (statuses.slice(-2).includes(status))
      statement(db, "DELETE FROM open_items WHERE order_id=?").run(key);
    order.status = status;
    order.history.push({ status, date: now() });
  }
  order.note = note;
  saveOrder(db, order);
  return { order, changed };
}

export function installData(
  app: Express,
  db: DatabaseSync,
  seed: Seed,
  notify: (order: Order, created: boolean) => void,
  imageExists: (url: string) => boolean = () => true,
) {
  initialize(db, seed);
  const shared = () => ({
    settings: getSettings(db),
    categories: categories(db),
    products: list<Product>(db, "products"),
  });

  // Only public catalog fields are cached. Own commits invalidate below,
  // PRAGMA data_version catches commits from other connections.
  let catalog: { version: number; prefix: string } | undefined;
  app.get("/api/state", (_req, res) => {
    const user: User = res.locals.user;
    const payload = transaction(
      db,
      () => {
        const version = Number(
          statement(db, "PRAGMA data_version").get()?.data_version,
        );
        if (!catalog || version !== catalog.version) {
          const state = shared();
          const products = state.settings.maintenance
            ? []
            : state.products.filter((p) => !p.hidden && !p.archived);
          catalog = {
            version,
            prefix: JSON.stringify({ ...state, products }).slice(0, -1),
          };
        }
        const orders = statement(
          db,
          "SELECT data FROM orders WHERE customer=? ORDER BY rowid DESC",
        )
          .all(user.id)
          .map((row) => receipt(JSON.parse(String(row.data))));
        return (
          catalog.prefix +
          ',"user":' +
          JSON.stringify(user) +
          ',"orders":' +
          JSON.stringify(orders) +
          "}"
        );
      },
      true,
    );
    res.type("json").send(payload);
  });

  app.post("/api/profile", (req, res) => {
    const user: User = res.locals.user;
    const patch = profileSchema.parse(req.body);
    const updated = transaction(db, () => {
      const current =
        getUser(db, user.id) ?? fail("Пользователь не найден", 401);
      if (patch.favorites?.length) {
        const ids = statement(
          db,
          `SELECT id FROM products WHERE id IN (SELECT value FROM json_each(?))
          AND NOT json_extract(data,'$.hidden') AND NOT json_extract(data,'$.archived')`,
        ).all(JSON.stringify(patch.favorites));
        const visible = new Set(ids.map((row) => row.id));
        patch.favorites = patch.favorites.filter((key) => visible.has(key));
      }
      const next = { ...current, ...patch };
      write(db, "users", user.id, next);
      return next;
    });
    res.json(updated);
  });

  app.post("/api/orders", (req, res) => {
    const { order, created } = transaction(db, () =>
      checkout(db, res.locals.user, req.body),
    );
    if (created) catalog = undefined;
    res.json(receipt(order));
    if (created) notify(receipt(order), true);
  });

  app.use("/api/admin", (_req, res, next) => {
    if (!["owner", "manager"].includes(res.locals.user?.role))
      fail("Недостаточно прав", 403);
    next();
  });
  app.get("/api/admin", (_req, res) => {
    const user: User = res.locals.user;
    const owner = user.role === "owner";
    const payload = transaction(
      db,
      () => {
        const users = owner
          ? list<User>(db, "users")
              .filter((u) => u.id !== "owner")
              .map(versioned)
          : [];
        const auditRows = owner
          ? statement(
              db,
              "SELECT * FROM audit ORDER BY rowid DESC LIMIT 1000",
            ).all()
          : [];
        const state = shared();
        return {
          ...state,
          revisions: {
            settings: revision(state.settings),
            categories: revision(state.categories),
          },
          products: state.products.map(versioned),
          user,
          users,
          audit: auditRows,
          orders: list<Order>(db, "orders").map((order) => ({
            ...order,
            revision: revision([order, state.settings.statuses]),
          })),
        };
      },
      true,
    );
    res.json(payload);
  });

  type Action = { message: string; updated?: Order };
  function mutation(
    route: string,
    run: (body: unknown, user: User) => Action,
    ownerOnly = false,
  ) {
    app.post("/api/admin/" + route, (req, res) => {
      const user: User = res.locals.user;
      if (ownerOnly && user.role !== "owner")
        fail("Доступно только владельцу", 403);
      const result = transaction(db, () => {
        if (user.role === "manager" && getUser(db, user.id)?.role !== "manager")
          fail("Недостаточно прав", 403);
        const action = run(req.body, user);
        audit(db, user.id, action.message);
        return action;
      });
      if (route !== "role") catalog = undefined;
      res.json({ ok: true });
      if (result.updated) notify(receipt(result.updated), false);
    });
  }
  mutation("product", (body, actor) => {
    const { revision: expected, key, ...p } = productSchema.parse(body);
    if (!p.images.every(imageExists)) fail("Фотография товара не найдена", 400);
    const current = p.id ? product(db, p.id) : undefined;
    // A cancellation can temporarily raise stock above the admin input limit.
    // Always permit restocking and subsequent edits that keep or reduce it.
    for (const variant of p.variants) {
      if (
        variant.stock > maxStock &&
        variant.stock >
          (current?.variants.find((v) => v.name === variant.name)?.stock ?? 0)
      )
        fail("Превышен максимальный остаток", 400);
    }
    if (current) {
      checkRevision(current, expected);
      checkOpenOrders(
        db,
        p.id,
        p.variants.map((v) => v.name),
      );
    } else {
      if (!key) fail("Для нового товара требуется ключ", 400);
      if (
        !statement(
          db,
          "INSERT INTO product_creations(creator,key) VALUES(?,?) ON CONFLICT DO NOTHING",
        ).run(actor.id, key).changes
      )
        fail("Товар уже добавлен. Обновите страницу");
      p.id = randomUUID();
    }
    allowed(categoryIndex(categories(db)), p.category);
    if (current) write(db, "products", p.id, p);
    else
      statement(db, "INSERT INTO products(id,data) VALUES(?,?)").run(
        p.id,
        JSON.stringify(p),
      );
    return {
      message:
        (current ? "Изменён товар " : "Добавлен товар ") + p.name + " #" + p.id,
    };
  });
  mutation("delete", (body) => {
    const { id: key, revision: expected } = z
      .object({ id, revision: revisionField })
      .parse(body);
    const p = product(db, key);
    checkRevision(p, expected);
    checkOpenOrders(db, key, []);
    statement(db, "DELETE FROM products WHERE id=?").run(key);
    statement(
      db,
      `UPDATE users SET data=json_set(data,'$.favorites',
      json((SELECT json_group_array(value) FROM json_each(users.data,'$.favorites') WHERE value<>?)))
      WHERE EXISTS (SELECT 1 FROM json_each(users.data,'$.favorites') WHERE value=?)`,
    ).run(key, key);
    const settings = getSettings(db);
    if (settings.bannerProduct === key)
      write(db, "config", "settings", { ...settings, bannerProduct: "" });
    return { message: "Удалён товар " + p.name + " #" + key };
  });
  mutation("bulk", (body) => {
    const { ids, revisions, price, stock, hidden, archived } =
      bulkSchema.parse(body);
    if (
      revisions.length !== ids.length ||
      [price, stock, hidden, archived].every((v) => v === undefined)
    )
      fail("Укажите изменения и версии товаров", 400);
    const products = productsById(db, ids);
    for (const [i, key] of ids.entries()) {
      const p = products.get(key)!;
      checkRevision(p, revisions[i]);
      p.hidden = hidden ?? p.hidden;
      p.archived = archived ?? p.archived;
      for (const v of p.variants) {
        v.price = price ?? v.price;
        v.stock = stock ?? v.stock;
      }
    }
    writeProducts(db, products);
    return {
      message:
        "Массовое редактирование товаров (" +
        ids.length +
        "): " +
        ids.join(", "),
    };
  });
  mutation("categories", (body) => {
    const { categories: groups, revision: expected } = z
      .object({ categories: categorySchema, revision: revisionField })
      .parse(body);
    checkRevision(categories(db), expected);
    const index = categoryIndex(groups);
    for (const group of groups) allowed(index, group.id);
    for (const p of statement(
      db,
      "SELECT DISTINCT json_extract(data,'$.category') AS category FROM products",
    ).all()) {
      if (!index.has(String(p.category)))
        fail("Сначала перенесите товары в другую категорию");
    }
    write(db, "config", "categories", groups);
    return { message: "Обновлены категории" };
  });
  mutation(
    "settings",
    (body) => {
      updateSettings(db, body);
      return { message: "Изменены настройки магазина" };
    },
    true,
  );
  mutation("order", (body) => {
    const { order, changed } = updateOrder(db, body);
    return {
      message:
        "Заказ #" + order.id + " · " + (changed ? order.status : "комментарий"),
      updated: changed ? order : undefined,
    };
  });
  mutation(
    "role",
    (body) => {
      const {
        id: key,
        role,
        revision: expected,
      } = z
        .object({
          id: z.string().regex(/^[1-9]\d{0,19}$/),
          role: z.enum(["customer", "manager"]),
          revision: revisionField,
        })
        .parse(body);
      const user = getUser(db, key) ?? fail("Пользователь не найден", 404);
      checkRevision(user, expected);
      if (user.role === "owner") fail("Роль владельца защищена", 403);
      write(db, "users", key, { ...user, role });
      return { message: "Изменена роль " + key + " → " + role };
    },
    true,
  );
}
