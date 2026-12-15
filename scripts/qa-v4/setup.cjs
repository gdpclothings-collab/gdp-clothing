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
 create schema private;
 create role authenticated; create role anon; create role service_role bypassrls;
 grant usage on schema auth to anon,authenticated;
 create or replace function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;
 create table public.profiles(id uuid primary key references auth.users,role text);
 create function public.is_admin() returns boolean language sql stable security definer set search_path='' as $$select exists(select from public.profiles where id=(auth.jwt()->>'sub')::uuid and role='admin')$$;
create table public.sales_leads(${require("../qa-v7/lead-columns.json").join(",")},primary key(id),check(priority in ('hot','warm','cold')),check(status in ('new','contacted','qualified','quoted','won','lost','nurture')));
alter table sales_leads enable row level security;
grant select on sales_leads to authenticated;
 create policy sales_leads_admin_select on public.sales_leads for select to authenticated using (public.is_admin());
 create table store_settings(id int,payment_mode text);
 insert into store_settings values(1,'test');
 grant select on store_settings to service_role;
 create table orders(id uuid primary key,user_id uuid);
 create table order_items(id uuid primary key,order_id uuid references orders);
 create table custom_designs(id uuid primary key,user_id uuid);
 alter table orders enable row level security;
 alter table order_items enable row level security;
 alter table custom_designs enable row level security;
 grant select on orders,order_items,custom_designs to authenticated;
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
  for (const file of [
    "202609050001_initial_gdp_schema",
    "202609050010_rls_initplan_optimization",
  ]) {
    const ddl = fs.readFileSync("supabase/migrations/" + file + ".sql", "utf8");
    for (const table of ["orders", "order_items", "custom_designs"]) {
      const start = ddl.indexOf(
        (file.includes("0001_") ? "create" : "alter") +
          ' policy "' +
          table +
          '_select_own_or_admin"',
      );
      if (start < 0) throw Error("Missing " + table + " policy");
      await c.query(ddl.slice(start, ddl.indexOf(";", start) + 1));
    }
  }
  await c.query(`create table admin_mfa_enrollment_state(user_id uuid primary key,enrolled_at timestamptz,grace_expires_at timestamptz);
    grant usage on schema private to authenticated;
    create or replace function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;`);
  const step = fs.readFileSync(
    "supabase/migrations/202610022355_admin_step_up_aal2.sql",
    "utf8",
  );
  await c.query(
    step.slice(
      step.indexOf("create or replace function private."),
      step.indexOf("comment on function"),
    ),
  );
  for (const table of [
    "sales_leads",
    "orders",
    "order_items",
    "custom_designs",
  ])
    await c.query(
      `create policy admin_step_up_gate_select on ${table} as restrictive for select to authenticated using (not is_admin() or is_admin_step_up_authorized())`,
    );
  for (const file of [
    "20260912214000_checkout_rate_limit_recovery",
    "20261214000100_quote_receipts",
  ])
    await c.query(
      fs.readFileSync("supabase/migrations/" + file + ".sql", "utf8"),
    );
  await c.query(
    "grant select,insert,update on checkout_rate_limits to service_role",
  );
}
setup().finally(() => c.end());
