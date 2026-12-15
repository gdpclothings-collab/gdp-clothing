// Offline only. Never connects to Storage. Use trusted, quiescent local directories.
import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  scryptSync,
} from "node:crypto";
import { readFile, writeFile, lstat, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
const hash = (b) => createHash("sha256").update(b).digest("hex");
function requireTrue(ok) {
  if (!ok) throw Error("Integrity or coverage check failed");
}
function parts(o) {
  const p = [o.bucket, ...o.path.split("/")];
  requireTrue(
    p.every(
      (v) =>
        typeof v === "string" &&
        v &&
        v !== "." &&
        v !== ".." &&
        !/[\\:\x00-\x1f]/.test(v),
    ),
  );
  return p;
}
async function read(root, segments) {
  let file = path.resolve(root);
  requireTrue((await lstat(file)).isDirectory());
  for (let i = 0; i < segments.length; i++) {
    file = path.join(file, segments[i]);
    const s = await lstat(file);
    requireTrue(
      i === segments.length - 1
        ? s.isFile() && s.nlink === 1 && s.size <= 128 * 1024 * 1024
        : s.isDirectory(),
    );
  }
  return readFile(file);
}
export function compare(manifest, inventory) {
  const seen = new Set(),
    groups = new Map();
  requireTrue(inventory.length > 0 && manifest.objects.length > 0);
  for (const b of inventory) {
    requireTrue(!groups.has(b.bucket));
    groups.set(b.bucket, []);
    if (Number(b.objects) > 0) requireTrue(manifest.buckets.includes(b.bucket));
  }
  for (const o of manifest.objects) {
    const name = parts(o).join("/");
    requireTrue(!seen.has(name));
    seen.add(name);
    requireTrue(
      groups.has(o.bucket) &&
        Number.isSafeInteger(o.bytes) &&
        o.bytes >= 0 &&
        /^[0-9a-f]{64}$/.test(o.sha256) &&
        Number.isFinite(Date.parse(o.updated_at)),
    );
    groups.get(o.bucket).push(o);
  }
  for (const b of inventory) {
    const list = groups.get(b.bucket);
    requireTrue(
      list.length === b.objects &&
        String(list.reduce((s, o) => s + o.bytes, 0)) === String(b.bytes),
    );
    const fingerprint = hash(
      list
        .map(
          (o) => hash(o.path) + ":" + o.bytes + ":" + Date.parse(o.updated_at),
        )
        .sort()
        .join("\n"),
    );
    requireTrue(fingerprint === b.fingerprint);
  }
}
export function crypt(key, label, data, encrypt) {
  const nonce = encrypt ? randomBytes(12) : data.subarray(0, 12);
  const cipher = (encrypt ? createCipheriv : createDecipheriv)(
    "aes-256-gcm",
    key,
    nonce,
  );
  cipher.setAAD(Buffer.from("GDP-storage-v1/" + label));
  if (!encrypt) cipher.setAuthTag(data.subarray(-16));
  const out = Buffer.concat([
    cipher.update(encrypt ? data : data.subarray(12, -16)),
    cipher.final(),
  ]);
  return encrypt ? Buffer.concat([nonce, out, cipher.getAuthTag()]) : out;
}
export async function run(mode, root, inventory, out, pass) {
  requireTrue(
    ["seal", "verify", "extract"].includes(mode) &&
      typeof pass === "string" &&
      pass.length >= 20,
  );
  const seal = mode === "seal",
    writing = mode !== "verify";
  const salt = seal ? randomBytes(16) : await read(root, ["salt"]);
  requireTrue(salt.length === 16);
  const key = scryptSync(pass, salt, 32, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 256 * 1024 * 1024,
  });
  const manifest = JSON.parse(
    seal
      ? await read(root, ["manifest.json"])
      : crypt(key, "manifest", await read(root, ["index.bin"]), false),
  );
  compare(manifest, inventory);
  if (mode === "extract" && process.platform === "win32") {
    const paths = new Set();
    for (const o of manifest.objects) {
      const segments = parts(o);
      for (const segment of segments) {
        requireTrue(
          !/[<>:"|?*]|[. ]$|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(
            segment,
          ),
        );
      }
      const name = segments.join("/").toUpperCase();
      requireTrue(!paths.has(name));
      paths.add(name);
    }
  }
  if (writing) {
    requireTrue(
      out &&
        path.resolve(out) !== path.resolve(root) &&
        !path.resolve(out).startsWith(path.resolve(root) + path.sep),
    );
    await mkdir(out, { mode: 0o700 });
  }
  const put = (file, data) =>
    writeFile(file, data, { flag: "wx", mode: 0o600 });
  try {
    if (seal) await put(path.join(out, "salt"), salt);
    for (const [i, o] of manifest.objects.entries()) {
      const filename = i + ".bin",
        label = i + "/" + o.sha256;
      const data = seal
        ? await read(root, parts(o))
        : crypt(key, label, await read(root, [filename]), false);
      requireTrue(data.length === o.bytes && hash(data) === o.sha256);
      if (seal)
        await put(path.join(out, filename), crypt(key, label, data, true));
      if (mode === "extract") {
        const file = path.join(out, ...parts(o));
        await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        await put(file, data);
      }
    }
    if (writing)
      await put(
        path.join(out, seal ? "index.bin" : "manifest.json"),
        seal
          ? crypt(key, "manifest", Buffer.from(JSON.stringify(manifest)), true)
          : JSON.stringify(manifest),
      );
    return manifest.objects.length;
  } catch (e) {
    if (writing) await rm(out, { recursive: true, force: true });
    throw e;
  } finally {
    key.fill(0);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [mode, root, inventory, out] = process.argv.slice(2);
  try {
    const n = await run(
      mode,
      root,
      JSON.parse(await readFile(inventory, "utf8")),
      out,
      process.env.GDP_ARCHIVE_PASSPHRASE,
    );
    console.log(mode, "verified objects", n);
  } catch {
    console.error(
      "Stopped. Check the key, inventory, local files and new destination.",
    );
    process.exitCode = 1;
  }
}
