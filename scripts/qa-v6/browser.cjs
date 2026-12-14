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
  await new Promise((r) => proxy.listen(59992, "127.0.0.1", r));
  const token = crypto.randomUUID(),
    number = "GDP-QA6";
  await db.query(
    "insert into orders(id,order_number,confirmation_token,payment_mode,payment_status,status,total) values (gen_random_uuid(),$1,$2,'test','pending','pending_payment',33.39)",
    [number, token],
  );
  const browser = await require("playwright").chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    for (const width of [360, 1440]) {
      const page = await browser.newPage({
        viewport: { width, height: 850 },
        serviceWorkers: "block",
      });
      page.setDefaultTimeout(6000);
      const origin = "http://127.0.0.1:5173";
      await page.route("**/*", async (route) => {
        const req = route.request(),
          u = new URL(req.url());
        if (u.origin === origin && req.method() === "GET")
          return route.continue();
        if (u.origin !== "http://127.0.0.1:54321") return route.abort();
        if (
          req.method() === "POST" &&
          u.pathname === "/functions/v1/checkout" &&
          req.postDataJSON().action === "getOrder"
        ) {
          const response = await route.fetch({
            url: "http://127.0.0.1:59993/",
            headers: { ...req.headers(), authorization: "" },
            maxRedirects: 0,
          });
          return route.fulfill({ response });
        }
        return route.fulfill({
          json: [],
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "*",
          },
        });
      });
      for (const [state, heading] of [
        ["wrong", "ORDER STATUS UNAVAILABLE"],
        ["pending", "FINALIZING YOUR ORDER"],
        ["paid", "ORDER CONFIRMED"],
        ["partially_refunded", "PARTIAL REFUND"],
        ["refunded", "ORDER REFUNDED"],
      ]) {
        await db.query("update orders set payment_status=$1,status=$1", [
          state === "wrong" ? "paid" : state,
        ]);
        await page.goto(
          origin +
            "/order/" +
            number +
            "?status=success&token=" +
            (state === "wrong" ? crypto.randomUUID() : token),
        );
        await page.waitForFunction(() => {
          const h = document.querySelector("h1");
          return h && h.innerText !== "VERIFYING PAYMENT";
        });
        const actual = await page.locator("h1").first().innerText();
        console.log(actual === heading ? "PASS" : "FAIL", width, state, actual);
        if (actual !== heading) process.exitCode = 1;
        if (state === "paid")
          assert(
            (await page.locator("body").innerText()).includes("$33.39 CAD"),
          );
        if (state !== "wrong")
          assert(!(await page.getByText("Try Payment Again").count()));
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
run().finally(() => {
  db.end();
  proxy.close();
});
