export type Product = {
  revision?: string; // admin edits
  key?: string; // UUID per new product form
  id: string;
  name: string;
  brand: string;
  category: string;
  description: string;
  images: string[];
  specs: Record<string, string>;
  variants: { name: string; price: number; stock: number }[];
  hidden: boolean;
  archived: boolean;
  restricted: boolean;
  isNew: boolean;
  popular: boolean;
};
export type Category = {
  id: string;
  name: string;
  parent: string;
  restricted: boolean;
};
export type Settings = {
  logo: string;
  banner: string;
  subtitle: string;
  bannerProduct: string;
  notice: string;
  terms: string;
  support: string;
  accent: string;
  maintenance: boolean;
  showNew: boolean;
  showPopular: boolean;
  payments: string[];
  delivery: string[];
  statuses: string[];
  welcome: string;
  button: string;
  orderText: string;
  statusText: string;
};
export type User = {
  id: string;
  name: string;
  role: "owner" | "manager" | "customer";
  adult: boolean;
  notifications: boolean;
  favorites: string[];
};
export type Item = { id: string; variant: string; price: number; qty: number };
export type Order = {
  id: string;
  userId: string;
  name: string;
  items: (Item & { name: string })[];
  total: number;
  status: string;
  delivery: string;
  payment: string;
  contact: string;
  note: string;
  created: string;
  history: { date: string; status: string }[];
};
export type State = {
  user: User;
  products: Product[];
  categories: Category[];
  settings: Settings;
  orders: Order[];
};
export type AdminState = Omit<State, "orders" | "products"> & {
  revisions: { categories: string; settings: string };
  users: (User & { revision: string })[];
  orders: (Order & { revision: string })[];
  products: (Product & { revision: string })[];
  audit: { date: string; user: string; action: string }[];
};

// Attach the revision of the snapshot the operator saw, never fetch a new one
// immediately before writing. Product edits carry their revision in the form.
export function withRevision(path: string, input: object, data?: AdminState) {
  if (!data) return input;
  const { id, ids } = input as { id?: string; ids?: string[] };
  switch (path) {
    case "/admin/categories":
      return { ...input, revision: data.revisions.categories };
    case "/admin/settings":
      return { ...input, revision: data.revisions.settings };
    case "/admin/order":
      return {
        ...input,
        revision: data.orders.find((o) => o.id === id)?.revision,
      };
    case "/admin/role":
      return {
        ...input,
        revision: data.users.find((u) => u.id === id)?.revision,
      };
    case "/admin/delete":
      return {
        ...input,
        revision: data.products.find((p) => p.id === id)?.revision,
      };
    case "/admin/bulk": {
      const byId = new Map(data.products.map((p) => [p.id, p.revision]));
      return { ...input, revisions: ids?.map((key) => byId.get(key)) };
    }
    default:
      return input;
  }
}
// api<T>(path, body?) from './api' prefixes /api, GET unless body => POST, throws Error, handles Telegram. All dates ISO. integer rubles.
// GET /state => State ; POST /profile partial adult/notifications/favorites => User
// POST /orders {key:string,items:Item[],delivery,payment,contact} => Order
// POST /login {password} => User ; POST /logout {} ; GET /admin => AdminState
// POST /admin/product Product (empty id and UUID key creates, revision edits); /admin/delete {id}; /admin/bulk {ids:string[],hidden?:boolean,archived?:boolean,price?:number,stock?:number}
// /admin/categories {categories:Category[]} ; /admin/settings Settings ; /admin/order {id,status,note} ; /admin/role {id,role}
// withRevision adds revision for settings/categories/order/role/delete and revisions[] for bulk
// admin mutations return {ok:true}, refresh /admin. manager can edit products/categories/orders only. owner only users,audit,settings,roles
// /admin/upload {image:string} data uri => {url:string} ; GET /api/admin/backup via browser link (owner)
// statuses first new last cancelled; category parent '' top level; restricted = cannot order. support telegram username without @
