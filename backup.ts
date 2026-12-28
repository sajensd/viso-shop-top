import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { z } from "zod";

const namePattern = /^viso-(\d{13})-[a-f0-9-]{36}\.viso-backup$/;
const photo = /^[A-Za-z0-9_-]+\.webp$/;
const manifest = z.object({
  version: z.literal(1),
  id: z.string().regex(namePattern),
  entries: z
    .array(
      z.object({
        file: z.union([z.literal("store.db"), z.string().regex(photo)]),
        nonce: z.string().length(24),
        tag: z.string().length(32),
      }),
    )
    .min(1),
});
type Manifest = z.infer<typeof manifest>;

function checkDatabase(path: string, files: Set<string>) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (
      db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get()
    )
      throw Error("Database integrity check failed");
    for (const { data } of db.prepare("SELECT data FROM products").iterate()) {
      const images: string[] = JSON.parse(String(data)).images;
      for (const url of images) {
        if (url.startsWith("/uploads/") && !files.has(url.slice(9)))
          throw Error("Missing image");
      }
    }
  } finally {
    db.close();
  }
}

async function loadKey(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.mode & 0o077 || info.size !== 32)
    throw Error("Expected a private 32-byte key file");
  return readFile(path);
}

// The encrypted manifest binds every filename and GCM tag to this snapshot.
async function readManifest(dir: string, key: Buffer) {
  const bytes = await readFile(join(dir, "index"));
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const content = Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]);
  const result = manifest.parse(JSON.parse(content.toString()));
  if (result.id !== basename(dir) || result.entries[0].file !== "store.db")
    throw Error("Unexpected snapshot");
  return result;
}

async function unpack(dir: string, key: Buffer, target?: string) {
  const { entries } = await readManifest(dir, key);
  for (const [i, { file, nonce, tag }] of entries.entries()) {
    const source = createReadStream(join(dir, String(i)));
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(nonce, "hex"),
    );
    decipher.setAuthTag(Buffer.from(tag, "hex"));
    if (target) {
      const path = i === 0 ? join(target, file) : join(target, "uploads", file);
      await pipeline(
        source,
        decipher,
        createWriteStream(path, { flags: "wx", mode: 0o600, flush: true }),
      );
    } else {
      await pipeline(source, decipher, async (chunks) => {
        for await (const _chunk of chunks) {
          /* authenticate the entire file */
        }
      });
    }
  }
  if (target)
    checkDatabase(
      join(target, "store.db"),
      new Set(entries.slice(1).map((entry) => entry.file)),
    );
}

export async function restore(dir: string, target: string, keyFile: string) {
  const key = await loadKey(keyFile);
  // Never merge a restored DB with an old WAL, or overwrite an existing directory.
  await mkdir(target, { mode: 0o700 });
  try {
    await mkdir(join(target, "uploads"), { mode: 0o700 });
    await unpack(dir, key, target);
  } catch (error) {
    await rm(target, { force: true, recursive: true });
    throw error;
  }
}

export async function createSnapshot(
  dataDir: string,
  output: string,
  keyFile: string,
  days: number,
) {
  z.number().int().min(1).max(3650).parse(days);
  const key = await loadKey(keyFile);
  const data = await realpath(dataDir);
  const root = await realpath(output);
  if (
    !relative(data, root).startsWith("../") ||
    !relative(root, data).startsWith("../")
  )
    throw Error("Isolate backup storage from live data");
  const uploads = join(data, "uploads");
  const source = join(data, "store.db");
  if (!(await lstat(uploads)).isDirectory() || !(await lstat(source)).isFile())
    throw Error("Missing database or uploads directory");
  const id = "viso-" + Date.now() + "-" + randomUUID() + ".viso-backup";
  const temp = await mkdtemp(join(tmpdir(), ".viso-backup-"));
  const partial = join(root, "." + id);
  const staging = join(partial, id);
  const ready = join(root, id);
  try {
    const copy = join(temp, "store.db");
    const db = new DatabaseSync(source, { readOnly: true, timeout: 5000 });
    try {
      await backup(db, copy);
    } finally {
      db.close();
    }

    // Uploads are immutable and published before being linked from products.
    const files = await readdir(uploads);
    checkDatabase(copy, new Set(files));
    await mkdir(staging, { mode: 0o700, recursive: true });
    const entries: Manifest["entries"] = [];
    for (const [i, file] of ["store.db", ...files].entries()) {
      const path = i === 0 ? copy : join(uploads, file);
      if ((i && !photo.test(file)) || !(await lstat(path)).isFile())
        throw Error("Unexpected file in uploads");
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      await pipeline(
        createReadStream(path),
        cipher,
        createWriteStream(join(staging, String(i)), {
          flags: "wx",
          mode: 0o600,
          flush: true,
        }),
      );
      entries.push({
        file,
        nonce: nonce.toString("hex"),
        tag: cipher.getAuthTag().toString("hex"),
      });
    }
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    const bytes = Buffer.concat([
      cipher.update(JSON.stringify({ version: 1, id, entries })),
      cipher.final(),
    ]);
    await writeFile(
      join(staging, "index"),
      Buffer.concat([nonce, cipher.getAuthTag(), bytes]),
      {
        flag: "wx",
        mode: 0o600,
        flush: true,
      },
    );
    await unpack(staging, key);
    await rename(staging, ready);
  } finally {
    await rm(temp, { force: true, recursive: true });
    await rm(partial, { force: true, recursive: true });
  }
  const cutoff = Date.now() - days * 86_400_000;
  for (const dir of await readdir(root, { withFileTypes: true })) {
    const match = namePattern.exec(dir.name);
    if (
      !dir.isDirectory() ||
      !match ||
      Number(match[1]) >= cutoff ||
      dir.name === id
    )
      continue;
    const path = join(root, dir.name);
    // Expire only snapshots whose manifest authenticates under this key.
    await readManifest(path, key);
    await rm(path, { recursive: true });
  }
  return id;
}

if (import.meta.main) {
  process.umask(0o077);
  const {
    DATA_DIR = "data",
    BACKUP_DIR,
    BACKUP_KEY_FILE,
    BACKUP_RETENTION_DAYS = "14",
  } = process.env;
  const [action, source, target] = process.argv.slice(2);
  try {
    if (!BACKUP_KEY_FILE) throw Error();
    if (action === "create" && BACKUP_DIR && !source) {
      const id = await createSnapshot(
        DATA_DIR,
        BACKUP_DIR,
        BACKUP_KEY_FILE,
        Number(BACKUP_RETENTION_DAYS),
      );
      console.log(JSON.stringify({ event: "backup_created", id }));
    } else if (action === "restore" && source && target) {
      await restore(resolve(source), resolve(target), BACKUP_KEY_FILE);
      console.log(JSON.stringify({ event: "backup_restored" }));
    } else throw Error();
  } catch {
    console.error(JSON.stringify({ event: "backup_failed", level: "error" }));
    process.exitCode = 1;
  }
}
