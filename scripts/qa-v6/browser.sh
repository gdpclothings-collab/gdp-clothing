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
export PGRST_DB_URI="$db" PGRST_DB_ANON_ROLE=anon PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT=59991
"$QA_TOOLS/postgrest" +RTS -N2 -RTS >"$tmp/rest" 2>&1 & pids+=($!)
export SUPABASE_URL=http://127.0.0.1:59992
export SUPABASE_SERVICE_ROLE_KEY=$(node scripts/qa-v4/key.cjs service_role)
export SUPABASE_ANON_KEY=$(node scripts/qa-v4/key.cjs anon)
cp -r supabase/functions/checkout "$tmp/"
ln -s "$DENO_HOME_QA/node_modules" "$tmp/node_modules"
sed -i "s/Deno.serve(async/Deno.serve({hostname:'127.0.0.1',port:59993},async/" "$tmp/checkout/index.ts"
(cd "$tmp"; exec "$DENO_HOME_QA/node_modules/@deno/linux-x64-glibc/deno" run --cached-only --node-modules-dir=manual --allow-env --allow-read --allow-net=127.0.0.1 checkout/index.ts) & pids+=($!)
node_modules/.bin/vite preview --host 127.0.0.1 --port 5173 --strictPort >"$tmp/vite" 2>&1 & pids+=($!)
sleep 1
for pid in "${pids[@]}";do kill -0 "$pid";done
node scripts/qa-v6/browser.cjs
