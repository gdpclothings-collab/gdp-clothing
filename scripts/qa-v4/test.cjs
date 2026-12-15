const http = require("node:http"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");
const url = "http://127.0.0.1:59992";
const server = http.createServer((req, res) => {
  const port = req.url.startsWith("/rest/v1/")
    ? 59991
    : req.url.startsWith("/auth/v1/")
      ? 59990
      : req.url === "/functions/v1/checkout"
        ? 59993
        : req.url === "/functions/v1/submit-sales-lead"
          ? 59994
          : req.url === "/functions/v1/payment-session"
            ? 59995
            : 0;
  if (!port) {
    res.writeHead(404).end();
    return;
  }
  const headers = { ...req.headers, host: "127.0.0.1:" + port };
  if (port === 59991 && !headers.authorization)
    headers.authorization = "Bearer " + headers.apikey;
  const proxy = http.request(
    {
      hostname: "127.0.0.1",
      port,
      path: port >= 59993 ? "/" : req.url.replace(/^\/(auth|rest)\/v1/, ""),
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
async function access(c, n) {
  for (const [table, col, expected] of [
    ["sales_leads", "id", n],
    ["quote_previews", "lead_id,position,jpeg_base64", 2 * n],
  ]) {
    const rows = ok(await c.from(table).select(col));
    assert.equal(rows.length, expected, table);
    if (table === "quote_previews")
      for (const row of rows) assert(row.jpeg_base64.startsWith("/9j/"));
  }
}
async function run() {
  await db.connect();
  const a = await login("customer1"),
    b = await login("customer2"),
    admin = await login("review");
  console.log("PASS GoTrue fresh sign-ins");
  const users = [a, b];
  const fixtures = [];
  for (const client of users) {
    const uid = ok(await client.auth.getUser()).user.id;
    const order = crypto.randomUUID(),
      item = crypto.randomUUID(),
      design = crypto.randomUUID();
    await db.query("insert into orders values($1,$2)", [order, uid]);
    await db.query("insert into order_items values($1,$2)", [item, order]);
    await db.query("insert into custom_designs values($1,$2)", [design, uid]);
    fixtures.push({ orders: order, order_items: item, custom_designs: design });
  }
  for (const [i, client] of users.entries())
    for (const [table, id] of Object.entries(fixtures[i])) {
      assert.deepEqual(ok(await client.from(table).select("id")), [{ id }]);
      assert.deepEqual(
        ok(
          await client
            .from(table)
            .select("id")
            .eq("id", fixtures[1 - i][table]),
        ),
        [],
      );
    }
  console.log(
    "PASS two customers own and foreign order, line and design visibility",
  );
  await require("./browser.cjs")();
  await access(a, 0);
  await access(b, 0);
  await access(admin, 0);
  await db.query(
    "insert into admin_mfa_enrollment_state(user_id,grace_expires_at) select id, now()+interval '1 hour' from profiles where role='admin'",
  );
  assert.equal(ok(await admin.rpc("is_admin_step_up_authorized")), true);
  await access(admin, 0);
  console.log("PASS MFA enrollment grace cannot unlock leads or JPEG previews");
  await elevate(admin);
  await access(admin, 1);
  await elevate(a);
  await access(a, 0);
  console.log(
    "PASS TOTP reviewer AAL1 denied, AAL2 reads, customer AAL2 denied",
  );
  const request = {
    customerName: "Local QA",
    customerEmail: "customer1@example.com",
    quantity: 1,
    orderType: "custom_apparel",
    requestToken: crypto.randomBytes(32).toString("hex"),
  };
  for (let i = 0; i < 5; i++) {
    const r = await fetch(url + "/functions/v1/submit-sales-lead", {
      method: "POST",
      body: JSON.stringify(request),
    });
    assert.equal(r.status, i === 4 ? 429 : 200);
    if (i === 4) assert(Number(r.headers.get("retry-after")) > 0);
  }
  console.log("PASS real rate limiter and Retry-After");
}
server.listen(59992, "127.0.0.1", () =>
  run()
    .catch((e) => {
      console.error(e.message, e.stack.split("\n").slice(1, 4));
      process.exitCode = 1;
    })
    .finally(() => {
      server.close();
      db.end();
    }),
);
