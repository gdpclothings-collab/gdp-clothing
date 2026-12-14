// Disposable local database only. These fixture signatures are generated locally.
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
const proxy = http.createServer((req, res) => {
  const p = http.request(
    {
      host: "127.0.0.1",
      port: 59991,
      path: req.url.replace(/^\/rest\/v1/, ""),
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
async function run() {
  await db.connect();
  if (process.argv[2] === "setup") {
    await db.query(`create role anon; create role service_role;
 create table orders(id uuid primary key,payment_mode text,payment_status text,status text,design_status text,production_status text,fulfillment_status text,stripe_payment_intent_id text,stripe_checkout_session_id text,test_inventory_workflow boolean default false,discount_code text);
 create table order_items(order_id uuid,is_custom boolean,custom_design_id uuid);
 create table checkout_sessions(converted_order_id uuid,status text,stripe_client_secret text,processing_started_at timestamptz,last_activity_at timestamptz);
 alter table checkout_sessions add column stripe_checkout_session_id text;
 create table design_proofs(order_id uuid,status text);
 create table guest_design_sessions(converted_order_id uuid,converted_at timestamptz,updated_at timestamptz);
 create table releases(order_id uuid,reason text);
 create function release_order_inventory_reservations(p_order_id uuid,p_status text) returns void language sql as $$insert into releases values(p_order_id,p_status)$$;
 create function release_order_coupon_reservation(p_order_id uuid,p_status text) returns void language sql as $$insert into releases values(p_order_id,p_status)$$;
 grant insert on releases to service_role;
 grant select,delete on design_proofs to service_role;
 grant select,update on orders,checkout_sessions,order_items,guest_design_sessions to service_role;`);
    return;
  }
  await new Promise((resolve) => proxy.listen(59992, "127.0.0.1", resolve));
  const id = crypto.randomUUID(),
    pi = "pi_local_fixture";
  await db.query(
    "insert into orders(id,payment_mode,payment_status,status) values($1,'test','pending','pending_payment')",
    [id],
  );
  await db.query(
    "update orders set stripe_checkout_session_id='cs_local' where id=$1",
    [id],
  );
  const checkout = {
    id: "cs_local",
    metadata: { order_id: id },
    payment_intent: pi,
  };
  const intent = { id: pi, metadata: { order_id: id } };
  function event(type, object) {
    return JSON.stringify({
      id: "evt_" + crypto.randomUUID(),
      livemode: false,
      type,
      data: { object },
    });
  }
  const success = event("payment_intent.succeeded", intent),
    failure = event("payment_intent.payment_failed", intent);
  const refund = (n) =>
    event("charge.refunded", {
      payment_intent: pi,
      amount: 100,
      amount_refunded: n,
    });
  async function verify(label, body, expected) {
    const t = Math.floor(Date.now() / 1000);
    const sig = crypto
      .createHmac("sha256", process.env.STRIPE_TEST_WEBHOOK_SECRET)
      .update(t + "." + body)
      .digest("hex");
    const r = await fetch("http://127.0.0.1:59995/", {
      method: "POST",
      headers: { "stripe-signature": "t=" + t + ",v1=" + sig },
      body,
    });
    assert.equal(r.status, 200);
    const row = (
      await db.query("select payment_status from orders where id=$1", [id])
    ).rows[0];
    console.log(
      row.payment_status === expected ? "PASS" : "FAIL",
      label,
      row.payment_status,
    );
    if (row.payment_status !== expected) process.exitCode = 1;
  }
  await verify("retryable failure", failure, "pending");
  await verify("success", success, "paid");
  await verify("duplicate", success, "paid");
  await verify("late failure", failure, "paid");
  const partial = refund(25),
    full = refund(100);
  await verify("partial refund", partial, "partially_refunded");
  await verify("success after partial", success, "partially_refunded");
  await verify("full refund", full, "refunded");
  await verify("duplicate refund", full, "refunded");
  await verify("late partial refund", partial, "refunded");
  await verify("late success", success, "refunded");
  await verify(
    "late checkout failure",
    event("checkout.session.async_payment_failed", checkout),
    "refunded",
  );
  await verify(
    "late expiry",
    event("checkout.session.expired", checkout),
    "refunded",
  );
  assert.equal((await db.query("select * from releases")).rowCount, 0);
  for (const type of [
    "checkout.session.expired",
    "checkout.session.async_payment_failed",
  ]) {
    await db.query(
      "update orders set status='pending_payment',payment_status='pending' where id=$1",
      [id],
    );
    await verify(
      "stale session",
      event(type, { ...checkout, id: "cs_old" }),
      "pending",
    );
    await verify(type, event(type, checkout), "failed");
    await verify("duplicate " + type, event(type, checkout), "failed");
  }
  assert.equal((await db.query("select * from releases")).rowCount, 4);
  console.log(
    "PASS exactly one inventory and coupon release per valid session failure",
  );
}
run().finally(() => {
  proxy.close();
  db.end();
});
