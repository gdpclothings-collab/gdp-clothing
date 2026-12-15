import { compare, crypt, run } from "../qa-v9/offline.mjs";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import { mkdir, writeFile, readFile, statfs } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
const origin = "https://mcmancxsqlhxnjhlnfkz.supabase.co/storage/v1";
function check(value) {
  if (!value) throw Error("Safety or integrity check stopped export");
}
const sha = (b) => createHash("sha256").update(b).digest("hex");
export async function backup(inventory, folder, pass, request) {
  check(pass.length >= 20);
  const total = inventory.reduce((n, b) => n + Number(b.bytes), 0);
  const space = await statfs(path.dirname(folder));
  check(space.bavail * space.bsize > total + 500000000);
  async function scan() {
    const buckets = await (await request("/bucket")).json();
    check(
      buckets.length === inventory.length &&
        inventory.every((b) =>
          buckets.some((x) => x.id === b.bucket && x.public === b.public),
        ),
    );
    const objects = [];
    let calls = 0;
    for (const { bucket } of inventory) {
      const queue = [""];
      for (const prefix of queue) {
        for (let offset = 0; ; offset += 500) {
          check(++calls < 4000);
          const response = await request(
            "/object/list/" + encodeURIComponent(bucket),
            {
              prefix,
              limit: 500,
              offset,
              sortBy: { column: "name", order: "asc" },
            },
          );
          const rows = await response.json();
          check(Array.isArray(rows) && rows.length <= 500);
          for (const row of rows) {
            check(
              row.name &&
                !row.name.includes("/") &&
                ![".", ".."].includes(row.name),
            );
            const name = prefix + row.name;
            if (!row.id) {
              queue.push(name + "/");
              continue;
            }
            check(
              row.metadata?.size != null &&
                Number(row.metadata.size) < 120 * 1024 * 1024,
            );
            objects.push({
              bucket,
              path: name,
              bytes: Number(row.metadata.size),
              updated_at: row.updated_at,
              sha256: "0".repeat(64),
              etag: row.metadata.eTag || null,
            });
          }
          if (rows.length < 500) break;
        }
      }
    }
    const manifest = { buckets: inventory.map((b) => b.bucket), objects };
    compare(manifest, inventory);
    return manifest;
  }
  const manifest = await scan();
  await mkdir(folder, { mode: 0o700 });
  const put = (name, body) =>
    writeFile(path.join(folder, name), body, { flag: "wx", mode: 0o600 });
  const salt = randomBytes(16),
    key = scryptSync(pass, salt, 32, {
      N: 131072,
      r: 8,
      p: 1,
      maxmem: 256 * 1024 * 1024,
    });
  let transferred = 0;
  try {
    await put("salt", salt);
    for (const [i, o] of manifest.objects.entries()) {
      const target = [o.bucket, ...o.path.split("/")]
        .map(encodeURIComponent)
        .join("/");
      const res = await request("/object/authenticated/" + target);
      check(
        res.status === 200 &&
          (!res.headers.has("content-length") ||
            Number(res.headers.get("content-length")) === o.bytes),
      );
      const data = Buffer.alloc(o.bytes);
      let offset = 0;
      for await (const chunk of res.body) {
        check(offset + chunk.length <= o.bytes);
        data.set(chunk, offset);
        offset += chunk.length;
      }
      check(offset === o.bytes);
      transferred += offset;
      if (o.etag && res.headers.has("etag"))
        check(
          o.etag.replaceAll('"', "") ===
            res.headers.get("etag").replaceAll('"', ""),
        );
      o.sha256 = sha(data);
      await put(i + ".bin", crypt(key, i + "/" + o.sha256, data, true));
      data.fill(0);
      if ((i + 1) % 100 === 0) console.log(i + 1, "objects sealed");
    }
    check(transferred === total);
    const end = await scan();
    const tags = (m) =>
      m.objects.map((o) => JSON.stringify([o.bucket, o.path, o.etag])).sort();
    check(JSON.stringify(tags(manifest)) === JSON.stringify(tags(end)));
    await put(
      "index.bin",
      crypt(key, "manifest", Buffer.from(JSON.stringify(manifest)), true),
    );
  } finally {
    key.fill(0);
  }
  const count = await run("verify", folder, inventory, null, pass);
  const receipt = {
    verifiedUTC: new Date().toISOString(),
    count,
    bytes: total,
    inventorySHA256: sha(JSON.stringify(inventory)),
    encryptedIndexSHA256: sha(await readFile(path.join(folder, "index.bin"))),
    decryptionAndSHA256: "PASS",
  };
  await put("receipt.json", JSON.stringify(receipt, null, 2));
  return receipt;
}
async function main() {
  check(
    process.stdin.isTTY &&
      process.stdout.isTTY &&
      Number(process.versions.node.split(".")[0]) >= 22,
  );
  const inventory = JSON.parse(
    await readFile(
      new URL("../../docs/qa-v9/inventory.json", import.meta.url),
      "utf8",
    ),
  );
  const mode = process.argv[2] || "backup";
  check(["backup", "verify", "recover"].includes(mode));
  const rl = createInterface({
    input: process.stdin,
    output: new Writable({
      write(c, e, done) {
        done();
      },
    }),
    terminal: true,
    historySize: 0,
  });
  const ask = async (msg) => {
    console.log(msg);
    const a = await rl.question("");
    return a;
  };
  const folder = path.resolve("GDP-Sealed");
  let secret, pass;
  try {
    console.log("Inputs are hidden. Keep all keys on this private PC.");
    if (mode === "backup") {
      check(
        (await ask(
          "Confirm current included uncached egress has at least 5 GB spare after other usage, no charges, unmetered connection and private offline destination here. Type READY",
        )) === "READY",
      );
      secret = await ask("Existing GDP server API key (local only)");
      check(
        secret.startsWith("sb_secret_") ||
          (secret.startsWith("eyJ") &&
            JSON.parse(Buffer.from(secret.split(".")[1], "base64url")).role ===
              "service_role"),
      );
    }
    pass = await ask("Archive passphrase (at least 20 characters)");
    check(pass.length >= 20);
    if (mode === "backup")
      check(
        pass === (await ask("Repeat archive passphrase")) && pass !== secret,
      );
  } finally {
    rl.close();
  }
  if (mode !== "backup") {
    console.log(
      "Verified files",
      await run(
        mode === "verify" ? "verify" : "extract",
        folder,
        inventory,
        path.resolve("GDP-Recovered"),
        pass,
      ),
    );
    return;
  }
  const headers = {
    apikey: secret,
    "Content-Type": "application/json",
    "Accept-Encoding": "identity",
  };
  if (secret.startsWith("eyJ")) headers.Authorization = "Bearer " + secret;
  const receipt = await backup(
    inventory,
    folder,
    pass,
    async (endpoint, body) => {
      const r = await fetch(origin + endpoint, {
        headers,
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(120000),
      });
      check(r.ok);
      return r;
    },
  );
  console.log(receipt);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error(
      "BLOCKED. Check local prerequisites, quota, inventory, key and destination. Do not retry transfers automatically. Only a verified archive has receipt.json.",
    );
    process.exitCode = 1;
  });
