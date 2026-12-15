import test from "node:test";
import assert from "node:assert/strict";
import { run } from "./offline.mjs";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomBytes, createHash } from "node:crypto";
const hash = (b) => createHash("sha256").update(b).digest("hex");
test("Offline Storage archive and recovery", async (t) => {
  const dir = await mkdtemp(tmpdir() + "/qa9-"),
    key = randomBytes(32).toString("hex");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const src = dir + "/src",
    out = dir + "/sealed",
    dest = dir + "/new",
    bucket = "customer-uploads",
    path = "sample/é.png";
  await mkdir(src + "/" + bucket + "/sample", { recursive: true });
  const data = randomBytes(512000),
    file = src + "/" + bucket + "/" + path;
  await writeFile(file, data);
  const o = {
    bucket,
    path,
    sha256: hash(data),
    bytes: data.length,
    updated_at: "2026-12-14T01:23:45.123Z",
  };
  const m = { buckets: [bucket], objects: [o] };
  const save = () => writeFile(src + "/manifest.json", JSON.stringify(m));
  await save();
  const inv = [
    {
      bucket,
      objects: 1,
      bytes: o.bytes,
      fingerprint: hash(
        hash(path) + ":" + data.length + ":" + Date.parse(o.updated_at),
      ),
    },
  ];
  await t.test("seal, verify and extract identical bytes", async () => {
    assert.equal(await run("seal", src, inv, out, key), 1);
    assert.equal(await run("verify", out, inv, null, key), 1);
    await run("extract", out, inv, dest, key);
    assert.deepEqual(await readFile(dest + "/" + bucket + "/" + path), data);
  });
  await t.test("reject wrong key", () =>
    assert.rejects(run("verify", out, inv, null, key + "x")),
  );
  await t.test("reject incomplete inventory", () =>
    assert.rejects(run("verify", out, [{ ...inv[0], objects: 2 }], null, key)),
  );
  await t.test("never overwrite existing destination", () =>
    assert.rejects(run("extract", out, inv, dest, key)),
  );
  await t.test(
    "reject corrupt ciphertext and remove incomplete output",
    async () => {
      await writeFile(out + "/0.bin", randomBytes(101));
      await assert.rejects(run("extract", out, inv, dir + "/bad", key));
      await assert.rejects(readFile(dir + "/bad/manifest.json"));
    },
  );
  const seal = () => run("seal", src, inv, dir + "/other", key);
  await t.test("reject changed source bytes", async () => {
    await writeFile(file, randomBytes(data.length));
    await assert.rejects(seal());
  });
  await t.test("reject missing source", async () => {
    await rm(file);
    await assert.rejects(seal());
  });
  await t.test("reject symbolic links", async () => {
    await symlink(dest + "/" + bucket + "/" + path, file);
    await assert.rejects(seal());
  });
  await t.test("reject traversal", async () => {
    o.path = "../escape";
    await save();
    await assert.rejects(seal());
  });
});
