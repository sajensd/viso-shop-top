import { afterEach, expect, test, vi } from "vitest";
import { GrammyError } from "grammy";
import { delivery } from "./delivery";
vi.mock("node:timers/promises", () => ({
  setTimeout: (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const job = { id: "1", text: "test" };
test("Telegram retries explicit transient rejection with bounded backoff in order", async () => {
  vi.useFakeTimers();
  const reject = new GrammyError(
    "test",
    { ok: false, error_code: 503, description: "unavailable" },
    "sendMessage",
    {},
  );
  const send = vi
    .fn()
    .mockRejectedValueOnce(reject)
    .mockRejectedValueOnce(reject)
    .mockResolvedValue(undefined);
  const worker = delivery(send);
  worker.add(job);
  worker.add({ ...job, text: "next" });
  await vi.advanceTimersByTimeAsync(499);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(send).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(send.mock.calls.map(([j]) => j.text)).toEqual([
    "test",
    "test",
    "test",
    "next",
  ]);
  worker.close();
});
test("timeouts do not replay uncertain sends, worker pauses and refuses overflow", async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  const send = vi.fn().mockRejectedValue(new Error("timeout"));
  const worker = delivery(send);
  for (let i = 0; i < 101; i++) expect(worker.add(job)).toBe(true);
  expect(worker.add(job)).toBe(false);
  await vi.advanceTimersByTimeAsync(29999);
  expect(send).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(4);
  worker.close();
  await vi.advanceTimersByTimeAsync(30000);
  expect(send).toHaveBeenCalledTimes(4);
});
