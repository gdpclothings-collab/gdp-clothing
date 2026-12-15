const { Client } = require("pg"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const config = {
  host: "127.0.0.1",
  port: 54877,
  user: "postgres",
  database: "postgres",
  password: process.env.QA_PASSWORD,
};
const db = new Client(config);
const q = async (s, a) => (await db.query(s, a)).rows;
const sql = (f) => fs.readFileSync(f, "utf8");
const id = () => crypto.randomUUID();
const a = id(),
  b = id(),
  admin = id();
async function user(sub, aal = "aal1") {
  await q("reset role; set role authenticated");
  await q("select set_config('request.jwt.claims',$1,false)", [
    JSON.stringify({ sub, aal, role: "authenticated" }),
  ]);
}
const count = async (table) =>
  (await q("select count(*)::int n from " + table))[0].n;
async function main() {
  await db.connect();
  await q(sql("scripts/qa-v9/catalog.sql"));
  await q(`alter default privileges in schema public grant select,insert,update,delete on tables to anon,authenticated;
 alter default privileges in schema public grant all on tables to service_role;
 alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
 revoke execute on function public.reserve_welcome10_coupon(uuid,uuid,timestamptz,text), public.redeem_welcome10_coupon(uuid,timestamptz) from public,anon,authenticated;
 grant execute on function public.reserve_welcome10_coupon(uuid,uuid,timestamptz,text), public.redeem_welcome10_coupon(uuid,timestamptz) to service_role;
 insert into discounts(code,value) values('WELCOME10',10);`);
  for (const u of [a, b, admin]) {
    await q("insert into auth.users values($1)", [u]);
    await q("insert into profiles values($1,$2)", [
      u,
      u === admin ? "admin" : "customer",
    ]);
  }
  await q(
    "insert into storage.objects(bucket_id,name) values ('customer-uploads',$1),('customer-uploads',$2),('design-proofs',$1),('dtf-artwork','private.jpg'),('artwork-production','private.png'),('product-images','public.jpg')",
    [a + "/a.jpg", b + "/b.jpg"],
  );
  await user(admin);
  const privateCount = () =>
    count("storage.objects where bucket_id<>'product-images'");
  assert.equal(await privateCount(), 5);
  console.log(
    "FAIL baseline admin AAL1 reads five private sample rows under mirrored Storage policies",
  );
  await q("reset role");
  const guard = sql("scripts/qa-v9/artwork-mfa-review.sql");
  await q(guard.replace("commit;", "rollback;"));
  assert.equal(
    await count("pg_policies where policyname='gdp_private_artwork_admin_mfa'"),
    0,
  );
  await q(guard);
  await q("select set_config('request.jwt.claims','{}',false);set role anon");
  assert.equal(await privateCount(), 0);
  await q("reset role");
  await q(
    "insert into admin_mfa_enrollment_state(user_id,grace_expires_at) values($1,now()+interval '1 hour')",
    [admin],
  );
  await user(admin);
  assert.equal(await privateCount(), 0);
  assert.equal(await count("storage.objects"), 1);
  assert.equal(
    (
      await q(
        "delete from storage.objects where bucket_id='dtf-artwork' returning id",
      )
    ).length,
    0,
  );
  await assert.rejects(
    q(
      "insert into storage.objects(bucket_id,name) values('artwork-production','blocked')",
    ),
    { code: "42501" },
  );
  await user(admin);
  assert((await q("select is_admin_step_up_authorized() ok"))[0].ok);
  assert.equal(await privateCount(), 0);
  await user(admin, "aal2");
  assert.equal(await privateCount(), 5);
  await user(a);
  assert.equal(await privateCount(), 2);
  await user(b);
  assert.equal(await privateCount(), 1);
  await q("reset role;set role service_role");
  assert.equal(await privateCount(), 5);
  console.log(
    "PASS local MFA proposal, AAL1 read/insert/delete restricted, AAL2, owners, catalog and service access",
  );
  await q("reset role");
  const functionBody = async () =>
    (
      await q(
        "select pg_get_functiondef('redeem_welcome10_coupon(uuid,timestamptz)'::regprocedure) body",
      )
    )[0].body;
  const previous = await functionBody();
  const token = id(),
    order = id();
  await q(
    "insert into checkout_sessions(session_token,user_id,customer_email,status) values ($1,$2,'test@example.invalid','active')",
    [token, a],
  );
  for (const file of [
    "20261214000100_quote_receipts",
    "20261214000200_welcome_direct_intent",
  ]) {
    const body = sql("supabase/migrations/" + file + ".sql");
    await q(body.replace(/commit;\s*$/i, "rollback;"));
    assert.equal(
      (
        await q(
          "select to_regclass('public.quote_previews') is not null as present,exists(select from information_schema.columns where table_name='checkout_sessions' and column_name='direct_payment_intent_id') link",
        )
      )[0].link,
      false,
    );
    if (file.includes("quote"))
      assert.equal(
        (await q("select to_regclass('public.quote_previews') p"))[0].p,
        null,
      );
    assert.equal(await functionBody(), previous);
    await q(body);
    console.log("PASS transactional abort and application", file);
  }
  await q("set role service_role");
  const lead = {
    customer_name: "Test",
    customer_email: "test@example.invalid",
    order_type: "custom_apparel",
    quantity: 1,
    artwork_ready: true,
    preferred_contact: "email",
    source: "quick_design_page",
    lead_score: 25,
    priority: "cold",
  };
  const post = async (hash, images = ["AAAA", "BBBB"]) => {
    const c = new Client(config);
    await c.connect();
    try {
      await c.query("set role service_role");
      return (
        await c.query("select accept_quote($1,$2,$3,$4) id", [
          "a".repeat(64),
          hash.repeat(64),
          lead,
          images,
        ])
      ).rows[0].id;
    } finally {
      await c.end();
    }
  };
  await assert.rejects(post("b", ["x"]), { code: "23514" });
  const receipts = await Promise.all(
    Array.from({ length: 8 }, () => post("b")),
  );
  assert(receipts[0] && new Set(receipts).size === 1);
  assert.equal(await post("c"), null);
  await user(admin);
  assert.equal(await count("sales_leads"), 0);
  assert.equal(await count("quote_previews"), 0);
  await user(admin, "aal2");
  assert.equal(await count("sales_leads"), 1);
  assert.equal(await count("quote_previews"), 2);
  await user(a, "aal2");
  assert.equal(await count("quote_previews"), 0);
  assert.equal(await count("sales_leads"), 0);
  for (const role of ["anon", "authenticated"]) {
    await q("reset role;set role " + role);
    await assert.rejects(q("select accept_quote(null,null,null,null)"), {
      code: "42501",
    });
    await assert.rejects(q("select redeem_welcome10_coupon(null,now())"), {
      code: "42501",
    });
  }
  console.log(
    "PASS failed image transaction, 8 concurrent retries, conflict, quote privacy and RPC grants",
  );
  await q("reset role;set role service_role");
  assert(
    (await q("select claim_checkout_session($1) r", [token]))[0].r.claimed,
  );
  await q(
    "insert into orders(id,user_id,order_number,customer_email,total,payment_mode,test_inventory_workflow,discount_code,subtotal,discount,tax,pst_tax) values($1,$2,'QA9','test@example.invalid',33.39,'test',true,'WELCOME10',35,3.5,1.89,1.89)",
    [order, a],
  );
  await q(
    "select reserve_welcome10_coupon($1,id,now()+interval '30 minutes','test@example.invalid') from discounts",
    [order],
  );
  await q(
    "update orders set payment_status='paid',stripe_payment_intent_id='pi_test9' where id=$1",
    [order],
  );
  const redeem = () => q("select redeem_welcome10_coupon($1,now()) r", [order]);
  await assert.rejects(redeem(), /WELCOME_PAID_ORDER_NOT_VERIFIED/);
  await q(
    "update checkout_sessions set converted_order_id=$1,status='converted',direct_payment_intent_id='pi_test9' where session_token=$2",
    [order, token],
  );
  assert((await redeem())[0].r.redeemed);
  assert((await redeem())[0].r.existing);
  assert.equal(await count("coupon_redemptions"), 1);
  await q("reset role");
  const candidate = await functionBody();
  assert.notEqual(previous, candidate);
  await q("begin");
  await q(previous);
  assert.equal(await functionBody(), previous);
  assert.equal(await count("coupon_redemptions"), 1);
  assert.equal(await count("quote_previews"), 2);
  await q("rollback");
  assert.equal(await functionBody(), candidate);
  console.log(
    "PASS reversible function definition rehearsal retaining redemptions and previews",
  );
  await user(a);
  assert.equal(await count("orders"), 1);
  await user(b);
  assert.equal(await count("orders"), 0);
  console.log(
    "PASS existing session, claim, test order triggers, direct linkage, one redemption and owner isolation",
  );
}
main()
  .catch((e) => {
    console.error(
      e.message,
      e.position,
      e.where,
      e.stack.split("\n").slice(1, 5),
    );
    process.exitCode = 1;
  })
  .finally(() => db.end());
