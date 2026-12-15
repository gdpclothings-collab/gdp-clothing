const assert = require("node:assert/strict");
const db = new (require("pg").Client)({
  host: "127.0.0.1",
  port: 54877,
  user: "postgres",
  password: process.env.QA_PASSWORD,
  database: "postgres",
});
const fs = require("fs");
async function setup() {
  await db.connect();
  await db.query(`
 create role authenticated; alter role service_role bypassrls;
 alter table order_items add foreign key (order_id) references orders(id);
 alter table orders add column customer_email text,add column user_id uuid,add column discount numeric,add column subtotal numeric,add column total numeric,add column confirmation_token uuid,add column order_number text;
 alter table checkout_sessions add column id uuid default gen_random_uuid(),add column session_token uuid;
 create table store_settings(id int,payment_mode text);
 insert into store_settings values(1,'test');
 create table discounts(id uuid primary key default gen_random_uuid(),code text,type text,value numeric,applies_to text,active boolean default true,starts_at timestamptz,ends_at timestamptz,usage_limit int,usage_count int default 0,updated_at timestamptz);
 insert into discounts(code,type,value,applies_to) values('WELCOME10','percentage',10,'all');
 create table order_coupon_reservations(id uuid primary key default gen_random_uuid(),order_id uuid,discount_id uuid,status text,created_at timestamptz default now(),expires_at timestamptz,consumed_at timestamptz,released_at timestamptz);
 create table coupon_redemptions(id uuid primary key default gen_random_uuid(),order_id uuid unique,discount_id uuid,customer_email text);
 create table inventory_probe(order_id uuid);
 create function apply_paid_order_inventory(p_order_id uuid) returns jsonb language plpgsql as $$begin insert into inventory_probe values(p_order_id);return '{"shortages":[]}'::jsonb;end;$$;
 grant insert on inventory_probe to service_role;
 grant select on order_coupon_reservations,store_settings to service_role;
 `);
  const sql = fs.readFileSync(
    "supabase/migrations/20261013000000_welcome10_promotion.sql",
    "utf8",
  );
  await db.query(
    sql.slice(
      sql.indexOf(
        "create or replace function public.reserve_welcome10_coupon(",
      ),
      sql.indexOf(
        "grant execute on function public.resolve_welcome10_reconciliation",
      ) +
        "grant execute on function public.resolve_welcome10_reconciliation(uuid,text) to service_role;"
          .length,
    ),
  );
  await db.query(
    fs.readFileSync(
      "supabase/migrations/20260912214000_checkout_rate_limit_recovery.sql",
      "utf8",
    ),
  );
  if (process.argv[2] === "before-v7") return;
  await db.query(
    fs.readFileSync(
      "supabase/migrations/20261214000200_welcome_direct_intent.sql",
      "utf8",
    ),
  );
  await db.query(
    "grant select,insert,update on checkout_rate_limits to service_role",
  );
  // Roll back test fixtures so the subsequent browser or payment run starts clean.
  await db.query("begin");
  const q = async (text, args) => (await db.query(text, args)).rows[0];
  const { id } = await q(
    "insert into orders(id,customer_email,payment_status,payment_mode,discount_code,discount,subtotal,stripe_payment_intent_id) values(gen_random_uuid(),'isolated@example.invalid','pending','test','WELCOME10',3.50,35,'pi_fixture') returning id",
  );
  await q(
    "select reserve_welcome10_coupon($1,id,now()+interval '1 hour','isolated@example.invalid') from discounts",
    [id],
  );
  await q("update orders set payment_status='paid' where id=$1", [id]);
  const redeem = () =>
    q("select redeem_welcome10_coupon($1,now()) as result", [id]);
  async function deny(pattern) {
    await db.query("savepoint denial");
    await assert.rejects(redeem(), pattern);
    await db.query("rollback to denial");
  }
  await q("set local role authenticated");
  await deny(/permission denied/);
  await q("reset role");
  await deny(/WELCOME_PAID_ORDER_NOT_VERIFIED/);
  await q(
    "insert into checkout_sessions(converted_order_id,status,direct_payment_intent_id) values($1,'converted','pi_wrong')",
    [id],
  );
  await deny(/WELCOME_PAID_ORDER_NOT_VERIFIED/);
  await q(
    "update checkout_sessions set direct_payment_intent_id='pi_fixture',status='active'",
  );
  await deny(/WELCOME_PAID_ORDER_NOT_VERIFIED/);
  await q(
    "update orders set stripe_checkout_session_id='cs_legacy' where id=$1",
    [id],
  );
  await q("set local role service_role");
  assert.equal((await redeem()).result.redeemed, true);
  assert.equal((await redeem()).result.existing, true);
  await db.query("rollback");
  console.log(
    "PASS browser-role denial, missing/mismatched/inactive link denial, legacy redemption and replay",
  );
}
setup().finally(() => db.end());
