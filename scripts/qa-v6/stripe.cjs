const http = require("node:http"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const db = new (require("pg").Client)({
  host: "127.0.0.1",
  port: 54877,
  user: "postgres",
  password: process.env.QA_PASSWORD,
  database: "postgres",
});
const gateway = process.env.GDP_GATEWAY_QA === "1";
const proxy = http.createServer((req, res) => {
  const p = http.request(
    {
      host: "127.0.0.1",
      port: req.url.startsWith("/auth/v1/")
        ? 59990
        : req.url === "/functions/v1/checkout"
          ? 59993
          : 59991,
      path:
        req.url === "/functions/v1/checkout"
          ? "/"
          : req.url.replace(/^\/(auth|rest)\/v1/, ""),
      method: req.method,
      headers: req.headers,
    },
    (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    },
  );
  p.on("error", () => res.writeHead(502).end());
  req.pipe(p);
});
const fs = require("fs"),
  { spawn } = require("child_process"),
  path = require("path");
const dir = process.env.STRIPE_QA_DIR,
  cli = process.env.STRIPE_CLI;
const raw = fs.readFileSync(dir + "/create", "utf8");
const keys = JSON.parse(raw.slice(raw.indexOf("{"), raw.indexOf("}") + 1));
assert(
  keys.secret_key.startsWith("rkcs_test_") &&
    keys.publishable_key.startsWith("pk_test_"),
);
const env = {
  ...process.env,
  XDG_CONFIG_HOME: dir,
  STRIPE_API_KEY: keys.secret_key,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
const ui =
  process.env.GDP_BROWSER_QA === "1" ? require("../qa-v7/browser.cjs") : null;
function stripe(args) {
  assert(!args.includes("--live"));
  const c = spawn(cli, ["--config", dir + "/config.toml", ...args], { env });
  children.push(c);
  return c;
}
async function command(args, decline = false) {
  const c = stripe(args);
  let data = "";
  c.stdout.on("data", (b) => (data += b));
  c.stderr.resume();
  const code = await new Promise((r) => c.once("close", r));
  let j;
  try {
    j = JSON.parse(data.slice(data.indexOf("{"), data.lastIndexOf("}") + 1));
  } catch {
    throw Error("No JSON for " + args[0]);
  }
  if (decline && j.error?.code === "card_declined") return;
  if (code || j.error)
    throw Error(
      args[0] +
        " " +
        (j.error?.code || j.error?.type || code) +
        " " +
        String(j.error?.message)
          .replace(/\S{14,}/g, "[hidden]")
          .slice(0, 130),
    );
  return j;
}
// Restrict the test transport to intents and the session created by this run.
let legacyId;
const transport = http.createServer(async (req, res) => {
  try {
    if (
      (!(
        gateway &&
        req.method === "POST" &&
        req.url === "/v1/checkout/sessions" &&
        !legacyId
      ) &&
        !/^\/v1\/payment_intents(\/pi_[a-zA-Z0-9]+)?$/.test(req.url) &&
        !(
          legacyId &&
          req.method === "POST" &&
          [
            "/v1/checkout/sessions/" + legacyId,
            "/v1/checkout/sessions/" + legacyId + "/expire",
          ].includes(req.url)
        )) ||
      !["GET", "POST"].includes(req.method) ||
      req.headers.authorization !== "Bearer " + keys.secret_key
    )
      return res.writeHead(403).end();
    const chunks = [];
    for await (const b of req) chunks.push(b);
    const headers = {};
    for (const h of [
      "stripe-version",
      "authorization",
      "idempotency-key",
      "content-type",
    ])
      if (req.headers[h]) headers[h] = req.headers[h];
    const r = await fetch("https://api.stripe.com" + req.url, {
      method: req.method,
      headers,
      body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(9000),
    });
    const responseText = await r.text();
    if (req.url === "/v1/checkout/sessions") {
      const data = JSON.parse(responseText);
      if (r.ok) {
        assert(data.livemode === false && data.id.startsWith("cs_test_"));
        legacyId = data.id;
      } else console.log("Checkout error", data.error?.code, data.error?.param);
    }
    res
      .writeHead(r.status, { "Content-Type": "application/json" })
      .end(responseText);
  } catch {
    res.writeHead(502).end();
  }
});
const events = [];
const receiver = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const b of req) chunks.push(b);
  const body = Buffer.concat(chunks),
    event = JSON.parse(body);
  if (event.livemode === false && req.headers["stripe-signature"])
    events.push({ body, event, sig: req.headers["stripe-signature"] });
  res.writeHead(200).end();
});
async function eventFor(type, pi, amount) {
  for (let i = 0; i < (ui?.real ? 300 : 100); i++) {
    const entry = events.find(
      ({ event: e }) =>
        e.type === type &&
        (e.data.object.id === pi || e.data.object.payment_intent === pi) &&
        (!amount || e.data.object.amount_refunded === amount),
    );
    if (entry) return entry;
    await sleep(250);
  }
  throw Error("No delivery " + type);
}
async function deliver(entry, expected = 200) {
  const r = await fetch("http://127.0.0.1:59995/", {
    method: "POST",
    body: entry.body,
    headers: { "stripe-signature": entry.sig },
  });
  console.log(entry.event.type, "HTTP", r.status);
  assert.equal(r.status, expected);
}
const sql = async (q, a) => (await db.query(q, a)).rows[0];
async function setup() {
  await db.connect();
  const [web, dest] = await Promise.all([
    command(["webhook_endpoints", "list"]),
    command(["v2", "core", "event_destinations", "list"]),
  ]);
  assert(
    web.data.length === 0 &&
      web.has_more === false &&
      !dest.data.length &&
      !dest.next_page_url,
  );
  console.log("PASS test-only temporary credentials, no destinations");
  await Promise.all(
    [
      [transport, 54884],
      [proxy, 59992],
      [receiver, 54881],
    ].map(
      ([server, port]) =>
        new Promise((r) => server.listen(port, "127.0.0.1", r)),
    ),
  );
  const listen = stripe([
    "listen",
    "--events",
    "payment_intent.succeeded,payment_intent.payment_failed,charge.refunded,checkout.session.expired",
    "--forward-to",
    "http://127.0.0.1:54881/webhook",
  ]);
  let buffer = "";
  for (const stream of [listen.stderr, listen.stdout])
    stream.on("data", (b) => (buffer += b));
  for (
    let i = 0;
    i < 440 && !buffer.includes("whsec_") && listen.exitCode === null;
    i++
  )
    await sleep(250);
  const secret = buffer.match(/whsec_[A-Za-z0-9]+/)?.[0];
  if (!secret || listen.exitCode !== null) throw Error("Listener unavailable");
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "gdp6-"));
  process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.symlinkSync(
    process.env.DENO_HOME_QA + "/node_modules",
    tmp + "/node_modules",
  );
  for (const [name, port] of [
    ["stripe-webhook", 59995],
    ["payment-session", 59996],
    ...(gateway ? [["checkout-gateway", 59994]] : []),
    ...(ui ? [["checkout", 59993]] : []),
  ]) {
    fs.cpSync(
      (process.env.GDP_PARITY_QA === "1"
        ? process.env.QA_FUNCTION_DIR
        : "supabase/functions") +
        "/" +
        name,
      tmp + "/" + name,
      {
        recursive: true,
      },
    );
    const f = tmp + "/" + name + "/index.ts";
    const source = fs
      .readFileSync(f, "utf8")
      .replace("https://api.stripe.com", "http://127.0.0.1:54884")
      .replace(
        "Deno.serve(async",
        'Deno.serve({hostname:"127.0.0.1",port:' + port + "},async",
      )
      .replace(
        'secret.startsWith("rk_test_")',
        'secret.startsWith("rk_test_") || secret.startsWith("rkcs_test_")',
      );
    fs.writeFileSync(f, source);
    const deno = spawn(
      process.env.DENO_HOME_QA + "/node_modules/@deno/linux-x64-glibc/deno",
      [
        "run",
        "--cached-only",
        "--node-modules-dir=manual",
        "--allow-env",
        "--allow-read",
        "--allow-net=127.0.0.1,api.stripe.com",
        f,
      ],
      {
        cwd: tmp,
        env: {
          ...process.env,
          STRIPE_TEST_SECRET_KEY: keys.secret_key,
          STRIPE_TEST_PUBLISHABLE_KEY: keys.publishable_key,
          STRIPE_TEST_WEBHOOK_SECRET: secret,
        },
      },
    );
    children.push(deno);
    deno.stderr.on("data", (b) => {
      if (b.toString().includes("Listening on")) console.log("Running", name);
      else
        console.log(
          name,
          b
            .toString()
            .replace(/\S{16,}/g, "[redacted]")
            .slice(0, 200),
        );
    });
  }
  await sleep(1000);
}
async function session(body) {
  const r = await fetch("http://127.0.0.1:59996/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (r.status !== 200) {
    console.log(
      "session",
      r.status,
      String(j.message)
        .replace(/\S{18,}/g, "[hidden]")
        .slice(0, 160),
    );
    return null;
  }
  return j;
}
async function run() {
  await setup();
  let id, args, intent;
  if (gateway) {
    assert(ui);
    args = {};
    intent = await ui.start({ args, db });
    const row = await sql(
      "select id,user_id,discount,subtotal,pst_tax,gst_hst_tax,total from orders where order_number=$1",
      [args.orderNumber],
    );
    assert(
      row &&
        row.user_id === ui.userId &&
        +row.discount === 3.5 &&
        +row.subtotal === 35 &&
        +row.total === 33.39 &&
        +row.gst_hst_tax === 0 &&
        +row.pst_tax === 1.89,
    );
    id = row.id;
    console.log("PASS authenticated gateway order and WELCOME10 tax breakdown");
  } else {
    id = crypto.randomUUID();
    const confirmationToken = crypto.randomUUID(),
      checkoutSessionToken = crypto.randomUUID(),
      orderNumber = "QA-" + id.slice(0, 8);
    args = {
      action: "createIntent",
      orderNumber,
      confirmationToken,
      checkoutSessionToken,
    };
    await sql(
      "insert into orders(id,confirmation_token,order_number,payment_mode,payment_status,status,discount_code,discount,subtotal,total,customer_email) values ($1,$2,$3,'test','pending','pending_payment','WELCOME10',3.50,35,33.39,'qa@example.invalid')",
      [id, confirmationToken, orderNumber],
    );
    await sql(
      "insert into checkout_sessions(converted_order_id,session_token,status) values($1,$2,'processing')",
      [id, checkoutSessionToken],
    );
    await sql(
      "select reserve_welcome10_coupon($1,id,now()+interval '1 hour','qa@example.invalid') from discounts",
      [id],
    );
    assert((await session({ action: "bootstrap" }))?.paymentMode === "test");
    if (ui) {
      const legacy = await command([
        "post",
        "/v1/checkout/sessions",
        ...[
          "mode=payment",
          "success_url=https://example.invalid/qa",
          "line_items[0][quantity]=1",
          "line_items[0][price_data][currency]=cad",
          "line_items[0][price_data][unit_amount]=3339",
          "line_items[0][price_data][product_data][name]=GDP QA",
          "metadata[order_id]=" + id,
          "metadata[order_number]=" + orderNumber,
          "metadata[payment_mode]=test",
        ].flatMap((v) => ["-d", v]),
      ]);
      assert(
        legacy.livemode === false &&
          legacy.status === "open" &&
          legacy.id.startsWith("cs_test_"),
      );
      legacyId = legacy.id;
      await sql("update orders set stripe_checkout_session_id=$1 where id=$2", [
        legacyId,
        id,
      ]);
      await sql(
        "update checkout_sessions set stripe_checkout_session_id=$1 where converted_order_id=$2",
        [legacyId, id],
      );
    }
    intent = ui ? await ui.start({ args, db, id }) : await session(args);
  }
  console.log("payment-session intent", !!intent);
  assert(intent?.paymentMode === "test" && intent.amount === 3339);
  const pi = intent.paymentIntentId;
  if (ui) {
    const expired = await eventFor("checkout.session.expired", legacyId);
    assert(!expired.event.data.object.metadata.order_id);
    await deliver(expired);
    assert.equal((await sql("select count(*)::int as n from releases")).n, 0);
    assert.equal(
      (
        await sql(
          "select count(distinct policy_key)::int as n from policy_acceptances where order_id=$1",
          [id],
        )
      ).n,
      2,
    );
    console.log(
      "PASS real expired Checkout Session, no release and both checkout policies recorded",
    );
  }
  if (!ui?.real) {
    assert((await session(args)).paymentIntentId === pi);
    console.log("PASS pending checkout reuses intent");
  }
  const confirm = (method) =>
    command(
      [
        "payment_intents",
        "confirm",
        pi,
        "--payment-method",
        method,
        "--return-url",
        "https://example.invalid/qa",
      ],
      method === "pm_card_chargeDeclined",
    );
  const state = async () =>
    sql("select payment_status from orders where id=$1", [id]);
  let fail;
  if (!ui?.real) {
    await confirm("pm_card_chargeDeclined");
    fail = await eventFor("payment_intent.payment_failed", pi);
    await deliver(fail);
    assert.equal((await state()).payment_status, "pending");
    console.log("PASS genuine declined payment remains retryable");
    await confirm("pm_card_visa");
  }
  const success = await eventFor("payment_intent.succeeded", pi);
  const paid = success.event.data.object;
  assert(
    paid.livemode === false &&
      paid.status === "succeeded" &&
      paid.amount_received === 3339,
  );
  await deliver(success);
  assert.equal((await state()).payment_status, "paid");
  await ui?.paid();
  const complete = await session(args);
  assert.equal(complete.paid, true);
  assert(
    (
      await sql(
        "select status='converted' and stripe_client_secret is null and direct_payment_intent_id=$1 as ok from checkout_sessions",
        [pi],
      )
    ).ok,
  );
  console.log("PASS checkout paid and secret cleared");
  await Promise.all([deliver(success), deliver(success)]);
  if (fail) await deliver(fail);
  assert.equal((await state()).payment_status, "paid");
  async function verifyCoupon() {
    assert.equal(
      (await sql("select count(*)::int as n from coupon_redemptions")).n,
      1,
    );
    assert.equal(
      (await sql("select usage_count from discounts")).usage_count,
      1,
    );
    assert.equal(
      (await sql("select status from order_coupon_reservations")).status,
      "consumed",
    );
    assert.equal(
      (await sql("select count(*)::int as n from welcome10_reconciliation")).n,
      0,
    );
    if (!gateway)
      assert.equal(
        (await sql("select count(*)::int as n from inventory_probe")).n,
        0,
      );
    if (gateway) {
      const stock = await sql(
        "select available,committed,(select count(*)::int from order_inventory_allocations) allocations,(select status from order_inventory_reservations) reservation from inventory_levels",
      );
      console.log("local stock", stock);
      assert.equal(stock.available, 0);
      assert.equal(stock.committed, 0);
      assert.equal(stock.allocations, 1);
      assert.equal(stock.reservation, "consumed");
    }
  }
  await verifyCoupon();
  console.log("PASS one WELCOME10 redemption, concurrent redelivery");
  const refund = async (amount, cumulative) => {
    const r = await command([
      "refunds",
      "create",
      "--payment-intent",
      pi,
      "--amount",
      String(amount),
    ]);
    assert(r.status === "succeeded" && r.amount === amount);
    const entry = await eventFor("charge.refunded", pi, cumulative);
    await deliver(entry);
    return entry;
  };
  const partial = await refund(1000, 1000);
  assert.equal((await state()).payment_status, "partially_refunded");
  await deliver(success);
  assert.equal((await state()).payment_status, "partially_refunded");
  await ui?.status("PARTIAL REFUND");
  const full = await refund(2339, 3339);
  assert.equal((await state()).payment_status, "refunded");
  await ui?.status("ORDER REFUNDED");
  for (const stale of [full, partial, success, fail].filter(Boolean)) {
    await deliver(stale);
    assert.equal((await state()).payment_status, "refunded");
  }
  await verifyCoupon();
  if (gateway) await require("../qa-v8/login.cjs").verifyHistory();
  console.log(
    "PASS genuine partial and full refunds, replay and stale events, inventory and redemption unchanged",
  );
}
run()
  .catch((e) => {
    console.error(
      e.message.slice(0, 180),
      e.stack
        .split("\n")
        .filter((l) => l.includes(" at "))
        .slice(0, 3),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await ui?.close();
    children.forEach((c) => {
      if (c.exitCode === null) c.kill();
    });
    transport.close();
    receiver.close();
    proxy.close();
    db.end();
  });
