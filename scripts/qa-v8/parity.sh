#!/usr/bin/env bash
# Assemble a local comparison only, without changing the app, deploying, or including credentials.
set -euo pipefail
target=${1:?temporary output directory required}
mkdir "$target"
for slug in checkout checkout-gateway stripe-webhook payment-session submit-sales-lead; do
  cp -R "supabase/functions/$slug" "$target/"
done
for slug in checkout checkout-gateway stripe-webhook; do
  patch --batch --fuzz=0 -p0 -d "$target" < "scripts/qa-v8/parity/$slug.patch"
done
rm "$target/checkout/welcome-guest-release.mjs" "$target/checkout/welcome-guest-verification.mjs"
(cd "$target" && sha256sum -c -) <scripts/qa-v8/parity/expected.sha256
