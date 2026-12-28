import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createSnapshot, restore } from "./backup";

let temp: string,
  key: string,
  data: string,
  root: string,
  target: string,
  db: DatabaseSync;
const image = "synthetic-image-content";

beforeEach(async () => {
  temp = await mkdtemp(join(process.cwd(), ".viso-backup-"));
  vi.stubEnv("TMPDIR", temp);
  key = join(temp, "test.key");
  data = join(temp, "data");
  root = join(temp, "snapshots");
  target = join(temp, "restored");
  await writeFile(key, randomBytes(32), { mode: 0o600 });
  await mkdir(root);
  await mkdir(join(data, "uploads"), { recursive: true });
  await writeFile(join(data, "uploads", "a.webp"), image);
  db = new DatabaseSync(join(data, "store.db"));
  db.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE products(data TEXT);
    INSERT INTO products VALUES ('{"images":["/uploads/a.webp"]}');
  `);
});

afterEach(async () => {
  db.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(temp, { recursive: true });
});

test("restores a consistent WAL snapshot and encrypted uploads without overwriting live data", async () => {
  const snapshot = join(root, await createSnapshot(data, root, key, 14));
  expect(await readdir(snapshot)).toHaveLength(3);
  expect((await readFile(join(snapshot, "0"))).includes("SQLite format")).toBe(
    false,
  );
  expect((await readFile(join(snapshot, "1"))).includes(image)).toBe(false);
  db.exec("DELETE FROM products");
  await expect(restore(snapshot, data, key)).rejects.toThrow();
  await restore(snapshot, target, key);
  expect(await readFile(join(target, "uploads", "a.webp"), "utf8")).toBe(image);
  const copy = new DatabaseSync(join(target, "store.db"), { readOnly: true });
  try {
    expect(copy.prepare("SELECT COUNT(*) AS n FROM products").get()?.n).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM products").get()?.n).toBe(0);
  } finally {
    copy.close();
  }
});

test.each(["index", "0", "1"])(
  "rejects corruption of %s and removes partial restores",
  async (file) => {
    const snapshot = join(root, await createSnapshot(data, root, key, 14));
    const path = join(snapshot, file);
    const bytes = await readFile(path);
    bytes[bytes.length - 1] ^= 1;
    await writeFile(path, bytes);
    await expect(restore(snapshot, target, key)).rejects.toThrow();
    expect(existsSync(target)).toBe(false);
  },
);

test("rejects missing photos, links, unprotected keys and unsafe locations", async () => {
  await expect(
    createSnapshot(data, join(data, "uploads"), key, 14),
  ).rejects.toThrow();
  await chmod(key, 0o644);
  await expect(createSnapshot(data, root, key, 14)).rejects.toThrow();
  await chmod(key, 0o600);
  const path = join(data, "uploads", "a.webp");
  await rm(path);
  await expect(createSnapshot(data, root, key, 14)).rejects.toThrow();
  await symlink(key, path);
  await expect(createSnapshot(data, root, key, 14)).rejects.toThrow();
  expect(await readdir(root)).toEqual([]);
});

test("expires only old snapshots after a successful verified backup", async () => {
  const past = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.now() - 15 * 86400000);
  const first = await createSnapshot(data, root, key, 14);
  past.mockRestore();
  await mkdir(join(root, "unrelated.viso-backup"));
  await expect(createSnapshot(data, root, key, 0)).rejects.toThrow();
  expect(existsSync(join(root, first))).toBe(true);
  const latest = await createSnapshot(data, root, key, 14);
  expect((await readdir(root)).sort()).toEqual([
    "unrelated.viso-backup",
    latest,
  ]);
});
