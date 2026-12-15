#!/usr/bin/env bash
set -euo pipefail
: "${PG_BIN:?}"
tmp=$(mktemp -d)
cluster="$tmp/original"
cleanup() {
  "$PG_BIN/pg_ctl" -D "$cluster" -m fast stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
start_db() {
  "$PG_BIN/pg_ctl" -D "$cluster" -l "$tmp/log" -o "-h 127.0.0.1 -k '' -p 54877" start
}
export QA_PASSWORD=$(node -p 'crypto.randomUUID()')
echo "$QA_PASSWORD" > "$tmp/password"
"$PG_BIN/initdb" -U postgres -D "$cluster" -A scram-sha-256 --pwfile="$tmp/password" >/dev/null
start_db
node scripts/qa-v5/flow.cjs setup
node scripts/qa-v6/setup.cjs before-v7
node scripts/qa-v7/schema.cjs before-v7
node scripts/qa-v8/setup.cjs
node scripts/qa-v8/check.cjs baseline > "$tmp/before"
"$PG_BIN/pg_ctl" -D "$cluster" -m fast stop
cp -a "$cluster" "$tmp/snapshot"
diff -qr "$cluster" "$tmp/snapshot"
start_db
node scripts/qa-v8/check.cjs migrate
"$PG_BIN/pg_ctl" -D "$cluster" -m fast stop
cluster="$tmp/recovery"
cp -a "$tmp/snapshot" "$cluster"
start_db
node scripts/qa-v8/check.cjs baseline > "$tmp/after"
cmp "$tmp/before" "$tmp/after"
echo "PASS cold restore, original redemption body, schema, campaign and stock"
