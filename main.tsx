import "@fontsource-variable/manrope";
import { createRoot } from "react-dom/client";
import { tg } from "./api";

async function startTelegram() {
  let launch = location.hash.includes("tgWebAppData=");
  try {
    if (launch) sessionStorage.setItem("viso-tg", "1");
    else launch = sessionStorage.getItem("viso-tg") === "1";
  } catch {
    // The launch URL still works when storage is disabled.
  }
  if (!launch) return;
  await new Promise<void>((resolve) => {
    const script = document.createElement("script");
    function finish() {
      clearTimeout(timer);
      script.remove();
      resolve();
    }
    const timer = setTimeout(finish, 4500);
    script.src = "https://telegram.org/js/telegram-web-app.js";
    script.onload = script.onerror = finish;
    document.head.append(script);
  });
  try {
    tg()?.ready();
    tg()?.expand();
  } catch {
    // A partial bridge must not prevent the session check.
  }
}

const root = document.getElementById("root")!;
function failed() {
  const notice = document.createElement("p");
  notice.setAttribute("role", "alert");
  notice.textContent = "Не удалось открыть приложение. Проверьте подключение.";
  const retry = document.createElement("button");
  retry.textContent = "Обновить страницу";
  retry.onclick = () => location.reload();
  root.replaceChildren(notice, retry);
}

async function main() {
  const device = navigator as Navigator & { deviceMemory?: number };
  if (device.hardwareConcurrency <= 2 || (device.deviceMemory ?? Infinity) <= 2)
    document.documentElement.classList.add("low-effects");

  const [{ default: App }] = await Promise.all([
    location.pathname.startsWith("/admin")
      ? import("./Admin")
      : import("./Shop"),
    startTelegram(),
  ]);
  createRoot(root, { onUncaughtError: failed }).render(<App />);
}
void main().catch(failed);
