import { defineConfig } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";

const channel = process.env.BROWSER_CHANNEL;
process.env.TEST_PASS ||= randomBytes(24).toString("hex");
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:3919",
    viewport: { width: 390, height: 844 },
    actionTimeout: 6500,
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        channel,
        launchOptions: {
          executablePath:
            !channel && !process.env.CI && existsSync("/usr/bin/chromium")
              ? "/usr/bin/chromium"
              : undefined,
        },
      },
    },
    ...(process.env.CROSS_BROWSER === "1"
      ? [
          { name: "firefox", use: { browserName: "firefox" as const } },
          { name: "webkit", use: { browserName: "webkit" as const } },
        ]
      : []),
  ],
  webServer: {
    command: "node --import tsx scripts/test-server.mjs",
    url: "http://127.0.0.1:3919/health/ready",
    gracefulShutdown: { signal: "SIGTERM", timeout: 10000 },
    env: {
      HOST: "127.0.0.1",
      PORT: "3919",
      NODE_ENV: "test",
      TRUST_PROXY: "0",
      APP_URL: "",
      BOT_TOKEN: "",
      BOT_TOKEN_FILE: "",
      BOT_POLLING: "false",
      ADMIN_PASSWORD_FILE: "",
      DEMO_MODE: "true",
      ADMIN_PASSWORD: process.env.TEST_PASS,
    },
  },
});
