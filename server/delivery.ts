import { GrammyError } from "grammy";
import { setTimeout as sleep } from "node:timers/promises";
import { log } from "./monitor";

// A single worker preserves order. Never retry an ambiguous network timeout:
// Telegram may already have accepted the message.
type Job = { id: string; text: string };
export function delivery(send: (job: Job) => Promise<unknown>) {
  const queue: Job[] = [];
  let running = false,
    stopped = false,
    failures = 0,
    resumeAt = 0;
  const stop = new AbortController();
  async function drain() {
    running = true;
    try {
      while (!stopped && queue.length) {
        if (resumeAt > Date.now())
          await sleep(resumeAt - Date.now(), undefined, {
            signal: stop.signal,
          });
        const job = queue.shift()!;
        for (let attempt = 0; !stopped; attempt++) {
          try {
            await send(job);
            failures = 0;
            break;
          } catch (e) {
            const code = e instanceof GrammyError ? e.error_code : 0;
            const delay =
              e instanceof GrammyError
                ? (e.parameters.retry_after ?? 0) * 1000
                : 0;
            if (
              (code === 429 || code >= 500) &&
              attempt < 2 &&
              delay <= 30000
            ) {
              await sleep(Math.max(delay, 500 * 2 ** attempt), undefined, {
                signal: stop.signal,
              });
              continue;
            }
            if (!code || code === 429 || code >= 500 || code === 401) {
              if (++failures >= 3 || code === 429) {
                resumeAt = Date.now() + Math.max(30000, delay);
                log("telegram_circuit_open", { code }, "error");
              }
            }
            log("telegram_delivery_failed", { code }, "warn");
            break;
          }
        }
      }
    } finally {
      running = false;
    }
  }
  return {
    add(job: Job) {
      if (stopped || queue.length >= 100) {
        log("telegram_queue_full", {}, "error");
        return false;
      }
      queue.push(job);
      if (!running)
        void drain().catch(() => {
          if (!stopped) log("telegram_worker_failed", {}, "error");
        });
      return true;
    },
    close() {
      stopped = true;
      stop.abort();
      queue.length = 0;
    },
  };
}
