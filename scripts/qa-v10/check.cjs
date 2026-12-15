const http = require("node:http"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");
const url = "http://127.0.0.1:59992";
const server = http.createServer((req, res) => {
  const port = req.url.startsWith("/auth/v1/")
    ? 59990
    : req.url.startsWith("/storage/v1/")
      ? 59998
      : 0;
  if (!port) {
    res.writeHead(404).end();
    return;
  }
  const headers = { ...req.headers, host: "127.0.0.1:" + port };

  const proxy = http.request(
    {
      hostname: "127.0.0.1",
      port,
      path: req.url.replace(/^\/(auth|storage)\/v1/, ""),
      method: req.method,
      headers,
    },
    (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    },
  );
  proxy.on("error", () => res.writeHead(502).end());
  req.pipe(proxy);
});
const db = new (require("pg").Client)({
  host: "127.0.0.1",
  port: 54877,
  user: "postgres",
  database: "postgres",
  password: process.env.QA_PASSWORD,
});
function totp(secret) {
  const bits = [...secret.replace(/=+$/, "")]
    .map((c) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(c)
        .toString(2)
        .padStart(5, "0"),
    )
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const hash = crypto.createHmac("sha1", key).update(counter).digest();
  return String(
    (hash.readUInt32BE(hash.at(-1) & 15) & 2147483647) % 1000000,
  ).padStart(6, "0");
}
function ok(r) {
  if (r.error) throw Error(r.error.message);
  return r.data;
}
async function login(name) {
  const c = createClient(url, process.env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const credentials = {
    email: name + "@example.com",
    password: crypto.randomUUID(),
  };
  const user = ok(await c.auth.signUp(credentials)).user;
  await c.auth.signOut();
  const { session } = ok(await c.auth.signInWithPassword(credentials));
  assert.equal(session.user.id, user.id);
  await db.query("insert into profiles values($1,$2)", [
    user.id,
    name === "review" ? "admin" : "customer",
  ]);
  return c;
}
async function elevate(c) {
  const factor = ok(await c.auth.mfa.enroll({ factorType: "totp" }));
  const challenge = ok(await c.auth.mfa.challenge({ factorId: factor.id }));
  ok(
    await c.auth.mfa.verify({
      factorId: factor.id,
      challengeId: challenge.id,
      code: totp(factor.totp.secret),
    }),
  );
  assert.equal(
    ok(await c.auth.mfa.getAuthenticatorAssuranceLevel()).currentLevel,
    "aal2",
  );
}
const fs = require("node:fs"),
  zlib = require("node:zlib");
function artwork() {
  function chunk(name, bytes) {
    const size = Buffer.alloc(4),
      crc = Buffer.alloc(4),
      data = Buffer.concat([Buffer.from(name), bytes]);
    size.writeUInt32BE(bytes.length);
    crc.writeUInt32BE(zlib.crc32(data));
    return Buffer.concat([size, data, crc]);
  }
  const w = 3508,
    h = 4961,
    header = Buffer.alloc(13),
    density = Buffer.alloc(9);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 6;
  density.writeUInt32BE(11811);
  density.writeUInt32BE(11811, 4);
  density[8] = 1;
  const pixels = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    let i = y * (w * 4 + 1) + 1 + 4 * (y % w);
    pixels.writeUInt32BE(0x32aeffff, i);
  }
  return Buffer.concat([
    Buffer.from("89504E470D0A1A0A", "hex"),
    chunk("IHDR", header),
    chunk("pHYs", density),
    chunk("IDAT", zlib.deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
async function main() {
  await db.connect();
  await new Promise((r) => server.listen(59992, "127.0.0.1", r));
  const catalog = fs.readFileSync("scripts/qa-v9/catalog.sql", "utf8");
  const helpers = [
    ...catalog.matchAll(
      /CREATE OR REPLACE FUNCTION (?:private|public)\.(?:is_admin|is_admin_step_up_authorized|admin_step_up_authorized)\(\)[\s\S]*?\$function\$;/g,
    ),
  ].map((m) => m[0]);
  assert.equal(helpers.length, 4);
  await db.query(
    "create schema private;grant usage on schema private,auth to anon,authenticated,service_role;" +
      catalog
        .slice(
          catalog.indexOf("create table profiles"),
          catalog.indexOf("create table storage.objects"),
        )
        .replaceAll(
          "create function auth.",
          "create or replace function auth.",
        ) +
      helpers.join("\n") +
      catalog.slice(
        catalog.indexOf('create policy "dtf_artwork_admin_delete"'),
        catalog.indexOf("grant select on public.order_items"),
      ),
  );
  await db.query(
    "alter table finance_expenses enable row level security;grant select on finance_expenses to authenticated",
  );
  const a = await login("customer-a"),
    b = await login("customer-b"),
    admin = await login("review");
  const service = createClient(url, process.env.QA_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const uid = ok(await a.auth.getUser()).user.id;
  const bytes = artwork(),
    digest = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
  const file = uid + "/qa.png",
    buckets = [
      "customer-uploads",
      "artwork-production",
      "dtf-artwork",
      "design-proofs",
      "product-images",
    ];
  for (const bucket of buckets) {
    ok(
      await service.storage.createBucket(bucket, {
        public: bucket === "product-images",
      }),
    );
    ok(
      await (bucket === "customer-uploads" ? a : service).storage
        .from(bucket)
        .upload(file, bytes, { contentType: "image/png" }),
    );
  }
  const sign = (client, bucket = "customer-uploads", ttl = 60) =>
    client.storage.from(bucket).createSignedUrl(file, ttl);
  const read = (client, bucket) => client.storage.from(bucket).download(file);
  const denied = async (promise) => {
    const r = await promise;
    assert(
      r.error &&
        !r.data &&
        [400, 401, 403, 404].includes(
          Number(r.error.status || r.error.statusCode),
        ),
      "Expected access denial",
    );
  };
  const oldLink = ok(await sign(admin)).signedUrl;
  console.log(
    "FAIL baseline AAL1 administrator can sign private synthetic artwork",
  );
  await db.query(
    fs.readFileSync(
      "supabase/release-review/20261215000100_private_artwork_admin_mfa.sql",
      "utf8",
    ),
  );
  const anon = createClient(url, process.env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const old = await fetch(oldLink);
  assert(old.ok);
  await old.arrayBuffer();
  console.log(
    "PASS previously signed link remains valid during TTL, plan for expiry",
  );
  for (const bucket of buckets.slice(0, 4)) {
    await denied(sign(anon, bucket));
    await denied(read(anon, bucket));
    await denied(sign(admin, bucket));
    await denied(read(admin, bucket));
    await denied(sign(b, bucket));
    await denied(read(b, bucket));
  }
  await denied(
    admin.storage.from("artwork-production").upload("blocked.png", bytes),
  );
  ok(await read(admin, "product-images"));
  console.log(
    "PASS anonymous, AAL1 admin and other customer denied private downloads and URL issuance, public image allowed",
  );
  const signed = ok(await sign(a, "customer-uploads", 3)).signedUrl;
  const r = await fetch(signed);
  assert(r.ok);
  const copy = Buffer.from(await r.arrayBuffer());
  assert.equal(digest(copy), digest(bytes));
  assert.equal(copy.readUInt32BE(16), 3508);
  assert.equal(copy.readUInt32BE(20), 4961);
  const at = copy.indexOf("pHYs") + 4;
  assert.equal(copy.readUInt32BE(at), 11811);
  assert.equal(copy.readUInt32BE(at + 4), 11811);
  assert.equal(copy[at + 8], 1);
  console.log(
    "PASS owner signed download SHA-256, 3508 x 4961 RGBA and 300 DPI",
  );
  await elevate(admin);
  for (const bucket of buckets.slice(0, 4)) {
    ok(await sign(admin, bucket));
    assert.equal(
      digest(Buffer.from(await ok(await read(admin, bucket)).arrayBuffer())),
      digest(bytes),
    );
  }
  ok(
    await admin.storage.from("artwork-production").upload("review.png", bytes),
  );
  await elevate(b);
  await denied(sign(b));
  console.log(
    "PASS GoTrue TOTP AAL2 administrator signs and reads all four private buckets and uploads production art, AAL2 non-owner denied",
  );
  await new Promise((r) => setTimeout(r, 4100));
  const expired = await fetch(signed);
  assert([400, 401, 403].includes(expired.status), "Expiry was not enforced");
  console.log("PASS expired signed URL rejected");
  await service.storage
    .createBucket("finance-receipts", { public: false })
    .then(ok);
  const { backup } = await import("./backup.mjs");
  const { run } = await import("../qa-v9/offline.mjs");
  const inv = (
    await db.query(fs.readFileSync("scripts/qa-v9/inventory.sql", "utf8"))
  ).rows;
  const work = fs.mkdtempSync(require("node:os").tmpdir() + "/v10-");
  let downloads = 0;
  const request = async (endpoint, body) => {
    if (endpoint.startsWith("/object/")) {
      if (!body) downloads++;
    }
    const r = await fetch(url + "/storage/v1" + endpoint, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + process.env.QA_SERVICE_KEY,
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
    });
    assert(r.ok, "Local API " + r.status);
    return r;
  };
  try {
    const pass = crypto.randomUUID(),
      folder = work + "/sealed";
    await assert.rejects(
      backup(
        inv.map((b) => ({ ...b, objects: b.objects + 1 })),
        folder,
        pass,
        request,
      ),
      /coverage/,
    );
    assert.equal(downloads, 0);
    const receipt = await backup(inv, folder, pass, request);
    assert.equal(receipt.count, 6);
    assert.equal(downloads, 6);
    await run("extract", folder, inv, work + "/restored", pass);
    for (const bucket of buckets)
      assert.equal(
        digest(fs.readFileSync(work + "/restored/" + bucket + "/" + file)),
        digest(bytes),
      );
    assert.equal(
      digest(fs.readFileSync(work + "/restored/artwork-production/review.png")),
      digest(bytes),
    );
    console.log(
      "PASS stale inventory stopped before transfer, six local objects sealed, decrypted and recovered byte-identically",
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
main()
  .catch((e) => {
    console.error(
      e.name,
      String(e.message)
        .replace(/\S{32,}/g, "[hidden]")
        .slice(0, 160),
      e.stack
        ?.split("\n")
        .filter((x) => x.includes("check.cjs"))
        .slice(0, 2),
    );
    process.exitCode = 1;
  })
  .finally(() => {
    server.close();
    db.end();
  });
