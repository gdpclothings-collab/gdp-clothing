const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:5173";
async function run() {
  const { selectSafeCheckoutSmokeItem } =
    await import("./production-checkout-smoke-helpers.mjs");
  const item = selectSafeCheckoutSmokeItem([
    {
      id: crypto.randomUUID(),
      status: "active",
      price: 35,
      product_variants: [{ id: crypto.randomUUID() }],
    },
  ]);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  });
  try {
    for (const width of [1440, 360]) {
      const page = await browser.newPage({
        viewport: { width, height: width === 360 ? 800 : 1000 },
        serviceWorkers: "block",
      });
      page.setDefaultTimeout(6500);
      const actions = [];
      page.on("pageerror", (e) => console.error(e.message));
      await page.route("**/*", (route) => {
        const r = route.request(),
          url = new URL(r.url());
        if (url.origin === base && r.method() === "GET")
          return route.continue();
        if (url.origin !== "http://127.0.0.1:54321") return route.abort();
        const body = r.method() === "POST" ? r.postDataJSON() : {};
        if (body?.action) actions.push(body.action);
        const json =
          body?.action === "checkoutConfig"
            ? {
                configured: true,
                shippingMethod: body.shippingMethod,
                shipping: body.shippingMethod === "pickup" ? 0 : 10,
                tax: 2.1,
                taxName: "PST",
                pstTax: 2.1,
                gstHstTax: 0,
                regionCode: "SK",
              }
            : [];
        return route.fulfill({
          json,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "*",
          },
        });
      });
      try {
        await page.addInitScript(
          (i) =>
            localStorage.setItem("gdp_cart_v2__guest", JSON.stringify([i])),
          item,
        );
        await page.goto(base + "/cart");
        const button = (name) => page.getByRole("button", { name }).first();
        await button(/Secure checkout/i).click();
        for (const [key, val] of Object.entries({
          email: "qa@example.invalid",
          "first-name": "GDP",
          "last-name": "Test",
          address: "123 Test Avenue",
          city: "Saskatoon",
          "postal-code": "S7K 0J5",
        }))
          await page.locator("#checkout-" + key).fill(val);
        const pickup = page.waitForResponse(
          (r) =>
            r.url().endsWith("/checkout") &&
            r.request().method() === "POST" &&
            r.request().postDataJSON().shippingMethod === "pickup",
        );
        await button(/Local Pickup/i).click();
        await pickup;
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
        assert.match(await pay.innerText(), /37\.10/);
        assert(actions.includes("bootstrap"));
        assert(
          !actions.some((a) => ["createOrder", "createIntent"].includes(a)),
        );
        console.log("PASS", width, await pay.innerText(), actions);
      } catch (e) {
        console.log(
          page.url(),
          actions,
          (await page.locator("body").innerText()).slice(-1300),
        );
        throw e;
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
