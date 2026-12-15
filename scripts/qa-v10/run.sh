#!/usr/bin/env bash
set -euo pipefail
unset STRIPE_TEST_SECRET_KEY STRIPE_TEST_PUBLISHABLE_KEY STRIPE_SECRET_KEY STRIPE_PUBLISHABLE_KEY
: "${PG_BIN:?}" "${QA_TOOLS:?}" "${STORAGE_APP:?}"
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
export SUPABASE_ANON_KEY=$(node scripts/qa-v4/key.cjs anon)
export QA_SERVICE_KEY=$(node scripts/qa-v4/key.cjs service_role)
mkdir "$tmp/objects"
(cd "$STORAGE_APP"; exec env -i PATH="$PATH" NODE_ENV=production DATABASE_URL="$db" AUTH_JWT_SECRET="$PGRST_JWT_SECRET" ANON_KEY="$SUPABASE_ANON_KEY" SERVICE_KEY="$QA_SERVICE_KEY" SERVER_HOST=127.0.0.1 SERVER_PORT=59998 SERVER_ADMIN_PORT=59999 STORAGE_BACKEND=file FILE_STORAGE_BACKEND_PATH="$tmp/objects" GLOBAL_S3_BUCKET=local REGION=local DB_INSTALL_ROLES=true DB_SUPER_USER=postgres FILE_SIZE_LIMIT=50000000 node dist/index.js) >"$tmp/storage" 2>&1 & pids+=($!)
for i in {1..120};do
 if curl --noproxy '*' -sf http://127.0.0.1:59998/status >/dev/null;then
   node scripts/qa-v10/check.cjs
   exit
 fi
 kill -0 "$!" 2>/dev/null || break
 sleep .15
done
tail -10 "$tmp/storage" |sed "s/$QA_PASSWORD/hidden/g" |sed -E 's/[A-Za-z0-9_.-]{45,}/[redacted]/g'
exit 1
