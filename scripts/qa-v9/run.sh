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
node scripts/qa-v9/check.cjs
