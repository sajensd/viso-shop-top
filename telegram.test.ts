import { test, expect } from "vitest";
import { createHmac } from "node:crypto";
import { verifyInit } from "./telegram";
test("initData: signature, encoding, expiry and duplicates", () => {
  const token = "test-only";
  function signed(ts: number) {
    const user = JSON.stringify({ id: 42, first_name: "А + Б" });
    const key = createHmac("sha256", "WebAppData").update(token).digest();
    const hash = createHmac("sha256", key)
      .update("auth_date=" + ts + "\nuser=" + user)
      .digest("hex");
    return new URLSearchParams({
      user,
      hash,
      auth_date: String(ts),
    }).toString();
  }
  const now = Math.floor(Date.now() / 1000);
  const valid = signed(now);
  expect(verifyInit(valid, token)?.id).toBe(42);
  for (const bad of [
    valid.replace("42", "43").replace("user=", "user=x"),
    valid + "&hash=1",
    signed(now - 4000),
    signed(now + 90),
  ])
    expect(verifyInit(bad, token)).toBeUndefined();
  expect(verifyInit(valid, "other")).toBeUndefined();
});
