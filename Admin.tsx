import { useDialog } from "./useDialog";
import { useEffect, useState, type ReactNode } from "react";
import {
  ChartColumn,
  ShoppingBag,
  Boxes,
  Layers,
  SlidersHorizontal,
  Users,
  History,
  RefreshCw,
  LogOut,
  ArrowUpRight,
  Download,
  X,
  Plus,
  Trash2,
  LockKeyhole,
  ChevronRight,
} from "lucide-react";
import type {
  AdminState,
  Category,
  Order,
  Product,
  Settings,
} from "../contract";
import { api, ApiError } from "./api";
import { withRevision } from "../contract";
import "./admin.css";

type Save = (path: string, body: object) => Promise<boolean>;
type Props = { data: AdminState; save: Save; busy: boolean; error: string };
const pages = [
  "Аналитика",
  "Заказы",
  "Товары",
  "Категории",
  "Витрина",
  "Команда",
  "Журнал",
];
const icons = [
  ChartColumn,
  ShoppingBag,
  Boxes,
  Layers,
  SlidersHorizontal,
  Users,
  History,
];
const price = (n: number) => Math.round(n).toLocaleString("ru-RU") + " ₽";
const date = (s: string) =>
  new Date(s).toLocaleString("ru-RU", {
    dateStyle: "short",
    timeStyle: "short",
  });
const stock = (p: Product) => p.variants.reduce((a, v) => a + v.stock, 0);
const match = (term: string, ...parts: string[]) =>
  parts.join(" ").toLowerCase().includes(term.trim().toLowerCase());
function download(name: string, rows: (string | number)[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell).replace(/"/g, '""');
          return '"' + (/^\s*[=+@-]/.test(value) ? "'" : "") + value + '"';
        })
        .join(";"),
    )
    .join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
  );
  link.download = name + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
function Check({
  value,
  label,
  on,
}: {
  value: boolean;
  label: string;
  on: (v: boolean) => void;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => on(e.target.checked)}
      />
      {label}
    </label>
  );
}
function SaveButton({ busy }: { busy: boolean }) {
  return (
    <button type="submit" className="primary" disabled={busy}>
      {busy ? "Сохраняем…" : "Сохранить"}
    </button>
  );
}
function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useDialog();
  return (
    <dialog aria-label={title} ref={ref} onCancel={close}>
      <div className="stack">
        <div className="row between">
          <h2>{title}</h2>
          <button aria-label="Закрыть" onClick={close}>
            <X size={17} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
function Table({
  headers,
  children,
  empty,
}: {
  headers: string[];
  children: ReactNode[];
  empty: boolean;
}) {
  const [limit, setLimit] = useState(100);
  return (
    <div
      className="scroll"
      tabIndex={0}
      role="region"
      aria-label={headers.filter(Boolean).join(", ")}
    >
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children.slice(0, limit)}</tbody>
      </table>
      {children.length > limit && (
        <button onClick={() => setLimit(limit + 100)}>Показать ещё</button>
      )}
      {empty && <p className="empty">Нет данных для отображения</p>}
    </div>
  );
}
export default function Admin() {
  const [data, setData] = useState<AdminState>();
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function load() {
    const state = await api<AdminState>("/admin");
    setData(state);
    if (state.user.role !== "owner") setPage((p) => (p >= 4 ? 0 : p));
  }
  useEffect(() => {
    const recheck = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    window.addEventListener("pageshow", recheck);
    load()
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 401)) setError(e.message);
      })
      .finally(() => setBusy(false));
    return () => window.removeEventListener("pageshow", recheck);
  }, []);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => setNotice(""), 2500);
      return () => clearTimeout(t);
    }
  }, [notice]);
  const save = async (path: string, body: object) => {
    if (busy) return false;
    setBusy(true);
    setError("");
    setNotice("");
    let saved = false;
    try {
      if (path) {
        await api(path, withRevision(path, body, data));
        saved = true;
      }
      if (path === "/logout") {
        location.replace("/");
        return true;
      }
      await load();
      if (path.startsWith("/admin")) setNotice("Изменения сохранены");
      return true;
    } catch (e) {
      if (e instanceof ApiError && [401, 403].includes(e.status)) {
        setData(undefined);
        setPage(0);
      }
      setError(
        (saved ? "Действие выполнено. Обновите страницу. " : "") +
          (e as Error).message,
      );
      return saved;
    } finally {
      setBusy(false);
    }
  };
  if (!data)
    return (
      <div className="adm">
        <form
          aria-label="Вход в панель"
          className="login stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save("/login", {
              password: new FormData(e.currentTarget).get("password"),
            });
          }}
        >
          <LockKeyhole color="#7146de" />
          <div>
            <h1>VISO</h1>
            <p className="dim">Управление магазином</p>
          </div>
          <label>
            Пароль
            <input
              required
              autoComplete="current-password"
              name="password"
              type="password"
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button disabled={busy} className="primary">
            {busy ? "Проверяем доступ…" : "Войти"}
          </button>
          <a href="/">Вернуться в магазин</a>
        </form>
      </div>
    );
  const View = [Analytics, Orders, Products, Categories, Store, Team, Audit][
    page
  ];
  const owner = data.user.role === "owner";
  return (
    <div className="adm">
      <aside>
        <div className="brand">
          VISO <small>ADMIN</small>
        </div>
        <nav>
          {pages.slice(0, owner ? 7 : 4).map((title, i) => {
            const Icon = icons[i];
            return (
              <button
                key={title}
                className={page === i ? "on" : ""}
                aria-current={page === i ? "page" : undefined}
                disabled={busy}
                onClick={() => {
                  setPage(i);
                  setError("");
                  window.scrollTo(0, 0);
                }}
              >
                <Icon size={18} />
                {title}
              </button>
            );
          })}
        </nav>
        <div className="foot">
          <a href="/">
            Магазин <ArrowUpRight size={16} />
          </a>
          <button disabled={busy} onClick={() => save("/logout", {})}>
            <LogOut size={16} />
            Выйти
          </button>
        </div>
      </aside>
      <main className="stack">
        <header className="row between">
          <div>
            <small>
              {owner ? "Владелец" : "Менеджер"} · {data.user.name}
            </small>
            <h1>{pages[page]}</h1>
          </div>
          <button
            title="Обновить данные"
            aria-label="Обновить данные"
            disabled={busy}
            onClick={() => save("", {})}
          >
            <RefreshCw size={17} />
          </button>
        </header>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {notice && (
          <div className="notice" role="status">
            {notice}
          </div>
        )}
        <View
          key={
            page === 4
              ? data.revisions.settings
              : page === 3
                ? data.revisions.categories
                : page
          }
          data={data}
          busy={busy}
          save={save}
          error={error}
        />
      </main>
    </div>
  );
}

function Analytics({
  data: { orders, users, user, products, settings },
}: Props) {
  const [days, setDays] = useState(7);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days + 1);
  const selected = orders.filter((o) => new Date(o.created) >= start);
  const active = selected.filter((o) => o.status !== settings.statuses.at(-1));
  const revenue = active.reduce((a, o) => a + o.total, 0);
  const stats: [string, string | number][] = [
    ["Выручка", price(revenue)],
    ["Заказы", selected.length],
    ["Средний чек", price(revenue / (active.length || 1))],
    ["Отмены", selected.length - active.length],
  ];
  if (user.role === "owner")
    stats.push([
      "Всего клиентов",
      users.filter((u) => u.role === "customer").length,
    ]);
  const dailyCounts = new Map<string, number>();
  for (const order of selected) {
    const day = new Date(order.created).toDateString();
    dailyCounts.set(day, (dailyCounts.get(day) ?? 0) + 1);
  }
  const timeline = Array.from({ length: days }, (_, i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    return {
      label: d.toLocaleDateString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
      }),
      count: dailyCounts.get(d.toDateString()) ?? 0,
    };
  });
  const peak = Math.max(1, ...timeline.map((t) => t.count));
  const counts = new Map<string, number>(),
    names = new Map(products.map((p) => [p.id, p.name]));
  active.forEach((o) =>
    o.items.forEach((i) => {
      counts.set(i.id, (counts.get(i.id) || 0) + i.qty);
      if (!names.has(i.id)) names.set(i.id, i.name);
    }),
  );
  const sold = [...counts].sort((a, b) => b[1] - a[1]);
  const stocks = products
    .filter((p) => !p.archived)
    .sort((a, b) => stock(a) - stock(b));
  return (
    <>
      <div className="row tools between">
        <select
          aria-label="Период"
          value={days}
          onChange={(e) => setDays(+e.target.value)}
        >
          {[7, 14, 30, 90].map((n) => (
            <option key={n} value={n}>
              {n} дней
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            download("analytics", [
              ["Дней", days],
              ...stats,
              ["Дата", "Заказов"],
              ...timeline.map((t) => [t.label, t.count]),
              ["Товар", "Заказано"],
              ...sold.map(([id, n]) => [names.get(id)!, n]),
              ["Товар", "Остаток"],
              ...stocks.map((p) => [p.name, stock(p)]),
            ])
          }
        >
          <Download size={16} />
          CSV
        </button>
      </div>
      <div className="kpis">
        {stats.map(([label, value]) => (
          <div key={label} className="card">
            <small>{label}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <p className="dim">
        Выручка и средний чек по сумме заказов без отмен. Остатки и число
        клиентов на текущий момент.
      </p>
      <section className="card">
        <h2>Заказы по дням</h2>
        <div
          className="bars"
          tabIndex={0}
          role="region"
          aria-label="Заказы по дням"
        >
          {timeline.map((t) => (
            <div className="bar" key={t.label}>
              {t.count}
              <i style={{ height: 4 + (130 * t.count) / peak }} />
              {t.label}
            </div>
          ))}
        </div>
      </section>
      <div className="grid">
        <section className="card stack">
          <h2>Популярные товары</h2>
          {sold.length === 0 && (
            <p className="dim">Пока нет продаж за период</p>
          )}
          {sold.map(([id, n]) => (
            <div key={id}>
              <div className="row between">
                {names.get(id)}
                <b>{n} шт.</b>
              </div>
              <progress aria-label={names.get(id)} max={sold[0][1]} value={n} />
            </div>
          ))}
        </section>
        <section className="card">
          <h2>Остатки</h2>
          <Table headers={["Товар", "Шт."]} empty={!stocks.length}>
            {stocks.map((p) => (
              <tr key={p.id}>
                <td className="wrap">{p.name}</td>
                <td>{stock(p)}</td>
              </tr>
            ))}
          </Table>
        </section>
      </div>
    </>
  );
}
function Orders({
  data: {
    orders,
    settings: { statuses },
  },
  save,
  busy,
  error,
}: Props) {
  const [query, search] = useState(""),
    [status, filter] = useState(""),
    [order, edit] = useState<Order>();
  const rows = orders.filter(
    (o) =>
      (!status || status === o.status) &&
      match(query, o.name, o.contact, o.id, o.userId),
  );
  const fields = ["Номер", "Дата", "Клиент", "Сумма", "Статус"];
  return (
    <>
      <div className="row tools">
        <input
          type="search"
          aria-label="Номер, клиент, контакт"
          placeholder="Номер, клиент, контакт"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Фильтр по статусу"
          value={status}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">Все статусы</option>
          {statuses.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button
          onClick={() =>
            download("orders", [
              [...fields, "Доставка", "Оплата", "Контакт", "Состав"],
              ...rows.map((o) => [
                o.id,
                date(o.created),
                o.name,
                o.total,
                o.status,
                o.delivery,
                o.payment,
                o.contact,
                o.items
                  .map((i) => i.name + " " + i.variant + " × " + i.qty)
                  .join(", "),
              ]),
            ])
          }
        >
          <Download size={16} />
          CSV
        </button>
      </div>
      <div className="card">
        <Table headers={fields} empty={!rows.length}>
          {rows.map((o) => (
            <tr data-open key={o.id} onClick={() => !busy && edit(o)}>
              <td>
                <button disabled={busy}>{o.id}</button>
              </td>
              <td>{date(o.created)}</td>
              <td>{o.name}</td>
              <td>{price(o.total)}</td>
              <td>
                <span
                  className={
                    "badge " +
                    (o.status === statuses.at(-1)
                      ? "gray"
                      : o.status === statuses.at(-2)
                        ? "green"
                        : "")
                  }
                >
                  {o.status}
                </span>
              </td>
            </tr>
          ))}
        </Table>
      </div>
      {order && (
        <Dialog title={"Заказ " + order.id} close={() => edit(undefined)}>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                order.status === statuses.at(-1) &&
                orders.find((o) => o.id === order.id)?.status !==
                  order.status &&
                !confirm("Отменить заказ? Вернуть его в работу будет нельзя.")
              )
                return;
              if (
                await save("/admin/order", {
                  id: order.id,
                  status: order.status,
                  note: order.note,
                })
              )
                edit(undefined);
            }}
          >
            <div>
              <b>{order.name}</b>{" "}
              {/^\d+$/.test(order.userId) && (
                <a href={"tg://user?id=" + order.userId}>Telegram ↗</a>
              )}
              <p>{order.contact}</p>
              <small>
                {order.delivery} · {order.payment}
              </small>
            </div>
            {order.items.map((i, k) => (
              <div className="row between line" key={k}>
                <div>
                  {i.name} · {i.variant}
                </div>
                <b>
                  {i.qty} × {price(i.price)}
                </b>
              </div>
            ))}
            <h2>Итого {price(order.total)}</h2>
            <label>
              Статус
              <select
                value={order.status}
                disabled={statuses
                  .slice(-2)
                  .includes(orders.find((o) => o.id === order.id)!.status)}
                onChange={(e) => edit({ ...order, status: e.target.value })}
              >
                {statuses.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Внутренний комментарий
              <textarea
                value={order.note}
                onChange={(e) => edit({ ...order, note: e.target.value })}
              />
            </label>
            <div>
              <b>История статусов</b>
              {order.history.map((h, k) => (
                <p key={k}>
                  {date(h.date)} · {h.status}
                </p>
              ))}
            </div>
            <div className="actions">
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              <SaveButton busy={busy} />
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
function Products(props: Props) {
  const {
    data: { products, categories },
    save,
    busy,
    error,
  } = props;
  const [query, search] = useState(""),
    [view, setView] = useState(""),
    [product, edit] = useState<Product>();
  const [ids, select] = useState<string[]>([]),
    [bulk, setBulk] = useState(false);
  const rows = products.filter(
    (p) =>
      match(query, p.name, p.brand, p.id) &&
      (view === "all" ||
        (view === "archive"
          ? p.archived
          : !p.archived && (!view || p.hidden === (view === "hidden")))),
  );
  const selectedIds = new Set(ids);
  const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
  const all = rows.length > 0 && rows.every((p) => selectedIds.has(p.id));
  const create = () =>
    edit({
      id: "",
      key: crypto.randomUUID(),
      name: "",
      brand: "",
      description: "",
      category: categories[0]?.id || "",
      images: [],
      specs: {},
      variants: [{ name: "Стандарт", stock: 0, price: 1 }],
      hidden: false,
      restricted: false,
      archived: false,
      isNew: true,
      popular: false,
    });
  return (
    <>
      <div className="row tools">
        <input
          type="search"
          aria-label="Название, бренд или ID"
          placeholder="Название, бренд или ID"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Показать товары"
          value={view}
          onChange={(e) => setView(e.target.value)}
        >
          <option value="">Без архива</option>
          <option value="live">На витрине</option>
          <option value="hidden">Скрытые</option>
          <option value="archive">В архиве</option>
          <option value="all">Все товары</option>
        </select>
        <button className="primary" disabled={busy} onClick={create}>
          <Plus size={16} />
          Добавить товар
        </button>
      </div>
      {ids.length > 0 && (
        <div className="row">
          <button disabled={busy} onClick={() => setBulk(true)}>
            Изменить выбранные ({ids.length})
          </button>
          <button onClick={() => select([])}>Снять выделение</button>
        </div>
      )}
      <div className="card">
        <Check
          label="Выбрать все в списке"
          value={all}
          on={(v) => select(v ? rows.map((p) => p.id) : [])}
        />
        <Table
          empty={!rows.length}
          headers={["", "Товар", "Категория", "Цена от", "Шт.", "Доступ", " "]}
        >
          {rows.map((p) => (
            <tr data-open key={p.id} onClick={() => !busy && edit(p)}>
              <td onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label={"Выбрать " + p.name}
                  checked={selectedIds.has(p.id)}
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...ids, p.id]
                        : ids.filter((i) => i !== p.id),
                    )
                  }
                />
              </td>
              <td>
                <div className="row">
                  {p.images[0] && (
                    <img
                      className="thumb"
                      loading="lazy"
                      src={p.images[0]}
                      alt=""
                    />
                  )}
                  <b>{p.name}</b>
                </div>
              </td>
              <td>{categoryNames.get(p.category)}</td>
              <td>{price(Math.min(...p.variants.map((v) => v.price)))}</td>
              <td>{stock(p)}</td>
              <td>
                <span
                  className={
                    "badge " + (p.archived || p.hidden ? "gray" : "green")
                  }
                >
                  {p.archived ? "В архиве" : p.hidden ? "Скрыт" : "На витрине"}
                </span>
              </td>
              <td>
                <button disabled={busy} aria-label={"Изменить " + p.name}>
                  <ChevronRight size={16} />
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </div>
      {bulk && (
        <Dialog
          title={"Массовое изменение · " + ids.length}
          close={() => setBulk(false)}
        >
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const body: Record<string, unknown> = { ids };
              new FormData(e.currentTarget).forEach((v, k) => {
                if (v)
                  body[k] =
                    k === "hidden" || k === "archived"
                      ? v === "yes"
                      : Number(v);
              });
              if (Object.keys(body).length === 1)
                return alert("Укажите изменения");
              if (
                confirm("Применить изменения ко всем выбранным товарам?") &&
                (await save("/admin/bulk", body))
              ) {
                select([]);
                setBulk(false);
              }
            }}
          >
            <p>Пустые поля сохраняют текущие значения.</p>
            <label>
              Цена каждого варианта, ₽
              <input type="number" min="1" name="price" />
            </label>
            <label>
              Остаток каждого варианта
              <input type="number" min="0" name="stock" />
            </label>
            <label>
              Видимость
              <select name="hidden">
                <option value="">Без изменений</option>
                <option value="yes">Скрыть</option>
                <option value="no">Показать</option>
              </select>
            </label>
            <label>
              Архив
              <select name="archived">
                <option value="">Без изменений</option>
                <option value="yes">Архивировать</option>
                <option value="no">Восстановить</option>
              </select>
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <SaveButton busy={busy} />
          </form>
        </Dialog>
      )}
      {product && (
        <ProductForm
          {...props}
          product={product}
          close={() => {
            edit(undefined);
            select([]);
          }}
        />
      )}
    </>
  );
}
function ProductForm({
  product,
  close,
  save,
  error,
  busy,
  data: { categories },
}: Props & { product: Product; close: () => void }) {
  const [p, set] = useState(product),
    [specs, change] = useState(Object.entries(product.specs));
  const [uploading, upload] = useState(false),
    [issue, warn] = useState("");
  function update(patch: Partial<Product>) {
    set((old) => ({ ...old, ...patch }));
  }
  async function photos(files: File[]) {
    upload(true);
    warn("");
    try {
      if (files.length + p.images.length > 15) throw Error("До 15 фотографий");
      for (const file of files) {
        if (file.size > 8 * 1024 * 1024)
          throw Error("Фото должно быть до 8 МБ");
        const image = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(Error("Не удалось прочитать файл"));
          reader.readAsDataURL(file);
        });
        const { url } = await api<{ url: string }>("/admin/upload", { image });
        set((old) => ({ ...old, images: [...old.images, url] }));
      }
    } catch (e) {
      if (e instanceof ApiError && [401, 403].includes(e.status)) {
        location.reload();
        return;
      }
      warn((e as Error).message);
    } finally {
      upload(false);
    }
  }
  return (
    <Dialog
      title={p.id ? "Редактирование товара" : "Новый товар"}
      close={close}
    >
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (uploading || busy) return;
          if (new Set(specs.map(([k]) => k.trim())).size !== specs.length)
            return warn("Используйте разные названия характеристик");
          warn("");
          if (
            await save("/admin/product", {
              ...p,
              specs: Object.fromEntries(specs),
            })
          )
            close();
        }}
      >
        <label>
          Название
          <input
            required
            maxLength={120}
            value={p.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <div className="grid">
          <label>
            Бренд
            <input
              required
              maxLength={120}
              value={p.brand}
              onChange={(e) => update({ brand: e.target.value })}
            />
          </label>
          <label>
            Категория
            <select
              required
              value={p.category}
              onChange={(e) => update({ category: e.target.value })}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!categories.length && <p>Сначала создайте категорию</p>}
        <label>
          Описание
          <textarea
            value={p.description}
            onChange={(e) => update({ description: e.target.value })}
          />
        </label>
        <label>
          Фотографии · до 15
          <input
            disabled={uploading}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/avif"
            onChange={(e) => {
              void photos(Array.from(e.target.files || []));
              e.target.value = "";
            }}
          />
        </label>
        <div className="photos">
          {p.images.map((image, i) => (
            <button
              type="button"
              aria-label={"Убрать фото " + (i + 1)}
              key={i}
              onClick={() =>
                update({ images: p.images.filter((_, k) => k !== i) })
              }
            >
              <img src={image} alt="" />
              <X size={15} />
            </button>
          ))}
        </div>
        {p.variants.map((v, i) => (
          <div className="variant" key={i}>
            {(["name", "price", "stock"] as const).map((field, k) => (
              <label key={field}>
                {["Вариант", "Цена, ₽", "Шт."][k]}
                <input
                  required
                  type={k ? "number" : "text"}
                  min={k === 1 ? 1 : 0}
                  value={v[field]}
                  onChange={(e) =>
                    update({
                      variants: p.variants.map((row, j) =>
                        j === i
                          ? {
                              ...row,
                              [field]: k
                                ? Number(e.target.value)
                                : e.target.value,
                            }
                          : row,
                      ),
                    })
                  }
                />
              </label>
            ))}
            <button
              type="button"
              aria-label="Убрать вариант"
              disabled={p.variants.length < 2}
              onClick={() =>
                update({ variants: p.variants.filter((_, j) => j !== i) })
              }
            >
              <X size={16} />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            update({
              variants: [
                ...p.variants,
                { name: "", price: p.variants[0].price, stock: 0 },
              ],
            })
          }
        >
          + Вариант
        </button>
        {specs.map(([name, value], i) => (
          <div key={i} className="row tools">
            <input
              required
              aria-label="Свойство"
              placeholder="Свойство"
              value={name}
              onChange={(e) =>
                change(
                  specs.map((row, j) =>
                    j === i ? [e.target.value, value] : row,
                  ),
                )
              }
            />
            <input
              required
              aria-label="Значение"
              placeholder="Значение"
              value={value}
              onChange={(e) =>
                change(
                  specs.map((row, j) =>
                    j === i ? [name, e.target.value] : row,
                  ),
                )
              }
            />
            <button
              type="button"
              aria-label="Убрать свойство"
              onClick={() => change(specs.filter((_, j) => j !== i))}
            >
              <X size={16} />
            </button>
          </div>
        ))}
        <button type="button" onClick={() => change([...specs, ["", ""]])}>
          + Характеристика
        </button>
        <div className="row">
          {(
            ["hidden", "archived", "isNew", "popular", "restricted"] as const
          ).map((k, i) => (
            <Check
              key={k}
              label={
                [
                  "Скрыть",
                  "В архив",
                  "Новинка",
                  "Популярное",
                  "Запретить заказ",
                ][i]
              }
              value={p[k]}
              on={(v) => update({ [k]: v })}
            />
          ))}
        </div>
        <div className="actions">
          {(issue || error) && (
            <p role="alert" className="error">
              {issue || error}
            </p>
          )}
          <div className="row between">
            <SaveButton busy={busy || uploading} />
            {p.id && (
              <button
                type="button"
                className="danger"
                disabled={busy || uploading}
                onClick={async () => {
                  if (
                    confirm("Удалить товар навсегда?") &&
                    (await save("/admin/delete", { id: p.id }))
                  )
                    close();
                }}
              >
                Удалить
              </button>
            )}
          </div>
        </div>
      </form>
    </Dialog>
  );
}
function Categories({ data, save, busy, error }: Props) {
  const [rows, set] = useState<Category[]>(data.categories);
  function update(i: number, patch: Partial<Category>) {
    set(rows.map((c, j) => (i === j ? { ...c, ...patch } : c)));
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save("/admin/categories", { categories: rows });
      }}
    >
      <div className="row between">
        <small>Запрет на оформление действует и на подкатегории.</small>
        <button
          type="button"
          onClick={() =>
            set([
              ...rows,
              {
                id: "cat-" + crypto.randomUUID(),
                name: "",
                parent: "",
                restricted: false,
              },
            ])
          }
        >
          + Добавить категорию
        </button>
      </div>
      {rows.map((c, i) => (
        <div className="card grid" key={c.id}>
          <label>
            Категория
            <input
              required
              maxLength={120}
              value={c.name}
              onChange={(e) => update(i, { name: e.target.value })}
            />
          </label>
          <label>
            Родительская категория
            <select
              value={c.parent}
              onChange={(e) => update(i, { parent: e.target.value })}
            >
              <option value="">Верхний уровень</option>
              {rows
                .filter((other) => other.id !== c.id && !other.parent)
                .map((other) => (
                  <option key={other.id} value={other.id}>
                    {other.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="row wide between">
            <Check
              label="Запретить оформление"
              value={c.restricted}
              on={(v) => update(i, { restricted: v })}
            />
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (
                  rows.some((o) => o.parent === c.id) ||
                  data.products.some((p) => p.category === c.id)
                )
                  return alert("Сначала переместите товары и подкатегории");
                set(rows.filter((o) => o.id !== c.id));
              }}
            >
              <Trash2 size={15} />
              Удалить
            </button>
          </div>
        </div>
      ))}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <SaveButton busy={busy} />
    </form>
  );
}
function Store({ data: { settings: s, products }, save, busy, error }: Props) {
  function text(
    k: keyof Settings,
    label: string,
    long = false,
    required = true,
  ) {
    const common = { name: k, defaultValue: String(s[k]), required };
    return (
      <label>
        {label}
        {long ? (
          <textarea {...common} />
        ) : (
          <input {...common} maxLength={120} />
        )}
      </label>
    );
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const next: Settings = { ...s };
        for (const k of Object.keys(s) as (keyof Settings)[]) {
          const val = String(form.get(k) ?? "").trim();
          Object.assign(next, {
            [k]:
              typeof s[k] === "boolean"
                ? form.has(k)
                : Array.isArray(s[k])
                  ? val
                      .split("\n")
                      .map((l) => l.trim())
                      .filter(Boolean)
                  : val,
          });
        }
        if (
          next.statuses.join("\n") !== s.statuses.join("\n") &&
          !confirm("Применить новые статусы к существующим заказам?")
        )
          return;
        void save("/admin/settings", next);
      }}
    >
      <section className="card grid">
        <h2 className="wide">Главный экран</h2>
        {text("logo", "Текст логотипа")}
        <label>
          Акцентный цвет
          <input type="color" name="accent" defaultValue={s.accent} />
        </label>
        {text("banner", "Заголовок баннера", false, false)}
        {text("subtitle", "Подзаголовок", false, false)}
        <label>
          Товар в баннере
          <select defaultValue={s.bannerProduct} name="bannerProduct">
            <option value="">Автоматически</option>
            {products
              .filter(
                (p) => (!p.hidden && !p.archived) || p.id === s.bannerProduct,
              )
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        {text("notice", "Уведомление магазина", false, false)}
        <div className="row wide">
          {(["showNew", "showPopular", "maintenance"] as const).map(
            (key, i) => (
              <label className="check" key={key}>
                <input type="checkbox" name={key} defaultChecked={s[key]} />
                {["Новинки", "Популярные", "Технические работы"][i]}
              </label>
            ),
          )}
        </div>
      </section>
      <section className="card grid">
        <h2 className="wide">Оформление и условия</h2>
        <small className="wide">
          По одному значению на строку. В списке статусов первая строка означает
          новый заказ, предпоследняя завершение, последняя отмену.
        </small>
        {(["delivery", "payments", "statuses"] as const).map((key, i) => (
          <label key={key}>
            {["Способы получения", "Способы оплаты", "Статусы заказов"][i]}
            <textarea
              name={key}
              rows={6}
              required
              defaultValue={s[key].join("\n")}
            />
          </label>
        ))}
        {text("terms", "Условия использования", true)}
      </section>
      <section className="card grid">
        <h2 className="wide">Telegram</h2>
        {text("support", "Поддержка · имя без @", false, false)}
        {text("button", "Кнопка открытия")}
        <div className="wide">{text("welcome", "Приветствие", true)}</div>
        <small className="wide">
          Подстановки для сообщений о заказах — {"{id}"} (номер), {"{status}"}{" "}
          (статус), {"{total}"} (сумма).
        </small>
        {text("orderText", "Оформление заказа", true)}
        {text("statusText", "Изменение статуса", true)}
      </section>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <SaveButton busy={busy} />
    </form>
  );
}
function Team({ data: { users }, save, busy }: Props) {
  const [term, search] = useState("");
  const rows = users.filter((u) => match(term, u.id, u.name));
  return (
    <>
      <p className="dim">
        Менеджер видит аналитику, управляет заказами, товарами и категориями.
        Назначение доступно для пользователей Telegram.
      </p>
      <input
        type="search"
        value={term}
        onChange={(e) => search(e.target.value)}
        aria-label="Имя или ID"
        placeholder="Имя или ID"
      />
      <div className="card">
        <Table headers={["Пользователь", "ID", "Роль"]} empty={!rows.length}>
          {rows.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td>
              <td>{u.id}</td>
              <td>
                {u.role === "owner" ? (
                  "Владелец"
                ) : /^\d+$/.test(u.id) ? (
                  <select
                    aria-label={"Роль " + u.name}
                    value={u.role}
                    disabled={busy}
                    onChange={(e) => {
                      if (
                        confirm(
                          "Изменить права пользователя " +
                            u.name +
                            " (" +
                            u.id +
                            ")?",
                        )
                      )
                        void save("/admin/role", {
                          id: u.id,
                          role: e.target.value,
                        });
                    }}
                  >
                    <option value="customer">Клиент</option>
                    <option value="manager">Менеджер</option>
                  </select>
                ) : (
                  "Браузер"
                )}
              </td>
            </tr>
          ))}
        </Table>
      </div>
    </>
  );
}
function Audit({ data: { audit } }: Props) {
  return (
    <>
      <div className="row between">
        <small>Последние 1 000 событий</small>
        <a className="btn" href="/api/admin/backup" download>
          <Download size={17} />
          Резервная копия БД
        </a>
      </div>
      <div className="card">
        <Table
          headers={["Дата", "Администратор", "Действие"]}
          empty={!audit.length}
        >
          {audit.map((entry, i) => (
            <tr key={i}>
              <td>{date(entry.date)}</td>
              <td>{entry.user}</td>
              <td className="wrap">{entry.action}</td>
            </tr>
          ))}
        </Table>
      </div>
    </>
  );
}
