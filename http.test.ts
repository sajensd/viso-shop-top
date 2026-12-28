import { test, expect, beforeEach, afterEach } from "vitest";
import { createHmac, randomBytes } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, renameSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { configuration } from "./config";
import type { AdminState } from "../contract";

const token = "10001:" + randomBytes(25).toString("base64url");
const password = randomBytes(32).toString("hex");
const origin = "https://shop.invalid";
function signed() {
  const data = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: 42, first_name: "Synthetic customer" }),
  });
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  data.set(
    "hash",
    createHmac("sha256", key)
      .update([...data].map(([k, v]) => k + "=" + v).join("\n"))
      .digest("hex"),
  );
  return data.toString();
}
let child: ChildProcess, dir: string, url: string, logs: string;
const env = {
  NODE_ENV: "production",
  ADMIN_PASSWORD: password,
  APP_URL: origin,
  BOT_TOKEN: token,
};
async function start() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const addr = socket.address();
  if (!addr || typeof addr === "string") throw Error("Missing local port");
  socket.close();
  url = "http://127.0.0.1:" + addr.port;
  child = spawn(process.execPath, ["--import", "tsx", "server/main.ts"], {
    env: {
      ...env,
      PATH: process.env.PATH,
      DATA_DIR: dir,
      PORT: String(addr.port),
      HOST: "127.0.0.1",
      BOT_POLLING: "false",
    },
  });
  child.stdout!.on("data", (s) => (logs += s));
  child.stderr!.on("data", (s) => (logs += s));
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    if (
      logs.includes('"event":"started"') &&
      (await fetch(url + "/health/ready")).ok
    )
      return;
    await sleep(50);
  }
  throw Error("Test server failed to start");
}
async function stop() {
  if (!child || child.exitCode !== null) return;
  const exit = once(child, "exit");
  child.kill("SIGTERM");
  expect((await exit)[0]).toBe(0);
  expect(logs).toContain('"event":"stopped"');
  for (const field of [password, token, "Synthetic customer", "hash="])
    expect(logs).not.toContain(field);
  logs = "";
}
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "viso-http-"));
  logs = "";
  await start();
}, 15000);
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});
function api(
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
) {
  return fetch(url + "/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "X-Viso": "1",
      Origin: origin,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  });
}
async function login() {
  const r = await api("login", {}, { password });
  expect(r.status).toBe(200);
  const value = r.headers.get("set-cookie")!;
  for (const s of [
    "__Host-viso_admin=",
    "HttpOnly",
    "Secure",
    "SameSite=Strict",
    "Max-Age=3600",
  ])
    expect(value).toContain(s);
  return { cookie: value.split(";")[0] };
}

test("production identity boundaries, role changes and logout persist across restart", async () => {
  const customer = { "X-Telegram-Init": signed() };
  expect((await api("state")).status).toBe(401);
  const state = await api("state", customer);
  expect(state.headers.get("cache-control")).toBe("no-store");
  expect(await state.json()).toMatchObject({
    products: [],
    settings: { maintenance: true },
    user: { id: "42", role: "customer" },
  });
  expect((await api("admin", customer)).status).toBe(403);
  const owner = await login();
  expect((await api("state", owner)).status).toBe(401);
  const admin: AdminState = await (await api("admin", owner)).json();
  const { id, revision } = admin.users[0];
  expect(
    (await api("admin/role", owner, { id, role: "manager", revision })).status,
  ).toBe(200);
  expect(await (await api("admin", customer)).json()).toMatchObject({
    audit: [],
    users: [],
    user: { role: "manager" },
  });
  expect((await api("admin/backup", customer)).status).toBe(403);
  expect((await api("admin/settings", customer, {})).status).toBe(403);
  expect((await api("logout", customer, {})).status).toBe(200);
  expect((await api("admin", customer)).status).toBe(401);
  expect((await api("state", customer)).status).toBe(200);
  await stop();
  await start();
  expect((await api("admin", owner)).status).toBe(401);
  expect((await api("admin", customer)).status).toBe(401);
  const next = await login();
  expect((await api("logout", next, {})).status).toBe(200);
  expect((await api("admin", next)).status).toBe(401);
}, 15000);

test("request limits, private responses and recovery from SQLite contention", async () => {
  expect((await fetch(url + "/health/live")).ok).toBe(true);
  expect(
    (await api("login", { Origin: "https://other.invalid" }, { password }))
      .status,
  ).toBe(403);
  const owner = await login();
  expect(
    (await api("admin/upload", owner, { image: "data:image/png;base64,AAAA" }))
      .status,
  ).toBe(400);
  const db = new DatabaseSync(join(dir, "store.db"));
  try {
    db.exec("BEGIN IMMEDIATE");
    const result = await api("admin/categories", owner, {});
    expect(result.status).toBe(503);
    expect(result.headers.get("retry-after")).toBeTruthy();
    db.exec("ROLLBACK");
    expect((await api("admin", owner)).status).toBe(200);
    expect(db.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe(
      "ok",
    );
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    db.close();
  }
  expect((await api("login", {}, { password: "x".repeat(5000) })).status).toBe(
    413,
  );
  for (let i = 0; i < 4; i++)
    expect((await api("login", {}, { password: "" })).status).toBe(401);
  const limited = await api("login", {}, { password });
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBeTruthy();
  expect((await api("admin", owner)).status).toBe(200);
});

test("readiness reports a missing uploads volume and recovers without restart", async () => {
  const uploads = join(dir, "uploads");
  renameSync(uploads, uploads + "-offline");
  expect((await fetch(url + "/health/ready")).status).toBe(503);
  expect((await fetch(url + "/health/live")).status).toBe(200);
  renameSync(uploads + "-offline", uploads);
  expect((await fetch(url + "/health/ready")).status).toBe(200);
});

test("production refuses demo, short passwords, missing token and non-HTTPS", () => {
  for (const settings of [
    { DEMO_MODE: "true" },
    { ADMIN_PASSWORD: "short" },
    { BOT_TOKEN: "" },
    { BOT_TOKEN: "invalid" },
    { BOT_TOKEN: "   " },
    { APP_URL: "http://shop.invalid" },
  ]) {
    expect(() => configuration({ ...env, ...settings })).toThrow();
  }
});
