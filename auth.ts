import {
  randomBytes,
  randomUUID,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Express, Request, Response } from "express";
import express from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import type { Configuration } from "./config";
import { ensureUser, getUser, audit } from "./data";
import { verifyInit } from "./telegram";
import { busy, capacity, log } from "./monitor";
import type { User } from "../contract";

function limit(max: number) {
  return rateLimit({
    windowMs: 60000,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) =>
      ipKeyGenerator(req.ip || req.socket.remoteAddress || "unknown"),
    message: { error: "Слишком много запросов. Повторите через минуту." },
  });
}
const digest = (s: string) => createHash("sha256").update(s).digest();
const sessionKey = (req: Request, name: string) =>
  req.headers.cookie
    ?.split(/;\s*/)
    .find((pair) => pair.startsWith(name + "="))
    ?.slice(name.length + 1) || "";

export function authorization(
  app: Express,
  db: DatabaseSync,
  config: Configuration,
) {
  const secure = !!config.origin;
  const prefix = secure ? "__Host-" : "";
  const ownerCookie = prefix + "viso_admin";
  const shopCookie = prefix + "viso";
  const invalidTelegram = limit(12);
  const expected = config.password && digest(config.password);
  // Cookie sessions are only for the password owner and the demo guest.
  // Managers must always present a signed Telegram identity.
  const sessions = new Map<string, { id: string; until: number }>();
  setInterval(() => {
    for (const [key, value] of sessions)
      if (value.until <= Date.now()) sessions.delete(key);
  }, 60000).unref();
  function identity(req: Request, name: string) {
    const session = sessions.get(sessionKey(req, name));
    if (
      session &&
      session.until > Date.now() &&
      (session.id === "owner") === (name === ownerCookie)
    )
      return session.id;
  }
  function issue(res: Response, id: string) {
    const owner = id === "owner";
    const name = owner ? ownerCookie : shopCookie;
    if (identity(res.req, name)) sessions.delete(sessionKey(res.req, name));
    const key = randomBytes(32).toString("hex");
    const maxAge = owner ? 3600000 : 7 * 86400000;
    sessions.set(key, { id, until: Date.now() + maxAge });
    res.cookie(name, key, {
      httpOnly: true,
      secure,
      sameSite: owner ? "strict" : "lax",
      maxAge,
      path: "/",
    });
  }

  app.use("/api", capacity(96), limit(240), (req, res, next) => {
    const site = req.get("Sec-Fetch-Site");
    const origin = req.get("Origin");
    const foreign =
      origin &&
      (config.origin
        ? origin !== config.origin
        : !["http://" + req.get("host"), "https://" + req.get("host")].includes(
            origin,
          ));
    if (
      foreign ||
      (site && site !== "same-origin" && site !== "none") ||
      (!["GET", "HEAD"].includes(req.method) &&
        (req.get("X-Viso") !== "1" || !req.is("application/json")))
    ) {
      res.status(403).json({ error: "Запрос отклонён" });
      return;
    }
    next();
  });
  const small = express.json({ limit: "4kb", inflate: false });
  app.post("/api/login", limit(6), small, (req, res) => {
    const { password } = z
      .strictObject({ password: z.string().max(512) })
      .parse(req.body);
    if (!expected || !timingSafeEqual(digest(password), expected)) {
      log("login_failed", {}, "warn");
      res.status(401).json({
        error: expected ? "Неверный пароль" : "Вход по паролю не настроен",
      });
      return;
    }
    if (sessions.size >= 10000) {
      busy(res);
      return;
    }
    const user = ensureUser(db, "owner", "Владелец");
    audit(db, "owner", "Вход");
    issue(res, "owner");
    res.json({ ...user, role: "owner" });
  });

  app.post("/api/logout", limit(15), small, (req, res) => {
    const owner = identity(req, ownerCookie);
    if (owner) sessions.delete(sessionKey(req, ownerCookie));
    res.clearCookie(ownerCookie, {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "strict",
    });
    const raw = req.get("X-Telegram-Init");
    const tg = raw && verifyInit(raw, config.token || "");
    if (tg) {
      db.prepare("DELETE FROM admin_revocations WHERE expires<=?").run(
        Date.now(),
      );
      db.prepare("INSERT OR IGNORE INTO admin_revocations VALUES(?,?)").run(
        digest(tg.hash).toString("hex"),
        tg.expires,
      );
      if (getUser(db, String(tg.id))?.role === "manager")
        audit(db, String(tg.id), "Выход");
    }
    if (owner) audit(db, owner, "Выход");
    res.json({ ok: true });
  });

  app.use("/api", (req, res, next) => {
    const admin = req.path === "/admin" || req.path.startsWith("/admin/");
    let user: User | undefined;
    const raw = req.get("X-Telegram-Init");
    let authorized = () => true;
    if (admin && identity(req, ownerCookie)) {
      const owner = getUser(db, "owner");
      if (owner) user = { ...owner, role: "owner" };
      authorized = () => !!identity(req, ownerCookie);
    } else if (raw !== undefined) {
      const tg = verifyInit(raw, config.token || "");
      if (tg) {
        authorized = () =>
          Date.now() < tg.expires &&
          (!admin ||
            !db
              .prepare("SELECT 1 FROM admin_revocations WHERE hash=?")
              .get(digest(tg.hash).toString("hex")));
        if (authorized()) user = ensureUser(db, String(tg.id), tg.first_name);
      }
    } else if (config.demo && !admin) {
      const id = identity(req, shopCookie);
      if (id) user = getUser(db, id);
      else if (req.method === "GET" && req.path === "/state") {
        if (sessions.size >= 9500) {
          busy(res);
          return;
        }
        user = ensureUser(db, randomUUID(), "Гость");
        issue(res, user.id);
      }
    }
    if (!user) {
      const reject = () =>
        res.status(401).json({
          error: "Откройте магазин заново через Telegram или войдите в панель",
        });
      if (raw !== undefined)
        void invalidTelegram(req, res, (err) => (err ? next(err) : reject()));
      else reject();
      return;
    }
    if (admin && user.role === "customer") {
      res.status(403).json({ error: "Недостаточно прав" });
      return;
    }
    res.locals.authorized = authorized;
    res.locals.user = user;
    next();
  });
  // Parse large bodies only after authentication, role checks and admission control.
  app.post(
    "/api/admin/upload",
    limit(30),
    capacity(2),
    express.json({ limit: "12mb", inflate: false }),
  );
  app.get("/api/admin/backup", limit(3), capacity(1));
  app.get("/api/admin", limit(90), capacity(8));
  app.post("/api/orders", limit(20));
  app.use(
    "/api",
    express.json({ limit: "512kb", inflate: false }),
    (req, res, next) => {
      if (req.method === "POST" && !res.locals.authorized()) {
        res
          .status(401)
          .json({ error: "Сеанс завершён. Откройте приложение заново." });
        return;
      }
      next();
    },
  );
}
