import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
if (!existsSync(".env")) {
  writeFileSync(
    ".env",
    readFileSync(".env.example", "utf8").replace(
      "ADMIN_PASSWORD=",
      "ADMIN_PASSWORD=" + randomBytes(24).toString("base64url"),
    ),
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    "Демо включено. Личный пароль панели сохранён в .env (ADMIN_PASSWORD).",
  );
}
