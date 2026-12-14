const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:5173";
async function run() {
  const { selectSafeCheckoutSmokeItem } =
    await import("../production-checkout-smoke-helpers.mjs");
  const item = selectSafeCheckoutSmokeItem([
    {
      id: "11111111-1111-4111-8111-111111111111",
      status: "active",
      price: 35,
      product_variants: [{ id: crypto.randomUUID() }],
    },
  ]);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  });
  try {
    async function connect(page, actions) {
      await page.route("**/*", async (route) => {
        const req = route.request(),
          u = new URL(req.url());
        if (u.origin === base && req.method() === "GET")
          return route.continue();
        if (u.origin !== "http://127.0.0.1:54321") return route.abort();
        const action =
          req.method() === "POST" ? req.postDataJSON()?.action : null;
        if (action) actions.push(action);
        if (
          req.method() === "POST" &&
          ((u.pathname === "/functions/v1/payment-session" &&
            action === "bootstrap") ||
            u.pathname === "/functions/v1/submit-sales-lead" ||
            (u.pathname === "/functions/v1/checkout" &&
              action === "checkoutConfig"))
        ) {
          const response = await route.fetch({
            url: "http://127.0.0.1:59992" + u.pathname,
            maxRedirects: 0,
          });
          if (action === "bootstrap") {
            if (
              response.status() === 503 &&
              (await response.json()).configured === false
            )
              actions.push("unconfigured");
          } else if (!response.ok())
            console.error(
              u.pathname,
              response.status(),
              (await response.text()).slice(0, 120),
            );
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
    }
    {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
      });
      page.setDefaultTimeout(13000);
      await connect(page, []);
      const image = require("jpeg-js")
        .encode({
          data: Buffer.alloc(256 * 256 * 4, 155),
          width: 256,
          height: 256,
        })
        .data.toString("base64");
      const attach = true;

      await page.goto(base + "/quick-design");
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

      console.log(
        "PASS mobile Quick Design through Deno, PostgREST and PostgreSQL",
      );
      await page.close();
    }
    for (const width of [1440, 360]) {
      const page = await browser.newPage({
        viewport: { width, height: width === 360 ? 800 : 1000 },
        serviceWorkers: "block",
      });
      page.setDefaultTimeout(6500);
      const actions = [];
      page.on("pageerror", (e) => console.error(e.message));
      await connect(page, actions);
      try {
        await page.addInitScript(
          (i) =>
            localStorage.setItem("gdp_cart_v2__guest", JSON.stringify([i])),
          item,
        );
        await page.goto(base + "/cart");
        const button = (name) => page.getByRole("button", { name }).first();
        await button(/Secure checkout/i).click();
        const standardResponse = page.waitForResponse(
          (r) =>
            r.url().endsWith("/checkout") &&
            r.request().method() === "POST" &&
            r.request().postDataJSON().postalCode?.replace(/\s/g, "") ===
              "S7K0J5",
        );
        for (const [key, val] of Object.entries({
          email: "qa@example.invalid",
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
        assert(actions.includes("unconfigured"));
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
module.exports = run;
