const fs = require("fs");
const c = new (require("pg").Client)({
  host: "127.0.0.1",
  port: 54877,
  user: "postgres",
  password: process.env.QA_PASSWORD,
  database: "postgres",
});
async function setup() {
  await c.connect();
  await c.query(`
 create table policy_acceptances(user_id uuid,email text,order_id uuid,policy_key text,policy_version text,source text,accepted_at timestamptz);
 grant select,insert on policy_acceptances to service_role;
 create schema private; create schema auth;
 create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
 create function public.is_admin() returns boolean language sql stable as $$select false$$;
 create table products(id uuid primary key,taxable bool,status text,weight numeric,weight_unit text);
 insert into products values('11111111-1111-4111-8111-111111111111',true,'active',200,'g');
 create table shipping_profiles(id text,name text,active bool,product_scope text,product_ids text[],priority int);
 insert into shipping_profiles values('general','Standard',true,'all','{}',1);
 create table shipping_rates(id text,profile_id text,name text,method_code text,price numeric,min_order numeric,max_order numeric,min_delivery_days int,max_delivery_days int,zone_name text,country_codes text[],province_codes text[],postal_patterns text[],min_weight_grams int,max_weight_grams int,priority int,active bool);
 insert into shipping_rates values('1','general','Standard Shipping','standard',10,0,null,3,7,'Canada','{CA}','{}','{}',null,null,1,true);
 create table shipping_packages(empty_weight_grams int,active bool,is_default bool);
 create table tax_rules(name text,rate numeric,tax_shipping bool,region_code text,priority int,config jsonb,country_code text,active bool);
 insert into tax_rules values('SK',0.11,false,'SK',1,'{"components":[{"code":"GST","bucket":"gst_hst","rate":0.05,"tax_shipping":true},{"code":"PST","bucket":"pst","rate":0.06,"tax_shipping":false}]}','CA',true);
 create table finance_tax_registration_settings(tax_type text,registered bool,account_number text,effective_from date);
 insert into finance_tax_registration_settings values('pst',true,'TEST-PST',current_date-30),('gst_hst',false,null,null);
 grant select on products,shipping_profiles,shipping_rates,shipping_packages,tax_rules,finance_tax_registration_settings to service_role;
 `);
  const assert = require("node:assert/strict");
  const columns = require("./lead-columns.json");
  assert(
    columns.every((x) =>
      /^[a-z_]+ (text|uuid|date|int[24]|bool|timestamptz)( not null)?$/.test(x),
    ),
  );
  await c.query(
    "create table sales_leads(" +
      columns.join(",") +
      ", primary key(id)); alter table sales_leads enable row level security",
  );
  if (process.argv[2] === "before-v7") return;
  await c.query(
    fs.readFileSync(
      "supabase/migrations/20261214000100_quote_receipts.sql",
      "utf8",
    ),
  );
  const lead = {
    customer_name: "QA",
    customer_email: "qa@example.invalid",
    order_type: "custom",
    quantity: 1,
    priority: "warm",
  };
  await c.query("begin; set local role service_role");
  const call = async (hash) =>
    (
      await c.query("select accept_quote($1,$2,$3,$4) id", [
        "a".repeat(64),
        hash.repeat(64),
        lead,
        ["AAAA"],
      ])
    ).rows[0].id;
  const id = await call("b");
  assert(id);
  assert.equal(await call("b"), id);
  assert.equal(await call("c"), null);
  await c.query("reset role");
  assert.equal(
    (await c.query("select count(*) from quote_previews")).rows[0].count,
    "1",
  );
  await c.query("rollback");
  console.log(
    "PASS both branch migrations coexist, quote receipt retry and conflict",
  );
}
setup().finally(() => c.end());
