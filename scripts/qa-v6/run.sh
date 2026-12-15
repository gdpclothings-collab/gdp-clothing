#!/usr/bin/env bash
set -euo pipefail
unset STRIPE_WEBHOOK_SECRET STRIPE_TEST_SECRET_KEY STRIPE_TEST_PUBLISHABLE_KEY STRIPE_SECRET_KEY STRIPE_PUBLISHABLE_KEY
: "${PG_BIN:?}" "${QA_TOOLS:?}" "${DENO_HOME_QA:?}"
tmp=$(mktemp -d)
pids=()
cleanup(){
 for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
 "$PG_BIN/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null || true
 rm -rf "$tmp"
}
trap cleanup EXIT
export QA_PASSWORD=$(node -p 'crypto.randomUUID()')
echo "$QA_PASSWORD" > "$tmp/password"
"$PG_BIN/initdb" -U postgres -D "$tmp/data" -A scram-sha-256 --pwfile="$tmp/password" >/dev/null
"$PG_BIN/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-h 127.0.0.1 -k '' -p 54877" start
export PGRST_JWT_SECRET=$(node -p 'crypto.randomBytes(40).toString("hex")')
db="postgres://postgres:$QA_PASSWORD@127.0.0.1:54877/postgres?sslmode=disable"
node scripts/qa-v5/flow.cjs setup
node scripts/qa-v6/setup.cjs
if [[ ${GDP_BROWSER_QA:-} == 1 ]]; then
  node scripts/qa-v7/schema.cjs
  export GDP_CHECKOUT_TAX_POLICY=sk_pst_only_small_supplier GDP_GST_SMALL_SUPPLIER_REVIEWED_ON=$(date -u +%F) GDP_GST_SMALL_SUPPLIER_EXPIRES_ON=$(date -u -d "+7 days" +%F)
  export SUPABASE_ANON_KEY=$(node scripts/qa-v4/key.cjs anon)
  node_modules/.bin/vite preview --host 127.0.0.1 --port 5173 --strictPort >"$tmp/vite" 2>&1 & pids+=($!)
  sleep 1
  kill -0 "$!"
fi
export PGRST_DB_URI="$db" PGRST_DB_ANON_ROLE=anon PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT=59991
"$QA_TOOLS/postgrest" +RTS -N2 -RTS >"$tmp/rest" 2>&1 & pids+=($!)
export SUPABASE_URL=http://127.0.0.1:59992
export SUPABASE_SERVICE_ROLE_KEY=$(node scripts/qa-v4/key.cjs service_role)
node --use-env-proxy scripts/qa-v6/stripe.cjs
