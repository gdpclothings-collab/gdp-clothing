const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:5173";
let browser, page, finish;
const gateway = process.env.GDP_GATEWAY_QA === "1";
const elements =
  process.env.GDP_ELEMENTS_QA === "1" ? require("./element.cjs") : null;
exports.real = !!elements;
exports.start = async ({ args, db, id }) => {
  const { selectSafeCheckoutSmokeItem } =
    await import("../production-checkout-smoke-helpers.mjs");
  const item = selectSafeCheckoutSmokeItem([
    {
      id: "11111111-1111-4111-8111-111111111111",
      status: "active",
      price: 35,
      product_variants: [
        {
          id: gateway
            ? "22222222-2222-4222-8222-222222222222"
            : crypto.randomUUID(),
        },
      ],
    },
  ]);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  });

  page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(12000);
  let intent;
  const ready = Promise.withResolvers();
  const done = Promise.withResolvers();
  finish = done.resolve;
  if (!elements)
    await page.exposeFunction("confirmSandbox", async (secret) => {
      if (!intent || !secret || secret !== intent.clientSecret)
        throw Error("Intent mismatch");
      ready.resolve(intent);
      return done.promise;
    });
  await page.route("**/*", async (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (u.origin === base && req.method() === "GET") return route.continue();
    if (elements && u.protocol === "https:") return elements.forward(route);
    // Substitute the Stripe.js client and seed the order gateway below. The CLI confirms the same test intent.
    if (u.origin === "https://js.stripe.com")
      return route.fulfill({
        contentType: "application/javascript",
        body: `
 window.Stripe=key=>{
 if(!key.startsWith('pk_test_')) throw Error('test only');
 const events={};
 return {elements:()=>({create:()=>({on:(k,f)=>events[k]=f,mount:()=>{events.ready();events.change({complete:true})},destroy(){} }),update(){},submit:async()=>({})}),confirmPayment:({clientSecret})=>window.confirmSandbox(clientSecret)};
 };`,
      });
    if (u.origin !== "http://127.0.0.1:54321") return route.abort();
    const body = req.method() === "POST" ? req.postDataJSON() : {};
    const action = body?.action;
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
    };
    if (action) console.log("browser", action);
    if (
      gateway &&
      req.method() === "POST" &&
      u.pathname.startsWith("/functions/v1/")
    ) {
      const port = {
        checkout: 59993,
        "checkout-gateway": 59994,
        "payment-session": 59996,
      }[u.pathname.split("/").pop()];
      if (!port) return route.abort();
      const start = performance.now();
      const response = await route.fetch({
        url: "http://127.0.0.1:" + port + "/",
        maxRedirects: 0,
      });
      const data = await response.json();
      console.log(
        "handler ms",
        action,
        Math.round(performance.now() - start),
        response.status(),
      );
      if (!response.ok() || action === "validateCoupon")
        console.log(
          action,
          response.status(),
          data.reason || data.message?.slice(0, 130) || data.active,
        );
      if (
        action === "bootstrap" &&
        (data.paymentMode !== "test" ||
          !data.publishableKey?.startsWith("pk_test_"))
      )
        return route.abort();
      if (action === "createIntent") {
        if (data.paymentMode !== "test" || data.amount !== 3339)
          return route.abort();
        Object.assign(args, body);
        intent = data;
      }
      if (action === "acceptCheckoutPolicies" && elements && response.ok())
        ready.resolve(intent);
      if (!response.ok())
        ready.reject(Error("Gateway flow stopped at " + action));
      return route.fulfill({ response });
    }
    if (
      [
        "checkoutConfig",
        "getOrder",
        "acceptCheckoutPolicies",
        "bootstrap",
        "createIntent",
      ].includes(action)
    ) {
      const response = await route.fetch({
        url:
          "http://127.0.0.1:" +
          (["bootstrap", "createIntent"].includes(action) ? 59996 : 59993) +
          "/",
        headers: { ...req.headers(), authorization: "" },
        maxRedirects: 0,
      });
      if (action === "bootstrap") {
        const config = await response.json();
        if (
          config.paymentMode !== "test" ||
          !config.publishableKey?.startsWith("pk_test_")
        )
          return route.abort();
      }
      if (action === "createIntent") {
        intent = await response.json();
        if (intent.paymentMode !== "test" || intent.amount !== 3339)
          return route.abort();
      }
      if (!response.ok()) console.log(action, response.status());
      if (elements && action === "acceptCheckoutPolicies" && response.ok())
        ready.resolve(intent);
      return route.fulfill({ response });
    }
    if (action === "createOrder") {
      args.checkoutSessionToken = body.checkoutSessionToken;
      await db.query(
        "update checkout_sessions set session_token=$1 where converted_order_id=$2",
        [args.checkoutSessionToken, id],
      );
      return route.fulfill({
        headers,
        json: {
          orderNumber: args.orderNumber,
          confirmationToken: args.confirmationToken,
          pricing: {
            total: 33.39,
            tax: 1.89,
            shipping: 0,
            couponAmount: 3.5,
            couponCode: "WELCOME10",
          },
        },
      });
    }
    return route.fulfill({ headers, json: action ? { success: true } : [] });
  });
  if (gateway) {
    const auth = await require("../qa-v8/login.cjs")(page, item);
    exports.userId = auth;
  } else
    await page.addInitScript(
      (i) => localStorage.setItem("gdp_cart_v2__guest", JSON.stringify([i])),
      item,
    );
  await page.goto(base + "/cart");
  const button = (name) => page.getByRole("button", { name }).first();
  await button(/Secure checkout/i).click();
  const standardResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith("/checkout") &&
      r.request().method() === "POST" &&
      r.request().postDataJSON().postalCode?.replace(/\s/g, "") === "S7K0J5",
  );
  for (const [key, val] of Object.entries({
    email: gateway ? "tester@example.com" : "qa@example.invalid",
    "first-name": "GDP",
    "last-name": "Test",
    address: "123 Test Avenue",
    city: "Saskatoon",
    "postal-code": "S7K 0J5",
  }))
    await page.locator("#checkout-" + key).fill(val);
  const standard = await standardResponse;
  const check = (await import("../production-checkout-smoke-helpers.mjs"))
    .assertSaskatchewanPstOnlyQuote;
  const quote = await standard.json();
  check(quote, "standard", 35);
  assert.equal(quote.shipping, 10);
  const pickup = page.waitForResponse(
    (r) =>
      r.url().endsWith("/checkout") &&
      r.request().method() === "POST" &&
      r.request().postDataJSON().shippingMethod === "pickup",
  );
  await button(/Local Pickup/i).click();
  check(await (await pickup).json(), "pickup", 35);
  if (gateway) {
    const discount = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/checkout") &&
        r.request().postDataJSON()?.amount === 31.5,
    );
    await page.getByPlaceholder("Enter code").fill("WELCOME10");
    await button(/^Apply$/i).click();
    await discount;
  }
  await button(/Continue to payment/i).click();
  await page.waitForURL("**/checkout/payment");
  const terms = page
    .locator('label:has-text("I agree to the") input[type=checkbox]')
    .first();
  await terms.waitFor();
  assert.equal(await terms.isChecked(), false);
  const pay = button(/Pay ·/);
  await pay.waitFor();
  assert(await pay.isDisabled());
  assert.match(await pay.innerText(), gateway ? /33\.39/ : /37\.10/);

  if (elements) await elements.fill(page);
  await terms.check();
  await pay.click({ timeout: 20000 });
  return Promise.race([
    ready.promise,
    page.waitForTimeout(40000).then(() => {
      throw Error("No payment handoff");
    }),
  ]);
};
async function check(heading) {
  await page.waitForFunction(
    (h) => document.querySelector("h1")?.innerText === h,
    heading,
  );
  console.log("PASS same sandbox order", heading);
}
exports.paid = async () => {
  if (!elements) finish({});
  await check("ORDER CONFIRMED");
  assert((await page.locator("body").innerText()).includes("$33.39 CAD"));
};
exports.status = async (h) => {
  await page.reload();
  await check(h);
};
exports.close = async () => {
  finish?.({ error: { message: "QA ended" } });
  await browser?.close();
};
