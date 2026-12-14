# GDP Clothing V6 | December 14, 2026

**Release remains on hold.** Only V4 and V5 were authorized for GitHub staging. V6 is local. No production changes, live payments, existing destination edits, merge or deployment. No paid services or billable payment operations used.

## Staging verification

GitHub recreated the commits under the connected identity. After fetching, both Git trees matched the local originals byte for byte. Both messages began with [skip ci]. GitHub returned zero push workflows and zero commit statuses for each. Cloudflare was not independently inspected.

| Checkpoint | Local original | Remote gdp-master-optimization-v1 |
| --- | --- | --- |
| V4 | 52b21dbd2cc2384eefd51a3758b5669db9656794 | f1f299d9cc786cf2597e75809850aa08986aa8cd |
| V5 | 4e1d896bc98582792a6640f342deffb65185759c | e090ab19db3de9754cddaa90aca889b17c2ac79f |

## Genuine Stripe sandbox results

Created a temporary, unclaimed Stripe CLI sandbox using the approved email as registration prefill. No live account, card, subscription or billing credentials were used. Stripe reported expiration on December 21, 2026. Both destination APIs returned empty lists. No existing Stripe environment received the events. The temporary sandbox is separate from the signed-in dashboard. The listener and disposable database stopped after testing. The checkpoint contains no credentials or captured payloads.

| Check | Result |
| --- | --- |
| Original V5 WELCOME10 after verified direct payment | FAIL. Paid order, HTTP 500, zero redemptions, reconciliation recorded. |
| V6 payment session | PASS. A pending retry reused its existing PaymentIntent. A genuine decline remained retryable. Successful retry confirmed CAD 33.39 in test mode. |
| V6 WELCOME10 | PASS. Reserved using the repository function, redeemed once, usage count one, hold consumed and no reconciliation entry. |
| V6 checkout | PASS through the backend. Paid response on resume, converted checkout, client secret cleared. |
| Duplicate and delayed delivery | PASS. Two concurrent local replays of the original signed success and a delayed decline preserved paid status and one redemption. |
| Refunds | PASS. Genuine CAD 10.00 partial and CAD 23.39 remaining refund. Replayed full refund, stale partial, success and failure preserved refunded status. |
| Inventory | PASS for the test-mode guard. The allocation RPC probe recorded zero calls. Real inventory allocation was deliberately excluded. |

The original direct flow cleared the legacy Stripe Checkout Session ID. The coupon RPC still required it. The local migration preserves the legacy branch and accepts a direct payment only when a converted checkout matches the order and stored PaymentIntent with no legacy session. The payment handler stores that association. Existing signature, order, mode, campaign, identity, reservation and usage checks remain. Local SQL checks denied the authenticated browser role and missing, wrong or inactive links. Legacy redemption and replay passed.

## Customer confirmation and regressions

The confirmation page initially treated both refund states as pending at 360 and 1440 px. V6 identifies partial and full refunds and labels the original total. Chromium with the local getOrder handler passed 10 of 10 cases across both widths, covering a wrong token, pending, paid, partial refund and full refund.

PASS on 72 affected WELCOME10 and admin payment mode tests, plus payment confirmation authority, deferred payment startup, PST-only checkout safeguards and terms. ESLint, frontend TypeScript, Deno payment-session check and Vite build passed. Build warned about large chunks. Previously passed unrelated checks were skipped.

## Test boundaries and remaining work

The checkout used a seeded local order with CAD 35.00 subtotal, CAD 3.50 discount and CAD 1.89 PST. No GST. Stripe CLI confirmed test payment methods. The test adapter allowed the temporary key prefix in a disposable copy and forwarded PaymentIntent requests to Stripe through a local transport. The original webhook verified the signed payloads. Duplicate and out-of-order tests replayed those same signed bytes locally. No Stripe dashboard resend was requested. The first failed baseline and successful fixed run were separate test objects.

BLOCKED for an uninterrupted hosted storefront run through Stripe Elements, independent Stripe redelivery to a hosted receiver, and hosted database parity. There was no authorized isolated hosted deployment. Browser confirmation used separate local records. The local schema did not reproduce all hosted triggers or existing orders. Review migration compatibility and older direct-payment records without a saved linkage before release. No backfill was attempted. No authorization to push V6 or deploy was assumed.

## Reproduction

Use the V4 local dependencies and the V5 PostgreSQL environment. Set PG_BIN, QA_TOOLS, DENO_HOME_QA, NODE_PATH for pg, and CHROMIUM_PATH. Use a disposable local frontend build configured for http://127.0.0.1:54321 and run bash scripts/qa-v6/browser.sh. For authorized sandbox runs set STRIPE_CLI to the absolute CLI executable and STRIPE_QA_DIR to a restricted temporary CLI directory with its own config.toml and sandbox creation JSON in create. Use a fresh, unclaimed temporary sandbox only. Run bash scripts/qa-v6/run.sh. Keep credentials outside the repository. Do not use a production project or production-linked sandbox.

Stripe references: https://docs.stripe.com/cli/sandbox and https://docs.stripe.com/sandboxes and https://stripe.com/en-ca/pricing
