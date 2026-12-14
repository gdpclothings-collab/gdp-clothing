// Run only against a fresh disposable PostgreSQL cluster started by isolated-quotes.sh.
const { Pool, Client } = require("pg"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  jpeg = require("jpeg-js");
const { stripTypeScriptTypes } = require("node:module");
const config = {
  host: "127.0.0.1",
  port: 54877,
  user: "postgres",
  database: "postgres",
  password: process.env.QA_PASSWORD,
  ssl: false,
};
const pool = new Pool(config);
const sql = (s, a) => pool.query(s, a);
async function run() {
  assert(config.password);
  const pwd = crypto.randomUUID();
  await sql(`create schema private; create schema auth;
create role anon; create role authenticated; create role service_role;
create role shopper_a login password '${pwd}' in role authenticated;
create role shopper_b login password '${pwd}' in role authenticated;
create role reviewer login password '${pwd}' in role authenticated;
grant usage on schema auth to authenticated,anon;
create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('aal',current_setting('qa.aal',true))$$;
create function public.is_admin() returns boolean language sql as $$select current_user='reviewer'$$;
create table public.sales_leads(id uuid primary key,customer_name text,customer_email text,customer_phone text,business_name text,order_type text,garment_type text,quantity int,artwork_ready boolean,deadline date,budget_range text,preferred_contact text,notes text,source text,utm_source text,utm_medium text,utm_campaign text,referrer text,lead_score smallint,priority text,status text);
alter table sales_leads enable row level security;
grant select on sales_leads to authenticated;
create policy existing_access on sales_leads for select to authenticated using (true);`);
  await sql(
    fs.readFileSync(
      "supabase/migrations/20261214000100_quote_receipts.sql",
      "utf8",
    ),
  );
  const code = ["previews", "index"]
    .map((f) =>
      stripTypeScriptTypes(
        fs
          .readFileSync(
            "supabase/functions/submit-sales-lead/" + f + ".ts",
            "utf8",
          )
          .replace(/^import .*$/gm, "")
          .replaceAll("export ", ""),
      ),
    )
    .join("\n");
  let handler;
  const rpc = async (name, p) => {
    if (name === "consume_checkout_rate_limit")
      return { data: { allowed: true } };
    assert.equal(name, "accept_quote");
    const c = await pool.connect();
    try {
      await c.query("set role service_role");
      const res = await c.query("select public.accept_quote($1,$2,$3,$4) id", [
        p.p_token,
        p.p_hash,
        p.p_lead,
        p.p_previews,
      ]);
      return { data: res.rows[0].id };
    } finally {
      await c.query("reset role");
      c.release();
    }
  };
  new Function("jpeg", "Deno", "createClient", code)(
    jpeg,
    { serve: (f) => (handler = f), env: { get: () => "true" } },
    () => ({ rpc }),
  );
  const image = jpeg
    .encode({ data: Buffer.alloc(16 * 16 * 4), width: 16, height: 16 })
    .data.toString("base64");
  const token = () => require("node:crypto").randomBytes(32).toString("hex");
  const base = {
    customerName: "QA Test",
    customerEmail: "qa@example.invalid",
    quantity: 1,
    orderType: "custom_apparel",
    source: "quick_design_page",
    requestToken: token(),
    previews: [image, image],
    photoConsent: true,
  };
  const post = async (p = {}, status = 200) => {
    const r = await handler(
      new Request("http://127.0.0.1/", {
        method: "POST",
        body: JSON.stringify({ ...base, ...p }),
      }),
    );
    assert.equal(r.status, status);
    const body = await r.json();
    if (status === 200) {
      assert.deepEqual(Object.keys(body.data).sort(), ["accepted", "id"]);
      assert(body.data.id);
      return body.data.id;
    }
    assert(!body.data);
  };
  if (process.env.CHROMIUM_PATH) await testForm(handler, image, pool);
  const ids = await Promise.all([post(), post(), post(), post()]);
  assert.equal(new Set(ids).size, 1);
  await post({ quantity: 2 }, 409);
  await post({ previews: [image, image, image] }, 409);
  assert.notEqual(
    await post({
      requestToken: token(),
      previews: undefined,
      source: "custom_orders_page",
    }),
    ids[0],
  );
  for (const p of [
    { requestToken: ids[0] },
    { photoConsent: false },
    { previews: ["foreign/path", image] },
    { previews: ["/9j/2Q==", image] },
    { previews: Array(7).fill(image) },
    { previews: ["A".repeat(200001), image] },
    { notes: "a".repeat(850001) },
  ])
    await post(p, 400);
  await assert.rejects(
    sql("select accept_quote(repeat('a',64),repeat('b',64),'{}',array['x'])"),
    { code: "23514" },
  );
  const count = async (c) =>
    (
      await c.query(
        "select (select count(*)::int from sales_leads) leads,(select count(*)::int from quote_previews) copies",
      )
    ).rows[0];
  assert.deepEqual(await count(pool), { leads: 2, copies: 2 });
  assert.equal((await sql("select * from private.quote_receipts")).rowCount, 2);
  console.log(
    "PASS concurrency, changed payloads, independent same email, receipt privacy, attachment validation and rollback",
  );
  for (const user of ["shopper_a", "shopper_b", "reviewer"]) {
    const c = new Client({ ...config, user, password: pwd });
    await c.connect();
    try {
      await c.query("set qa.aal='aal1'");
      assert.deepEqual(await count(c), { leads: 0, copies: 0 });
      await c.query("set qa.aal='aal2'");
      assert.deepEqual(
        await count(c),
        user === "reviewer" ? { leads: 2, copies: 2 } : { leads: 0, copies: 0 },
      );
      await assert.rejects(c.query("select accept_quote('a','b','{}','{}')"), {
        code: "42501",
      });
      await assert.rejects(c.query("select * from private.quote_receipts"), {
        code: "42501",
      });
      console.log("PASS local authenticated role", user);
    } finally {
      await c.end();
    }
  }
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

async function testForm(handler, image, pool) {
  const browser = await require("playwright").chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    for (const attach of [true, false]) {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
      });
      page.setDefaultTimeout(12000);
      let submitted,
        lost = false;
      await page.route("**/*", async (route) => {
        const r = route.request(),
          url = new URL(r.url());
        if (url.origin === "http://127.0.0.1:5173" && r.method() === "GET")
          return route.continue();
        if (url.origin !== "http://127.0.0.1:54321") return route.abort();
        if (
          url.pathname.endsWith("/submit-sales-lead") &&
          r.method() === "POST"
        ) {
          submitted = r.postDataJSON();
          const response = await handler(
            new Request(r.url(), {
              method: "POST",
              body: r.postData(),
              headers: { origin: "http://127.0.0.1:5173" },
            }),
          );
          return route.fulfill({
            status: attach || lost ? response.status : 503,
            headers: Object.fromEntries(response.headers),
            body: await response.text(),
          });
        }
        return route.fulfill({
          json: [],
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "*",
          },
        });
      });
      await page.goto("http://127.0.0.1:5173/quick-design");
      const click = (name) =>
        page.getByRole("button", { name, exact: true }).click();
      for (const s of [
        "Choose T-shirt",
        "Choose Black garment color",
        "Print on Front",
      ])
        await click(s);
      await page.getByLabel("Main name or heading").fill("QA");
      await page.getByLabel("Upload customer photos").setInputFiles({
        name: "qa.jpg",
        mimeType: "image/jpeg",
        buffer: Buffer.from(image, "base64"),
      });
      await page.getByLabel("Your name *", { exact: true }).fill("GDP QA");
      await page
        .getByLabel("Email *", { exact: true })
        .fill("qa@example.invalid");
      await page.getByRole("checkbox", { name: /I have permission/ }).check();
      const consent = page.getByRole("checkbox", { name: /I agree to send/ });
      assert(!(await consent.isChecked()));
      if (attach) await consent.check();
      await click("Submit design request");
      await page
        .getByRole("heading", {
          name: attach
            ? /received your choices and review copies/
            : /could not confirm receipt/,
        })
        .waitFor();
      if (!attach) {
        const previous = submitted.requestToken;
        lost = true;
        await click("Edit request details");
        await click("Submit design request");
        await page
          .getByRole("heading", { name: /received your design choices/ })
          .waitFor();
        assert.equal(submitted.requestToken, previous);
        assert.equal(
          (await pool.query("select * from sales_leads")).rowCount,
          2,
        );
      }
      assert.equal(submitted.previews?.length, attach ? 2 : undefined);
      assert.equal(
        (await pool.query("select * from quote_previews")).rowCount,
        2,
      );
      await page.close();
    }
    console.log(
      "PASS mobile Quick Design consent, saved mockup and photo, declined attachments and lost-response handoff",
    );
    await pool.query("delete from sales_leads");
  } finally {
    await browser.close();
  }
}
