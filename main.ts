import express, { type ErrorRequestHandler } from "express";
import { DatabaseSync, backup } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import sharp from "sharp";
import { seed } from "./seed";
import { telegram } from "./telegram";
import { audit, installData, getUser } from "./data";
import { configuration } from "./config";
import { authorization } from "./auth";
import { monitor, log, busy } from "./monitor";

process.umask(0o077);
const config = configuration(process.env);
const app = express();
const dir = resolve(config.dir);
mkdirSync(dir + "/uploads", { recursive: true });
const db = new DatabaseSync(dir + "/store.db");
app.disable("x-powered-by");
app.disable("etag");
app.enable("case sensitive routing");
app.enable("strict routing");
if (config.proxy) app.set("trust proxy", 1);
app.use((req, res, next) => {
  const panel =
    req.path === "/admin" ||
    req.path === "/admin/" ||
    req.path.startsWith("/api/admin");
  const frames = panel
    ? "https://web.telegram.org"
    : "'self' https://web.telegram.org";
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors " +
      frames +
      "; object-src 'none'; base-uri 'none'; form-action 'self'",
  });
  if (panel) res.set("Cache-Control", "no-store");
  if (config.origin) res.set("Strict-Transport-Security", "max-age=31536000");
  next();
});
const drain = monitor(app, db, dir);
authorization(app, db, config);
let bot: ReturnType<typeof telegram>;
const initial = config.production
  ? {
      products: [],
      categories: [],
      settings: {
        ...seed.settings,
        maintenance: true,
        bannerProduct: "",
        banner: "",
        subtitle: "",
        notice: "Магазин готовится к открытию",
        terms:
          "До открытия магазина укажите условия продажи и политику обработки данных.",
      },
    }
  : seed;
installData(
  app,
  db,
  initial,
  (o, c) => {
    try {
      bot?.notify(o, c);
    } catch {
      log("telegram_enqueue_failed", {}, "error");
    }
  },
  (url) => {
    // The product schema only allows local absolute paths without dot segments.
    const path = url.startsWith("/uploads/")
      ? dir + url
      : resolve("dist") + url;
    return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  },
);
bot = telegram(db, config);
let processing = 0;
app.post("/api/admin/upload", async (req, res) => {
  const { image } = z
    .strictObject({
      image: z
        .string()
        .regex(/^data:image\/(?:png|jpeg|webp|avif);base64,[A-Za-z0-9+/=]+$/),
    })
    .parse(req.body);
  if (processing >= 2) {
    busy(res);
    return;
  }
  processing++;
  const id = randomUUID();
  const url = "/uploads/" + id + ".webp";
  const temporary = dir + "/" + id + ".part";
  try {
    try {
      const input = sharp(Buffer.from(image.split(",")[1], "base64"), {
        limitInputPixels: 24000000,
        failOn: "warning",
      });
      const { format, pages } = await input.metadata();
      if (
        !["jpeg", "webp", "png", "avif", "heif"].includes(format) ||
        (pages ?? 1) > 1
      )
        throw Error();
      await input
        .timeout({ seconds: 10 })
        .rotate()
        .resize(1400, 1400, { fit: "inside", withoutEnlargement: true })
        .webp()
        .toFile(temporary);
    } catch {
      res.status(400).json({ error: "Не удалось обработать изображение" });
      return;
    }
    const user = res.locals.user;
    if (
      !res.locals.authorized() ||
      (user.role !== "owner" && getUser(db, user.id)?.role !== "manager")
    ) {
      res.status(403).json({ error: "Недостаточно прав" });
      return;
    }
    await rename(temporary, dir + url);
    audit(db, user.id, "Загружено фото " + url);
    res.json({ url });
  } finally {
    processing--;
    await rm(temporary, { force: true });
  }
});
let exporting = false;
app.get("/api/admin/backup", async (_req, res) => {
  if (res.locals.user.role !== "owner") {
    res.status(403).json({ error: "Доступно только владельцу" });
    return;
  }
  if (exporting) {
    busy(res);
    return;
  }
  exporting = true;
  let work: string | undefined;
  try {
    audit(db, "owner", "Экспорт базы");
    work = await mkdtemp(resolve(tmpdir(), "viso-export-"));
    const file = resolve(work, "store.db");
    const deadline = Date.now() + 15000;
    await backup(db, file, {
      progress: () => {
        if (res.destroyed || Date.now() > deadline)
          throw Error("Export stopped");
      },
    });
    if (!res.locals.authorized()) {
      res.status(401).json({ error: "Сеанс завершён" });
      return;
    }
    if (!res.destroyed)
      await new Promise<void>((done, reject) => {
        res.download(file, "viso.db", { cacheControl: false }, (err) =>
          err ? reject(err) : done(),
        );
      });
  } finally {
    exporting = false;
    if (work) await rm(work, { recursive: true, force: true });
  }
});
app.use("/api", (_, res) => {
  res.status(404).json({ error: "Не найдено" });
});
app.use(
  "/uploads",
  express.static(dir + "/uploads", {
    immutable: true,
    maxAge: "1y",
    index: false,
    redirect: false,
  }),
);
app.use(
  "/assets",
  express.static("dist/assets", { immutable: true, maxAge: "1y" }),
);
app.use(express.static("dist", { index: false }));
app.get(["/", "/admin", "/admin/"], (_, res) =>
  res.set("Cache-Control", "no-cache").sendFile(resolve("dist/index.html")),
);
const errors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: "Проверьте поле «" + err.issues[0]?.path.join(".") + "»",
    });
    return;
  }
  if (err.status >= 400 && err.status < 500) {
    res.status(err.status).json({
      error:
        err.type || err.code
          ? "Проверьте формат и размер запроса"
          : err.message,
    });
    return;
  }
  if (err.status === 503) {
    res.status(503).json({ error: err.message });
    return;
  }
  if (
    err.code === "ERR_SQLITE_ERROR" &&
    [5, 6, 10, 13, 14].includes(err.errcode & 255)
  ) {
    log("database_unavailable", { code: err.errcode }, "error");
    busy(res);
    return;
  }
  log(
    "server_error",
    {
      requestId: String(res.getHeader("X-Request-Id") || ""),
      code: err.code === "ERR_SQLITE_ERROR" ? "sqlite" : "internal",
    },
    "error",
  );
  res.status(500).json({ error: "Внутренняя ошибка сервера" });
};
app.use(errors);
const server = app.listen(config.port, config.host, () =>
  log("started", { port: config.port }),
);
server.requestTimeout = 25000;
server.headersTimeout = 10000;
server.keepAliveTimeout = 5000;
server.setTimeout(30000);
server.maxRequestsPerSocket = 500;
let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  log("shutdown");
  drain();
  bot?.stop();
  setTimeout(() => process.exit(1), 20000).unref();
  server.close(() => {
    db.close();
    log("stopped");
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
