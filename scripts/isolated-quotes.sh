#!/usr/bin/env bash
set -eu
: "${PG_BIN:?Set PG_BIN to the local PostgreSQL 17 bin directory}"
tmp=$(mktemp -d)
export QA_PASSWORD=$(node -p 'crypto.randomUUID()')
trap '"$PG_BIN/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null || true; rm -rf "$tmp"' EXIT
echo "$QA_PASSWORD" > "$tmp/password"
"$PG_BIN/initdb" -U postgres -D "$tmp/data" -A scram-sha-256 --pwfile="$tmp/password" >/dev/null
"$PG_BIN/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-h 127.0.0.1 -k '' -p 54877" start
node scripts/isolated-quotes.cjs
