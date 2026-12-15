const assert = require("node:assert/strict");
module.exports = async (page, item) => {
  const auth = require("@supabase/supabase-js").createClient(
    "http://127.0.0.1:59992",
    process.env.SUPABASE_ANON_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  ).auth;
  const credentials = {
    email: "tester@example.com",
    password: crypto.randomUUID(),
  };
  const signup = await auth.signUp(credentials);
  assert(!signup.error);
  const {
    data: { session },
  } = await auth.signInWithPassword(credentials);
  assert(session?.user?.email_confirmed_at);
  await page.addInitScript(
    ({ item, session }) => {
      if (location.origin !== "http://127.0.0.1:5173") return;
      localStorage.setItem("sb-127-auth-token", JSON.stringify(session));
      localStorage.setItem(
        "gdp_cart_v2__user_" + session.user.id,
        JSON.stringify([item]),
      );
    },
    { item, session },
  );
  console.log("PASS verified local GoTrue login");
  module.exports.verifyHistory = async () => {
    for (const [email, reason] of [
      [credentials.email, "not_first_order"],
      [
        "other@example.com",
        process.env.GDP_PARITY_QA === "1"
          ? "verified_account_required"
          : "verified_email_required",
      ],
    ]) {
      const response = await fetch("http://127.0.0.1:59993/", {
        method: "POST",
        headers: {
          authorization: "Bearer " + session.access_token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "validateCoupon",
          code: "WELCOME10",
          email,
          purchase: 35,
        }),
      });
      const result = await response.json();
      assert.equal(result.active, false);
      assert.equal(result.reason, reason);
    }
    console.log(
      "PASS refunded customer and mismatched account email cannot reuse WELCOME10",
    );
  };
  return session.user.id;
};
