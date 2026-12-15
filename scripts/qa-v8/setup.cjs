const fs = require("node:fs");
const client = new (require("pg").Client)({
  host: "127.0.0.1",
  port: 54877,
  user: "postgres",
  password: process.env.QA_PASSWORD,
  database: "postgres",
});
async function run() {
  await client.connect();
  for (const f of [
    "scripts/qa-v8/commerce.sql",
    "scripts/qa-v8/inventory.sql",
    "supabase/migrations/20261001220358_enforce_checkout_gateway_claim_on_order_insert.sql",
  ])
    await client.query(fs.readFileSync(f, "utf8"));
  console.log("PASS inventory and claim schema");
}
run().finally(() => client.end());
