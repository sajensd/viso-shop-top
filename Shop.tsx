import { useDialog } from "./useDialog";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Search,
  Bell,
  ArrowRight,
  ChevronRight,
  X,
  House,
  LayoutGrid,
  Heart,
  ShoppingBag,
  UserRound,
  Plus,
  Minus,
  SlidersHorizontal,
  Headphones,
  Speaker,
  Watch,
  Camera,
  Cable,
  Keyboard,
  Moon,
  Sun,
  Send,
  Check,
  Trash2,
  WifiOff,
  Gamepad2,
} from "lucide-react";
import type { State, Product, Item, User, Order } from "../contract";
import { api, ApiError, tg } from "./api";
import { readLocal, writeLocal } from "./storage";
import "./shop.css";

const noImage =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 24 24" fill="none" stroke="#9696a6" stroke-width=".5"><rect x="6" y="6" width="12" height="12" rx="2"/><circle cx="10" cy="10" r="1"/><path d="M7 17L14 11L18 15"/></svg>',
  );
const tabs = [
  ["Главная", House],
  ["Каталог", LayoutGrid],
  ["Избранное", Heart],
  ["Корзина", ShoppingBag],
  ["Профиль", UserRound],
] as const;
const money = (price: number) => price.toLocaleString("ru-RU") + " ₽";
const date = (s: string) =>
  new Date(s).toLocaleString("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  });
const defaults = {
  category: "",
  brand: "",
  spec: "",
  min: "",
  max: "",
  available: false,
  sort: "",
  group: "",
};
const icon = (name: string) =>
  /науш/i.test(name)
    ? Headphones
    : /звук|аудио|колон/i.test(name)
      ? Speaker
      : /часы|носым/i.test(name)
        ? Watch
        : /камер|фото/i.test(name)
          ? Camera
          : /клав/i.test(name)
            ? Keyboard
            : /игр/i.test(name)
              ? Gamepad2
              : Cable;
const first = (p: Product) =>
  p.variants.find((v) => v.stock > 0) ?? p.variants[0];
const stock = (p: Product) => p.variants.some((v) => v.stock > 0);
const specs = (p: Product) =>
  Object.entries(p.specs).map(([k, v]) => k + ": " + v);
const matches = (item: Item, id: string, variant: string) =>
  item.id === id && item.variant === variant;
const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Повторите попытку";
const key = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
// Keep the request key with its cart, never with the customer's contact.
// Legacy carts are item arrays without a key.
function restoreCart(raw: string | null): { items: Item[]; key: string } {
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const items = Array.isArray(parsed) ? parsed : parsed.items;
      if (
        Array.isArray(items) &&
        items.length <= 100 &&
        items.every(
          (i) =>
            i &&
            typeof i.id === "string" &&
            typeof i.variant === "string" &&
            Number.isSafeInteger(i.qty) &&
            i.qty > 0 &&
            i.qty <= 999 &&
            Number.isSafeInteger(i.price) &&
            i.price > 0 &&
            i.price <= 100_000_000,
        )
      )
        return {
          items,
          key:
            typeof parsed.key === "string" && /^[0-9-]{8,128}$/.test(parsed.key)
              ? parsed.key
              : key(),
        };
    } catch {
      // Ignore malformed client data.
    }
  }
  return { items: [], key: key() };
}
function Sheet({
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
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="stack sheet">
        <div className="row between">
          <h2>{title}</h2>
          <button className="round" aria-label="Закрыть" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export default function Shop() {
  const [state, set] = useState<State>();
  const [error, setError] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const [dark, theme] = useState(() => {
    const saved = readLocal("visoTheme");
    return saved
      ? saved === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;
  });
  const loading = useRef<Promise<boolean> | null>(null);
  function load() {
    if (loading.current) return loading.current;
    setError("");
    const pending = api<State>("/state")
      .then((result) => {
        if (pending !== loading.current) return false;
        set(result);
        return true;
      })
      .catch((e) => {
        if (pending === loading.current) {
          if (e instanceof ApiError && e.status === 401) set(undefined);
          setError(msg(e));
        }
        return false;
      })
      .finally(() => {
        if (pending === loading.current) loading.current = null;
      });
    loading.current = pending;
    return pending;
  }
  useEffect(() => {
    void load();
    function connect() {
      setOnline(true);
      void load();
    }
    function disconnect() {
      setOnline(false);
    }
    window.addEventListener("online", connect);
    window.addEventListener("offline", disconnect);
    return () => {
      window.removeEventListener("online", connect);
      window.removeEventListener("offline", disconnect);
    };
  }, []);
  const accent = state?.settings.accent || "#7045ee";
  return (
    <div
      className={"shop" + (dark ? " dark" : "")}
      onErrorCapture={({ target }) => {
        if (
          target instanceof HTMLImageElement &&
          target.getAttribute("src") !== noImage
        )
          target.src = noImage;
      }}
      style={
        {
          "--accent": dark
            ? "color-mix(in srgb," + accent + " 74%,white)"
            : accent,
        } as CSSProperties
      }
    >
      <div className="wrap">
        {(!online || error) && (
          <div role="alert" className="row panel">
            <WifiOff />
            {!online ? "Нет соединения" : error}
            <button onClick={load} className="link">
              Повторить
            </button>
          </div>
        )}
        {state ? (
          <Store
            key={state.user.id}
            {...state}
            update={(user) => {
              loading.current = null;
              set((s) => (s && s.user.id === user.id ? { ...s, user } : s));
            }}
            reload={(fresh) => {
              if (fresh) loading.current = null;
              return load();
            }}
            dark={dark}
            toggle={() => {
              writeLocal("visoTheme", dark ? "light" : "dark");
              theme(!dark);
            }}
          />
        ) : (
          !error && (
            <div role="status" aria-label="Загрузка" className="skeleton" />
          )
        )}
      </div>
    </div>
  );
}

function Store({
  user,
  products,
  categories,
  settings: s,
  orders,
  update,
  reload,
  dark,
  toggle,
}: State & {
  update: (u: User) => void;
  reload: (fresh?: boolean) => Promise<boolean>;
  dark: boolean;
  toggle: () => void;
}) {
  const [tab, page] = useState(0);
  const [q, query] = useState("");
  const [f, filter] = useState(defaults);
  const [limit, more] = useState(12);
  const [modal, show] = useState("");
  const [selected, select] = useState("");
  const [variant, choose] = useState("");
  const [index, photo] = useState(0);
  const [busy, wait] = useState(false);
  const [failure, fail] = useState("");
  const [notice, read] = useState(() => readLocal("visoRead"));
  const [toast, tell] = useState("");
  const [confirmed, confirm] = useState<Order>();
  const [contact, contactSet] = useState("");
  const [accepted, accept] = useState(false);
  const storage = "visoCart:" + user.id;
  const [privateMode, privacy] = useState(
    () => readLocal("visoPrivate") === "true",
  );
  const [basket, setBasket] = useState(() =>
    restoreCart(privateMode ? null : readLocal(storage)),
  );
  const { items } = basket;
  function setItems(next: Item[]) {
    setBasket({ items: next, key: key() });
  }
  useEffect(() => {
    writeLocal(
      storage,
      privateMode || !basket.items.length ? null : JSON.stringify(basket),
    );
  }, [basket, storage, privateMode]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => tell(""), 2400);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    fail("");
  }, [modal]);
  function go(n: number) {
    page(n);
    if (n === 3 || n === 4) void reload();
    query("");
    filter(defaults);
    more(12);
    show("");
    window.scrollTo(0, 0);
  }
  function browse(patch: Partial<typeof defaults>) {
    go(1);
    filter({ ...defaults, ...patch });
  }
  async function run(task: () => Promise<void>) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await task();
    } catch (e) {
      fail(msg(e));
    } finally {
      wait(false);
    }
  }
  async function profile(body: Partial<User>) {
    update(await api<User>("/profile", body));
  }
  const productMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );
  const byId = (id: string) => productMap.get(id);
  const favorites = useMemo(() => new Set(user.favorites), [user.favorites]);
  const p = byId(selected);
  const banner = byId(s.bannerProduct);
  const current = p?.variants.find((v) => v.name === variant);
  function detail(product: Product) {
    select(product.id);
    choose(first(product).name);
    photo(
      product.variants.length === product.images.length
        ? product.variants.indexOf(first(product))
        : 0,
    );
    show("detail");
  }
  const fav = (id: string) => {
    const liked = favorites.has(id);
    return (
      <button
        aria-pressed={liked}
        className="round fav"
        aria-label={liked ? "Убрать из избранного" : "В избранное"}
        disabled={busy}
        onClick={() =>
          run(() =>
            profile({
              favorites: liked
                ? user.favorites.filter((x) => x !== id)
                : [...user.favorites, id],
            }),
          )
        }
      >
        <Heart size={20} fill={liked ? "currentColor" : "none"} />
      </button>
    );
  };
  const hierarchy = useMemo(() => {
    const index = new Map(categories.map((c) => [c.id, c]));
    return new Map(
      categories.map((category) => {
        const chain = [category];
        let parent = index.get(category.parent);
        while (parent && !chain.includes(parent)) {
          chain.push(parent);
          parent = index.get(parent.parent);
        }
        return [category.id, chain];
      }),
    );
  }, [categories]);
  const ancestors = (id: string) => hierarchy.get(id) ?? [];
  const restricted = (x: Product) =>
    x.restricted || ancestors(x.category).some((c) => c.restricted);
  function amount(id: string, name: string) {
    return items.find((i) => matches(i, id, name))?.qty || 0;
  }
  function add(x: Product, v = first(x)) {
    const qty = amount(x.id, v.name);
    if (qty >= Math.min(999, v.stock) || restricted(x)) return;
    if (!qty && items.length >= 100) {
      fail("В корзине может быть до 100 позиций");
      return;
    }
    setItems(
      qty
        ? items.map((i) =>
            matches(i, x.id, v.name) ? { ...i, qty: qty + 1 } : i,
          )
        : [...items, { id: x.id, variant: v.name, price: v.price, qty: 1 }],
    );
    try {
      tg()?.HapticFeedback?.impactOccurred("light");
    } catch {
      // Older Telegram WebViews may not support haptic feedback.
    }
    show("");
    tell("Добавлено в корзину");
  }
  function adjust(i: Item, qty: number) {
    setItems(
      items.flatMap((x) => (i !== x ? [x] : qty ? [{ ...x, qty }] : [])),
    );
  }
  const cart = items.map((i) => {
    const x = byId(i.id);
    const v = x?.variants.find((a) => a.name === i.variant);
    const blocked = !x || !v || restricted(x) || v.stock < i.qty;
    return { i, x, v, blocked, changed: v && i.price !== v.price };
  });
  const total = cart.reduce(
    (sum, { i, v }) => sum + (v?.price ?? i.price) * i.qty,
    0,
  );
  const blocked = cart.some((c) => c.blocked);
  const changed = cart.some((c) => c.changed);
  const count = items.reduce((sum, x) => sum + x.qty, 0);
  const popular = useMemo(() => products.filter((x) => x.popular), [products]);
  const latest = useMemo(() => products.filter((x) => x.isNew), [products]);
  const results = useMemo(() => {
    if (tab === 2) return products.filter((x) => favorites.has(x.id));
    if (tab !== 1) return [];
    const term = q.trim().toLowerCase();
    const matches = products.filter((x) => {
      if (
        (f.group === "popular" && !x.popular) ||
        (f.group === "new" && !x.isNew)
      )
        return false;
      if (
        f.category &&
        !hierarchy.get(x.category)?.some((c) => c.id === f.category)
      )
        return false;
      if (
        (f.brand && f.brand !== x.brand) ||
        (f.spec && !specs(x).includes(f.spec))
      )
        return false;
      if (
        !x.variants.some(
          (v) =>
            (!f.available || v.stock > 0) &&
            v.price >= +f.min &&
            (!f.max || v.price <= +f.max),
        )
      )
        return false;
      return (
        !term ||
        [
          x.name,
          x.brand,
          ...specs(x),
          ...(hierarchy.get(x.category) ?? []).map((c) => c.name),
        ]
          .join(" ")
          .toLowerCase()
          .includes(term)
      );
    });
    if (f.sort === "asc" || f.sort === "desc")
      matches.sort(
        (a, b) =>
          (first(a).price - first(b).price) * (f.sort === "asc" ? 1 : -1),
      );
    if (f.sort === "new") matches.sort((a, b) => +b.isNew - +a.isNew);
    return matches;
  }, [tab, q, f, products, hierarchy, favorites]);
  function patch(changes: Partial<typeof defaults>) {
    filter({ ...f, ...changes });
    more(12);
  }
  const chips = (
    <div className="chips">
      <button aria-pressed={!f.category} onClick={() => browse({})}>
        <LayoutGrid size={18} />
        Все товары
      </button>
      {categories
        .filter((c) => !c.parent)
        .map((c) => {
          const Icon = icon(c.name);
          return (
            <button
              key={c.id}
              aria-pressed={ancestors(f.category).includes(c)}
              onClick={() =>
                tab === 1
                  ? patch({ category: c.id })
                  : browse({ category: c.id })
              }
            >
              <Icon size={19} />
              {c.name}
            </button>
          );
        })}
    </div>
  );
  function cards(list: Product[]) {
    return (
      <div className="cards">
        {list.map((x) => {
          const v = first(x);
          const qty = amount(x.id, v.name);
          return (
            <article key={x.id}>
              <button className="image" onClick={() => detail(x)}>
                <img
                  loading="lazy"
                  decoding="async"
                  src={x.images[0] || noImage}
                  alt={x.name}
                />
              </button>
              {(x.isNew || !stock(x)) && (
                <span className="tag">
                  {stock(x) ? "Новинка" : "Нет в наличии"}
                </span>
              )}
              {fav(x.id)}
              <div className="meta">
                <small>{x.brand}</small>
                <button className="name" onClick={() => detail(x)}>
                  {x.name}
                </button>
                <div className="row between">
                  <strong>{money(v.price)}</strong>
                  <button
                    className="quick"
                    aria-label={"Добавить " + x.name}
                    onClick={() => (x.variants.length > 1 ? detail(x) : add(x))}
                    disabled={
                      !stock(x) ||
                      restricted(x) ||
                      (x.variants.length === 1 && qty >= Math.min(999, v.stock))
                    }
                  >
                    {qty ? <Check size={20} /> : <Plus size={21} />}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    );
  }
  const section = (name: string, list: Product[], group: string) =>
    list.length > 0 && (
      <section>
        <div className="row between sectionTitle">
          <h2>{name}</h2>
          <button className="link" onClick={() => browse({ group })}>
            Смотреть все <ChevronRight size={17} />
          </button>
        </div>
        {cards(list.slice(0, 4))}
      </section>
    );
  const empty = (text: string) => (
    <div className="panel stack empty">
      <ShoppingBag size={36} />
      <h3>{text}</h3>
      <button className="action" onClick={() => go(1)}>
        В каталог
      </button>
    </div>
  );
  const support = s.support && (
    <a
      href={"https://t.me/" + encodeURIComponent(s.support)}
      target="_blank"
      rel="noreferrer"
      className="link"
    >
      <Send size={18} />
      Поддержка @{s.support}
    </a>
  );
  const error = failure && (
    <div role="alert" className="danger">
      {failure}
    </div>
  );
  const close = () => {
    if (!busy) show("");
  };
  const buy = () => !changed && !blocked && items.length > 0;
  return (
    <>
      <header className="top row between">
        <button
          onClick={() => go(0)}
          className="logo"
          aria-label={s.logo + " — На главную"}
        >
          <svg viewBox="0 0 42 36" width="38" fill="var(--accent)" aria-hidden>
            <path d="M1 3Q0 1 3 1H12Q14 1 15 3L22 18L16 32Z M27 3Q28 1 30 1H39Q42 1 41 3L27 33Q26 35 24 35H16Z" />
          </svg>
          {s.logo}
        </button>
        <label className="search row">
          <Search size={20} />
          <input
            aria-label="Поиск товаров"
            type="search"
            placeholder="Поиск товаров"
            value={q}
            onChange={(e) => {
              if (tab !== 1) go(1);
              query(e.target.value);
              more(12);
            }}
          />
        </label>
        <div className="row">
          <button
            className="round"
            aria-label={dark ? "Светлая тема" : "Тёмная тема"}
            onClick={toggle}
          >
            {dark ? <Sun size={21} /> : <Moon size={21} />}
          </button>
          <button
            className="round"
            aria-label="Уведомления"
            onClick={() => {
              show("notice");
              read(s.notice);
              writeLocal("visoRead", s.notice);
            }}
          >
            <Bell size={21} />
            {s.notice && s.notice !== notice && <i className="dot" />}
          </button>
        </div>
      </header>
      {!modal && error}
      <main key={tab}>
        {s.maintenance && (
          <div className="panel stack">
            <h2>Технические работы</h2>
            <p>{s.notice || "Магазин скоро вернётся."}</p>
            {support}
          </div>
        )}
        {tab === 0 && !s.maintenance && (
          <>
            {s.banner && (
              <section className="hero">
                <div className="copy">
                  <h1>{s.banner}</h1>
                  <p>{s.subtitle}</p>
                  <button onClick={() => (banner ? detail(banner) : go(1))}>
                    {banner ? "Посмотреть" : "В каталог"}{" "}
                    <ArrowRight size={18} />
                  </button>
                </div>
                {banner && (
                  <img
                    src={
                      banner.images[0] === "/air.webp"
                        ? import.meta.env.PROD
                          ? "/hero.webp"
                          : "/hero.png"
                        : banner.images[0] || noImage
                    }
                    alt=""
                    fetchPriority="high"
                  />
                )}
              </section>
            )}
            {chips}
            {s.showPopular && section("Популярное", popular, "popular")}
            {s.showNew && section("Новинки", latest, "new")}
            {!(
              (s.showNew && latest.length) ||
              (s.showPopular && popular.length)
            ) && section("Каталог", products, "")}
          </>
        )}
        {(tab === 1 || tab === 2) && (
          <>
            <div className="row between sectionTitle">
              <h1>
                {tab === 2
                  ? "Избранное"
                  : q
                    ? "Результаты"
                    : f.group === "popular"
                      ? "Популярное"
                      : f.group
                        ? "Новинки"
                        : "Каталог"}
              </h1>
              {tab === 1 && (
                <button
                  className="action subtle"
                  onClick={() => show("filters")}
                >
                  <SlidersHorizontal size={17} />
                  Фильтры
                </button>
              )}
            </div>
            {tab === 1 && (
              <>
                {chips}
                {!!f.category && (
                  <div className="chips sub">
                    {categories
                      .filter(
                        (c) =>
                          c.parent &&
                          ancestors(f.category).some(
                            (parent) => parent.id === c.parent,
                          ),
                      )
                      .map((c) => (
                        <button
                          key={c.id}
                          aria-pressed={f.category === c.id}
                          onClick={() =>
                            patch({
                              category: f.category === c.id ? c.parent : c.id,
                            })
                          }
                        >
                          {c.name}
                        </button>
                      ))}
                  </div>
                )}
                <div className="row between toolbar">
                  <span className="muted">Найдено {results.length}</span>
                  <button className="link" onClick={() => go(1)}>
                    Сбросить
                  </button>
                  <select
                    aria-label="Сортировка"
                    value={f.sort}
                    onChange={(e) => patch({ sort: e.target.value })}
                  >
                    <option value="">По умолчанию</option>
                    <option value="new">Сначала новые</option>
                    <option value="asc">Дешевле</option>
                    <option value="desc">Дороже</option>
                  </select>
                </div>
              </>
            )}
            {results.length
              ? cards(results.slice(0, limit))
              : empty(
                  tab === 2
                    ? "Здесь будут избранные товары"
                    : "Ничего не найдено",
                )}
            {results.length > limit && (
              <button className="action more" onClick={() => more(limit + 12)}>
                Показать ещё
              </button>
            )}
          </>
        )}
        {tab === 3 && (
          <div className="stack narrow">
            <h1>Корзина</h1>
            {!count ? (
              empty("Ваша корзина пуста")
            ) : (
              <>
                {cart.map(({ i, x, v, changed, blocked }) => (
                  <div
                    key={JSON.stringify([i.id, i.variant])}
                    className="panel row"
                  >
                    {x && (
                      <button onClick={() => detail(x)}>
                        <img
                          className="thumb"
                          src={x.images[0] || noImage}
                          alt={x.name}
                        />
                      </button>
                    )}
                    <div className="grow">
                      <strong>{x?.name || "Товар недоступен"}</strong>
                      <p className="muted">
                        {i.variant} · {money(v?.price ?? i.price)}
                      </p>
                      {blocked && (
                        <small className="danger">
                          {x && !restricted(x) && v
                            ? "Остаток: " + v.stock
                            : "Недоступно для заказа"}
                        </small>
                      )}
                      {changed && (
                        <small className="danger">Ранее {money(i.price)}</small>
                      )}
                      <div className="row">
                        <button
                          className="round"
                          aria-label="Уменьшить"
                          onClick={() => adjust(i, i.qty - 1)}
                        >
                          <Minus size={16} />
                        </button>
                        {i.qty}
                        <button
                          className="round"
                          aria-label="Увеличить"
                          disabled={
                            blocked || i.qty >= Math.min(v?.stock || 0, 999)
                          }
                          onClick={() => adjust(i, i.qty + 1)}
                        >
                          <Plus size={16} />
                        </button>
                        <button
                          className="round"
                          aria-label="Удалить"
                          onClick={() => adjust(i, 0)}
                        >
                          <Trash2 size={17} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
                <div className="row between">
                  <h2>Итого</h2>
                  <h2>{money(total)}</h2>
                </div>
                {changed && (
                  <button
                    className="link"
                    onClick={() =>
                      setItems(
                        cart.map(({ i, v }) => ({
                          ...i,
                          price: v?.price ?? i.price,
                        })),
                      )
                    }
                  >
                    Принять новые цены
                  </button>
                )}
                <button
                  className="action"
                  disabled={!buy() || busy}
                  onClick={() =>
                    run(async () => {
                      if (await reload()) show("checkout");
                      else
                        fail("Не удалось обновить корзину. Повторите попытку.");
                    })
                  }
                >
                  Оформить заказ
                </button>
              </>
            )}
          </div>
        )}
        {tab === 4 && (
          <div className="stack narrow">
            <div className="row">
              <UserRound />
              <div>
                <h1>{user.name}</h1>
                <p className="muted">
                  {/^\d+$/.test(user.id)
                    ? "Telegram ID " + user.id
                    : "Демонстрационный режим"}
                </p>
              </div>
            </div>
            <div className="panel stack">
              <button className="row between" onClick={() => go(2)}>
                Избранное <Heart size={20} />
              </button>
              <label className="row between">
                Уведомления о заказах в Telegram
                <input
                  type="checkbox"
                  checked={user.notifications}
                  disabled={busy}
                  onChange={(e) =>
                    run(() => profile({ notifications: e.target.checked }))
                  }
                />
              </label>
              <label className="row between">
                Тёмная тема
                <input type="checkbox" checked={dark} onChange={toggle} />
              </label>
              <label className="row between">
                Не сохранять корзину на устройстве
                <input
                  type="checkbox"
                  checked={privateMode}
                  onChange={(e) => {
                    privacy(e.target.checked);
                    writeLocal("visoPrivate", String(e.target.checked));
                  }}
                />
              </label>
              <details>
                <summary>Условия использования</summary>
                <p>{s.terms}</p>
              </details>
              {support}
            </div>
            <h2>История заказов</h2>
            {!orders.length && <p className="muted">Заказов пока нет</p>}
            {orders.map((o) => (
              <details key={o.id} className="panel">
                <summary>
                  № {o.id} · {o.status} · {money(o.total)}
                </summary>
                <p>
                  {date(o.created)} · {o.delivery} · {o.payment}
                </p>
                {o.items.map((i, n) => (
                  <p key={n}>
                    {i.name} · {i.variant} × {i.qty} · {money(i.qty * i.price)}
                  </p>
                ))}
                {o.history.map((h, n) => (
                  <p key={n} className="muted">
                    {date(h.date)} · {h.status}
                  </p>
                ))}
              </details>
            ))}
            <button className="link" onClick={() => reload()}>
              Обновить
            </button>
          </div>
        )}
      </main>
      <nav className="nav">
        {tabs.map(([name, Icon], n) => (
          <button
            key={name}
            onClick={() => go(n)}
            aria-current={tab === n ? "page" : undefined}
          >
            <Icon size={23} />
            {name}
            {n === 3 && count > 0 && <b aria-hidden>{count}</b>}
          </button>
        ))}
      </nav>
      {toast && (
        <div className="toast row" role="status">
          <Check size={18} />
          {toast}
        </div>
      )}
      {modal === "notice" && (
        <Sheet title="Уведомления" close={close}>
          <p>{s.notice || "Новых уведомлений нет"}</p>
          {support}
        </Sheet>
      )}
      {modal === "filters" && (
        <Sheet title="Фильтры" close={close}>
          <div className="row">
            {(["min", "max"] as const).map((field) => (
              <label key={field}>
                {field === "min" ? "Цена от, ₽" : "до, ₽"}
                <input
                  type="number"
                  min="0"
                  value={f[field]}
                  onChange={(e) => patch({ [field]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <label>
            Бренд
            <select
              value={f.brand}
              onChange={(e) => patch({ brand: e.target.value })}
            >
              <option value="">Все бренды</option>
              {[...new Set(products.map((x) => x.brand))].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Характеристики
            <select
              value={f.spec}
              onChange={(e) => patch({ spec: e.target.value })}
            >
              <option value="">Любые</option>
              {[...new Set(products.flatMap(specs))].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={f.available}
              onChange={(e) => patch({ available: e.target.checked })}
            />
            Только в наличии
          </label>
          <button className="link" onClick={() => patch(defaults)}>
            Очистить фильтры
          </button>
          <button className="action" onClick={close}>
            Показать · {results.length}
          </button>
        </Sheet>
      )}
      {modal === "detail" && p && current && (
        <Sheet title={p.name} close={close} key={p.id}>
          <div className="gallery">
            <img src={p.images[index] || noImage} alt={p.name} />
            {fav(p.id)}
          </div>
          {p.images.length > 1 && (
            <div className="chips">
              {p.images.map((src, i) => (
                <button
                  key={i}
                  aria-pressed={index === i}
                  onClick={() => {
                    photo(i);
                    if (p.variants.length === p.images.length)
                      choose(p.variants[i].name);
                  }}
                >
                  <img src={src} alt={"Фото " + (i + 1)} />
                </button>
              ))}
            </div>
          )}
          <div className="row between">
            <h2>{money(current.price)}</h2>
            <span>
              {current.stock ? "В наличии · " + current.stock : "Нет в наличии"}
            </span>
          </div>
          <div className="chips">
            {p.variants.map((v) => (
              <button
                key={v.name}
                aria-pressed={variant === v.name}
                onClick={() => {
                  choose(v.name);
                  if (p.variants.length === p.images.length)
                    photo(p.variants.indexOf(v));
                }}
              >
                {v.name}
              </button>
            ))}
          </div>
          {restricted(p) ? (
            <p className="danger">Дистанционный заказ недоступен</p>
          ) : (
            <button
              className="action"
              disabled={
                amount(p.id, current.name) >= Math.min(999, current.stock)
              }
              onClick={() => add(p, current)}
            >
              В корзину <ShoppingBag size={18} />
            </button>
          )}
          {error}
          <p>{p.description}</p>
          <small>18+ · {p.brand}</small>
          {Object.entries(p.specs).map(([k, v]) => (
            <div key={k} className="row between">
              <span className="muted">{k}</span>
              {v}
            </div>
          ))}
          {products
            .filter((x) => x.category === p.category && x.id !== p.id)
            .slice(0, 3)
            .map((x) => (
              <button
                key={x.id}
                className="row between"
                onClick={() => detail(x)}
              >
                <img className="thumb" alt="" src={x.images[0] || noImage} />
                {x.name}
                <ChevronRight />
              </button>
            ))}
        </Sheet>
      )}
      {modal === "checkout" && (
        <Sheet title="Оформление" close={close}>
          {!buy() ? (
            <button className="action" onClick={close}>
              Проверить изменения в корзине
            </button>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const data = {
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                  items,
                  contact,
                };
                void run(async () => {
                  if (!user.adult) await profile({ adult: true });
                  try {
                    const order = await api<Order>("/orders", {
                      ...data,
                      key: basket.key,
                    });
                    confirm(order);
                    setItems([]);
                    contactSet("");
                    show("done");
                  } catch (error) {
                    if (
                      error instanceof ApiError &&
                      (error.status === 0 || error.status >= 500)
                    )
                      throw Error(
                        "Нет подтверждения от сервера. Проверьте историю заказов в профиле перед изменением корзины.",
                      );
                    throw error;
                  } finally {
                    void reload(true);
                  }
                });
              }}
            >
              <label>
                Получение
                <select name="delivery">
                  {s.delivery.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                Оплата
                <select name="payment">
                  {s.payments.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              {!/^\d+$/.test(user.id) && (
                <small>Тестовый заказ. Укажите вымышленный контакт.</small>
              )}
              <label>
                Контакт для связи
                <input
                  required
                  maxLength={300}
                  value={contact}
                  onChange={(e) => contactSet(e.target.value)}
                  placeholder="@username или телефон"
                />
              </label>
              <details>
                <summary>Условия магазина</summary>
                <p>{s.terms}</p>
              </details>
              {!user.adult && (
                <label className="row">
                  <input
                    type="checkbox"
                    required
                    checked={accepted}
                    onChange={(e) => accept(e.target.checked)}
                  />
                  Мне есть 18 лет, я принимаю условия магазина
                </label>
              )}
              <h3>Итого {money(total)}</h3>
              <button className="action" disabled={busy}>
                Подтвердить заказ
              </button>
            </form>
          )}
          {error}
        </Sheet>
      )}
      {modal === "done" && confirmed && (
        <Sheet title="Заказ принят" close={() => go(4)}>
          <p>
            № {confirmed.id} · {money(confirmed.total)}
          </p>
          <button className="action" onClick={() => go(4)}>
            История заказов
          </button>
        </Sheet>
      )}
    </>
  );
}
