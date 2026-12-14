# GDP Clothing V4 verification

**Release remains NO-GO.** No production writes, payments, paid resources, merges or deployments. GST 0%, Saskatchewan PST 6%, WELCOME10, live Stripe and production MFA were left unchanged.

## Staging checkpoint

The command-line push lacked GitHub credentials. GitHub recreated local V3 commit 397568719841d7d98a778b9994bdbe0a41a5b555 as 06071bc0c15a09ad7a3ac84e3f287942b69100fc on gdp-master-optimization-v1. Fetched and verified identical tree 924cd13ed00d179572874ef7bc6247d440f09cf6 and parent 892dcd41a23011c1b18b3ce6850391373e1d999f. The message starts with [skip ci]. GitHub reported zero push runs and zero statuses. Cloudflare dashboard was not independently inspected. Only V3 was authorized for remote staging. V4 is a local QA checkpoint with no storefront code changes.

## PASS locally

- Disposable PostgreSQL 17.11, GoTrue 2.177.0, PostgREST 13.0.7 and Deno on loopback. Two independent customer sign-ins read only their own orders, items and designs, including direct lookups by the other test customer's IDs. The test loads the repository's original and optimized read policies into a minimal schema. It does not replicate all hosted policies.
- Mobile Quick Design sent an opted-in mockup and review photo via the actual Deno handler to PostgreSQL. A reviewer saw zero quotes and images at AAL1, then one quote and two images after real local TOTP verification. Both customers saw zero, including a customer elevated to AAL2. The sixth quote attempt returned HTTP 429 with Retry-After. Full-resolution files still use manual handoff. Hosted photo features remain off.
- Chromium 1440 and 360 px ran the GDP cart and checkout using the real checkoutConfig handler and local products, shipping and tax records. Both standard shipping ($10) and pickup ($0) used $2.10 PST and $0 GST on $35. Pickup reached Payment & Review at $37.10. Test-mode payment-session bootstrap returned the expected HTTP 503 with no credentials. Terms unchecked, Pay disabled and no order or intent creation attempted. Other network calls were intercepted. No Stripe Element or payment completion was verified.
- Additional checks passed for shipping profiles, weights, zones, preview CORS, MFA onboarding, RPC access, payment health, confirmation authority, deferred payment startup, DTF nesting and preview controls.

## FAIL on staging, resolved in local test files

The initial Node run reported 395 passes and three failures. Playwright was missing locally. Two stale assertions expected the old prices and the old single-layer transform. Supplied local Chromium and Playwright, reconciled the checks against the existing seven-garment pricing test and current layer renderer, and added an assertion that changing supplier cost leaves all price matrices unchanged. All 10 tests in the three affected files passed on rerun. The full suite was not rerun. Remote V3 still contains the old assertions. No prices or rendering logic changed.

## BLOCKED

Only the live Stripe account was connected. Cloud Browser was at sign-in. No confirmed isolated test receiver was available. Genuine Stripe signature, redelivery, failed-payment and refund handling remain unverified. Supabase listed no isolated branch. No hosted environment was provisioned. Hosted authentication, full storage and production-equivalent policy parity, edge limits and full payment completion remain open. Require a verified sandbox and a separate free test receiver before sending events. Do not send to live endpoints.

## Local reproduction

Use a disposable Linux workspace. Install locked frontend dependencies, Node 24, pg, jpeg-js 0.4.4, Playwright and Chromium. Set PG_BIN to PostgreSQL 17 bin, CHROMIUM_PATH to the browser, QA_TOOLS to the directory containing postgrest and the extracted GoTrue usr/local/bin/auth and usr/local/etc/auth/migrations. DENO_HOME_QA should contain node_modules with @deno/linux-x64-glibc 2.9.9, @supabase/supabase-js 2.115.0 and jpeg-js 0.4.4. Build with VITE_SUPABASE_URL=http://127.0.0.1:54321, VITE_SUPABASE_PUBLISHABLE_KEY=local-only and VITE_QUOTE_PREVIEWS=true. Run bash scripts/qa-v4/run.sh. The script uses temporary copies with local listen ports and removes the type-only JSR import. It discards its cluster and keys on exit. Use only local test data and no real credentials.
