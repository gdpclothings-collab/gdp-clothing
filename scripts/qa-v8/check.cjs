const { Client } = require("pg"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const open = async () => {
  const c = new Client({
    host: "127.0.0.1",
    port: 54877,
    user: "postgres",
    password: process.env.QA_PASSWORD,
    database: "postgres",
  });
  await c.connect();
  return c;
};
async function run() {
  const db = await open();
  try {
    if (process.argv[2] === "baseline") {
      const {
        rows: [r],
      } = await db.query(
        `select md5(pg_get_functiondef('redeem_welcome10_coupon(uuid,timestamptz)'::regprocedure)) body, to_regclass('public.quote_previews') previews,exists(select from information_schema.columns where table_name='checkout_sessions' and column_name='direct_payment_intent_id') link,(select available from inventory_levels) stock,(select code from discounts) code,(select count(*) from orders) orders`,
      );
      assert(
        !r.previews &&
          !r.link &&
          r.stock === 1 &&
          r.code === "WELCOME10" &&
          r.orders === "0",
      );
      console.log(JSON.stringify(r));
      return;
    }
    for (const f of [
      "20261214000100_quote_receipts",
      "20261214000200_welcome_direct_intent",
    ])
      await db.query(
        fs.readFileSync("supabase/migrations/" + f + ".sql", "utf8"),
      );
    console.log("PASS quote then direct migration in release order");
    await db.query("set role service_role");
    await assert.rejects(
      db.query(
        "insert into orders(status,payment_status,payment_mode) values('pending_payment','pending','test')",
      ),
      /CHECKOUT_GATEWAY_REQUIRED/,
    );
    await db.query("reset role");
    console.log("PASS checkout claim required");
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    for (const id of ids) {
      await db.query("insert into orders(id,payment_mode) values($1,'test')", [
        id,
      ]);
      await db.query(
        "insert into order_items(order_id,product_id,variant_id,quantity) select $1,product_id,id,1 from product_variants",
        [id],
      );
    }
    const race = await Promise.allSettled(
      ids.map(async (id) => {
        const c = await open();
        try {
          await c.query("set role service_role");
          await c.query(
            "select reserve_order_inventory($1,now()+interval '1 hour')",
            [id],
          );
        } finally {
          await c.end();
        }
      }),
    );
    assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
    assert.match(
      race.find((x) => x.status === "rejected").reason.message,
      /INSUFFICIENT_INVENTORY/,
    );
    assert.deepEqual(
      (await db.query("select available,committed from inventory_levels")).rows,
      [{ available: 0, committed: 1 }],
    );
    await db.query(
      "select release_order_inventory_reservations(order_id,'released') from order_inventory_reservations",
    );
    assert.deepEqual(
      (await db.query("select available,committed from inventory_levels")).rows,
      [{ available: 1, committed: 0 }],
    );
    console.log(
      "PASS two orders contending for one unit, one reservation and safe release",
    );
  } finally {
    await db.end();
  }
}
run();
