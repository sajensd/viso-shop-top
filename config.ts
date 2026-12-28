import { readFileSync } from "node:fs";
import { z } from "zod";

export function configuration(env: NodeJS.ProcessEnv) {
  function secret(key: string) {
    const file = env[key + "_FILE"];
    if (file && env[key]) throw Error("Два источника для " + key);
    return file ? readFileSync(file, "utf8").replace(/\r?\n$/, "") : env[key];
  }
  const production = env.NODE_ENV === "production";
  const demo = env.DEMO_MODE === "true";
  const polling = env.BOT_POLLING === "true";
  const password = secret("ADMIN_PASSWORD");
  const token = secret("BOT_TOKEN");
  if (env.APP_URL && !URL.canParse(env.APP_URL))
    throw Error("Некорректный APP_URL");
  const origin = env.APP_URL ? new URL(env.APP_URL) : undefined;
  if (
    origin &&
    (origin.protocol !== "https:" || origin.href !== origin.origin + "/")
  )
    throw Error("APP_URL должен содержать только HTTPS-адрес витрины");
  if (
    (password &&
      (Buffer.byteLength(password) < (production ? 24 : 16) ||
        password.length > 512 ||
        !password.trim())) ||
    (token &&
      (!origin || !/^[1-9]\d{0,19}:[A-Za-z0-9_-]{30,128}$/.test(token))) ||
    (polling && !token) ||
    (production && (demo || !password || !token || !origin))
  )
    throw Error("Проверьте конфигурацию авторизации, APP_URL и демо-режим");
  return {
    production,
    demo,
    polling,
    password,
    token,
    origin: origin?.origin,
    proxy: z.enum(["0", "1"]).parse(env.TRUST_PROXY || "0") === "1",
    port: z.coerce
      .number()
      .int()
      .min(1)
      .max(65535)
      .parse(env.PORT || 3000),
    host: env.HOST || "127.0.0.1",
    dir: env.DATA_DIR || "data",
  };
}
export type Configuration = ReturnType<typeof configuration>;
