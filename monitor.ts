import { accessSync, constants, statfsSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import type { Express, RequestHandler } from "express";
import type { DatabaseSync } from "node:sqlite";

// Only allow application-defined fields. Never serialize headers, URLs, payloads or exceptions.
export function log(
  event: string,
  fields: Record<string, string | number | boolean> = {},
  level: "info" | "warn" | "error" = "info",
) {
  console.log(
    JSON.stringify({ time: new Date().toISOString(), level, event, ...fields }),
  );
}

export function monitor(app: Express, db: DatabaseSync, dir: string) {
  let draining = false;
  const loop = monitorEventLoopDelay({ resolution: 25 });
  loop.enable();
  let previous = process.cpuUsage();
  let since = performance.now();
  let requests = 0,
    errors = 0,
    limited = 0,
    totalMs = 0;
  function ready() {
    try {
      accessSync(dir + "/store.db", constants.R_OK | constants.W_OK);
      accessSync(dir + "/uploads", constants.W_OK);
      const fs = statfsSync(dir);
      return (
        !draining &&
        fs.bavail * fs.bsize > 16 * 1024 * 1024 &&
        !!db.prepare("SELECT 1 FROM config WHERE id='settings'").get()
      );
    } catch {
      return false;
    }
  }
  app.get("/health/live", (_, res) =>
    res.set("Cache-Control", "no-store").json({ status: "live" }),
  );
  app.get("/health/ready", (_, res) => {
    const ok = ready();
    res
      .set("Cache-Control", "no-store")
      .status(ok ? 200 : 503)
      .json({ status: ok ? "ready" : "unavailable" });
  });
  app.use("/api", (req, res, next) => {
    const start = performance.now();
    const requestId = randomUUID();
    res.set({ "X-Request-Id": requestId, "Cache-Control": "no-store" });
    res.once("finish", () => {
      const ms = performance.now() - start;
      requests++;
      totalMs += ms;
      if (res.statusCode >= 500) errors++;
      if (res.statusCode === 429) limited++;
      if (ms > 500 || res.statusCode >= 400)
        log(
          "request",
          {
            requestId,
            route: req.route?.path ?? "api",
            status: res.statusCode,
            ms: Math.round(ms),
          },
          res.statusCode >= 500 ? "error" : "warn",
        );
    });
    if (draining) {
      busy(res);
      return;
    }
    next();
  });
  const timer = setInterval(() => {
    const cpu = process.cpuUsage();
    const now = performance.now();
    const ok = ready();
    log(
      "metrics",
      {
        requests,
        errors,
        limited,
        meanMs: Math.round(totalMs / Math.max(1, requests)),
        rssBytes: process.memoryUsage.rss(),
        cpuPercent: Math.round(
          (cpu.system + cpu.user - previous.system - previous.user) /
            (now - since) /
            10,
        ),
        lagP99Ms: Math.round(loop.percentile(99) / 1e6),
        ready: ok,
      },
      ok ? "info" : "error",
    );
    loop.reset();
    previous = cpu;
    since = now;
    requests = errors = limited = totalMs = 0;
  }, 60000).unref();
  return () => {
    draining = true;
    clearInterval(timer);
    loop.disable();
  };
}

export function busy(res: import("express").Response) {
  res
    .set("Retry-After", "3")
    .status(503)
    .json({ error: "Магазин временно занят. Повторите попытку." });
}

export function capacity(limit: number): RequestHandler {
  let active = 0;
  return (_, res, next) => {
    if (active >= limit) {
      busy(res);
      return;
    }
    active++;
    res.once("close", () => active--);
    next();
  };
}
