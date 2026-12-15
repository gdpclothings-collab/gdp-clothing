// Forward browser requests to Stripe through the environment's HTTPS proxy.
exports.forward = async (route) => {
  const req = route.request(),
    url = new URL(req.url());
  if (
    url.protocol !== "https:" ||
    !/(^|\.)stripe\.(com|network)$/.test(url.hostname)
  )
    return route.abort();
  try {
    const headers = { ...req.headers() };
    delete headers["accept-encoding"];
    const resp = await fetch(req.url(), {
      method: req.method(),
      headers,
      body: req.postDataBuffer() || undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    const h = Object.fromEntries(resp.headers);
    delete h["content-encoding"];
    delete h["content-length"];
    if (resp.status >= 400) console.log(url.hostname, resp.status);
    await route.fulfill({
      status: resp.status,
      headers: h,
      body: Buffer.from(await resp.arrayBuffer()),
    });
  } catch {
    console.log("transport blocked", url.hostname);
    await route.abort().catch(() => {});
  }
};
exports.fill = async (page) => {
  const card = page.frameLocator('iframe[title*="payment" i]').first();
  const number = card.locator('input[name="number"]');
  await number.waitFor({ timeout: 55000 });
  await number.fill("4242424242424242");
  await card.locator('input[name="expiry"]').fill("1234");
  await card.locator('input[name="cvc"]').fill("123");
  const postal = card.locator('input[name="postalCode"]');
  if (await postal.isVisible()) await postal.fill("S7K 0J5");
  console.log("PASS Stripe hosted test card fields filled");
};
