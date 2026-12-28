import { createHmac, timingSafeEqual } from "node:crypto";
import { Bot, InlineKeyboard } from "grammy";
import { z } from "zod";
import type { DatabaseSync } from "node:sqlite";
import type { Order } from "../contract";
import { delivery } from "./delivery";
import { log } from "./monitor";
import type { Configuration } from "./config";
import { ensureUser, getSettings, getUser } from "./data";

export function verifyInit(raw: string, token: string) {
  if (!raw || raw.length > 8192) return;
  const params = new URLSearchParams(raw);
  if (!token || new Set(params.keys()).size !== params.size) return;
  const hash = params.get("hash") || "";
  params.delete("hash");
  params.sort();
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  const sig = createHmac("sha256", key)
    .update([...params].map(([k, v]) => k + "=" + v).join("\n"))
    .digest();
  if (
    !/^[a-f0-9]{64}$/.test(hash) ||
    !timingSafeEqual(sig, Buffer.from(hash, "hex"))
  )
    return;
  const date = params.get("auth_date") || "";
  if (!/^\d{10}$/.test(date)) return;
  const age = Date.now() / 1000 - Number(date);
  if (!Number.isFinite(age) || age < -30 || age >= 3600) return;
  try {
    const user = z
      .object({
        id: z.number().int().positive(),
        first_name: z.string().min(1).max(256),
      })
      .parse(JSON.parse(params.get("user") || ""));
    return { ...user, hash, expires: (Number(date) + 3600) * 1000 };
  } catch {
    return;
  }
}
export function telegram(db: DatabaseSync, config: Configuration) {
  const { token, origin: url } = config;
  if (!token || !url) return;
  const bot = new Bot(token, { client: { timeoutSeconds: 15 } });
  const worker = delivery(({ id, text }) => {
    if (!getUser(db, id)?.notifications) return Promise.resolve();
    return bot.api.sendMessage(id, text);
  });
  bot.command("start", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const user = ensureUser(db, String(ctx.from!.id), ctx.from!.first_name);
    const s = getSettings(db);
    const keyboard = new InlineKeyboard().webApp(s.button, url);
    if (user.role === "manager")
      keyboard.row().webApp("Панель управления", url + "/admin");
    await ctx.reply(s.welcome, { reply_markup: keyboard });
  });
  bot.command(["support", "help"], async (ctx) => {
    const s = getSettings(db);
    await ctx.reply(
      [s.support ? "@" + s.support : "", s.notice || s.welcome]
        .filter(Boolean)
        .join("\n")
        .slice(0, 4000),
    );
  });
  bot.catch(() => log("telegram_command_failed", {}, "error"));
  if (config.polling)
    void bot
      .start({ timeout: 8, allowed_updates: ["message"] })
      .catch(() => log("telegram_polling_failed", {}, "error"));
  return {
    stop() {
      worker.close();
      if (bot.isRunning())
        void bot.stop().catch(() => log("telegram_stop_failed", {}, "warn"));
    },
    notify(o: Order, created: boolean) {
      if (!/^\d+$/.test(o.userId)) return;
      const s = getSettings(db);
      const message = (created ? s.orderText : s.statusText)
        .replaceAll("{id}", o.id)
        .replaceAll("{total}", String(o.total))
        .replaceAll("{status}", () => o.status);
      worker.add({ id: o.userId, text: message.slice(0, 4096) });
    },
  };
}
