#!/usr/bin/env bash
set -euo pipefail
unset STRIPE_TEST_SECRET_KEY STRIPE_TEST_PUBLISHABLE_KEY STRIPE_SECRET_KEY STRIPE_PUBLISHABLE_KEY
: "${PG_BIN:?}" "${QA_TOOLS:?}" "${DENO_HOME_QA:?}" "${CHROMIUM_PATH:?}"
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
export GOTRUE_DB_DATABASE_URL="$db&search_path=auth" GOTRUE_DB_DRIVER=postgres GOTRUE_DB_NAMESPACE=auth
export GOTRUE_API_HOST=127.0.0.1 GOTRUE_API_PORT=59990 GOTRUE_SITE_URL=http://127.0.0.1:5173 API_EXTERNAL_URL=http://127.0.0.1:59990
export GOTRUE_JWT_SECRET="$PGRST_JWT_SECRET" GOTRUE_JWT_AUD=authenticated GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_MAILER_AUTOCONFIRM=true
export GOTRUE_MFA_TOTP_ENROLL_ENABLED=true GOTRUE_MFA_TOTP_VERIFY_ENABLED=true GOTRUE_DB_MIGRATIONS_PATH="$QA_TOOLS/usr/local/etc/auth/migrations"
node -e 'const c=new(require("pg").Client)({host:"127.0.0.1",port:54877,database:"postgres",user:"postgres",password:process.env.QA_PASSWORD}); c.connect().then(()=>c.query("create schema auth; create extension pgcrypto;")).then(()=>c.end())'
"$QA_TOOLS/usr/local/bin/auth" >"$tmp/auth" 2>&1 & pids+=($!)
for i in {1..50};do curl --noproxy '*' -sf http://127.0.0.1:59990/health && break; sleep .1; done
if ! kill -0 "${pids[0]}" 2>/dev/null;then tail -4 "$tmp/auth" |sed "s/$QA_PASSWORD/REDACTED/g"; exit 1;fi
node scripts/qa-v4/setup.cjs
export PGRST_DB_URI="$db" PGRST_DB_ANON_ROLE=anon PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT=59991
"$QA_TOOLS/postgrest" +RTS -N2 -RTS >"$tmp/rest" 2>&1 & pids+=($!)
node_modules/.bin/vite preview --host 127.0.0.1 --port 5173 --strictPort >"$tmp/vite" 2>&1 & pids+=($!)
export SUPABASE_URL=http://127.0.0.1:59992 GDP_QUOTE_PREVIEWS=true GDP_CHECKOUT_TAX_POLICY=sk_pst_only_small_supplier
export GDP_GST_SMALL_SUPPLIER_REVIEWED_ON=$(date -u +%F) GDP_GST_SMALL_SUPPLIER_EXPIRES_ON=$(date -u -d '+7 days' +%F)
export SUPABASE_SERVICE_ROLE_KEY=$(node scripts/qa-v4/key.cjs service_role) SUPABASE_ANON_KEY=$(node scripts/qa-v4/key.cjs anon)
cp -r supabase/functions/{checkout,submit-sales-lead,payment-session} "$tmp/"
ln -s "$DENO_HOME_QA/node_modules" "$tmp/node_modules"
sed -i '/^import "jsr:.*edge-runtime.d.ts";/d' "$tmp/submit-sales-lead/index.ts"
for pair in checkout:59993 submit-sales-lead:59994 payment-session:59995;do
 f=${pair%:*}
 sed -i "s/Deno.serve(async/Deno.serve({hostname:'127.0.0.1',port:${pair#*:}},async/" "$tmp/$f/index.ts"
 (cd "$tmp"; exec "$DENO_HOME_QA/node_modules/@deno/linux-x64-glibc/deno" run --cached-only --node-modules-dir=manual --allow-env --allow-read --allow-net=127.0.0.1 "$f/index.ts") >"$tmp/$f.log" 2>&1 & pids+=($!)
done
sleep 1
for pid in "${pids[@]}";do if ! kill -0 "$pid" 2>/dev/null;then tail -n 5 "$tmp/"*.log "$tmp/rest" |sed "s/$QA_PASSWORD/REDACTED/g";exit 1;fi;done
node scripts/qa-v4/test.cjs
