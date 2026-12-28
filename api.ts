type TelegramApp = {
  initData?: string;
  ready(): void;
  expand(): void;
  HapticFeedback?: { impactOccurred(type: string): void };
};
export const tg = () =>
  (window as Window & { Telegram?: { WebApp?: TelegramApp } }).Telegram?.WebApp;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "X-Viso": "1" };
  const init = tg()?.initData;
  if (init) headers["X-Telegram-Init"] = init;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    body === undefined ? 7000 : 20000,
  );
  try {
    const res = await fetch("/api" + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: controller.signal,
    });
    const value = await res.json().catch(() => null);
    if (!res.ok || !value) {
      const fallback =
        res.status === 429
          ? "Слишком много запросов. Повторите через минуту."
          : "Магазин временно недоступен. Повторите попытку.";
      const delay = Number(res.headers.get("Retry-After")) * 1000;
      throw new ApiError(
        value?.error || fallback,
        res.ok ? 502 : res.status,
        delay,
      );
    }
    return value as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      controller.signal.aborted
        ? "Сервер не ответил вовремя. Проверьте подключение."
        : "Нет связи с магазином. Проверьте подключение и повторите попытку.",
      0,
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function api<T = unknown>(
  path: string,
  body?: unknown,
): Promise<T> {
  // Only transient read failures are retried. Never replay a mutation or a 429.
  for (let attempt = 0; ; attempt++) {
    try {
      return await request<T>(path, body);
    } catch (error) {
      if (
        body !== undefined ||
        attempt >= 2 ||
        !navigator.onLine ||
        !(error instanceof ApiError) ||
        !(error.retryAfterMs >= 0 && error.retryAfterMs <= 3000) ||
        ![0, 502, 503, 504].includes(error.status)
      )
        throw error;
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.max(error.retryAfterMs, 250 * 2 ** attempt) +
            Math.random() * 150,
        ),
      );
    }
  }
}
