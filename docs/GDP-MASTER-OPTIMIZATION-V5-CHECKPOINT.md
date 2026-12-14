# GDP Clothing V5 | Stripe sandbox verification

**NO-GO for release.** Local follow-up to 52b21dbd2cc2384eefd51a3758b5669db9656794. Staging remains at 06071bc0c15a09ad7a3ac84e3f287942b69100fc. No merge, production write, live transaction, payment confirmation, subscription change, endpoint change or paid infrastructure.

## Stripe evidence

The dashboard Test mode view displayed no destinations. The separately paired GDP-Clothing sandbox had one enabled destination in both the v1 and v2 lists. It points at GDP's production Supabase stripe-webhook. It subscribes to payment success, failure, checkout session and refund events. Those triggers were withheld. Automatic approval review rejected a separate temporary sandbox request because the placeholder email lacked approval and zero cost had not been verified. No new sandbox was confirmed.

After checking both subscription lists, the CLI created one unconfirmed CAD 1.00 sandbox intent without a payment method, using only synthetic metadata. Its payment_intent.created event was excluded from the configured destination. Stripe CLI 1.55.10 delivered it to a local listener. The original V3/V4 GDP Deno handler verified the exact forwarded bytes and Stripe-Signature with the ephemeral listener secret. The valid delivery and identical local replay each returned HTTP 200. Modified bytes and an incorrect signature each returned 400. This event has no GDP order mutation. It establishes CLI signature handling only. The listener was stopped and the CLI session revoked because no encrypted keyring was available. No credentials are included.

## Local regression and fix

Using locally signed fixtures, the original handler changed a fully refunded order to partially refunded on late partial delivery, then to paid on replayed success. The local patch protects refund states on success and limits partial refund updates. It also scopes updates to payment mode, checks checkout identity and pending status before unpaid cleanup, propagates update errors, and corrects a nullable timestamp annotation without changing WELCOME10 logic.

- PASS after patch on 18 sequential payment-state checks plus one release-count check against disposable PostgreSQL, PostgREST and Deno. Includes expiry, asynchronous failure, stale session, retryable failure, success, duplicate, partial and full refunds, and out-of-order delivery.
- PASS Deno check, payment-confirmation authority regression and 61 WELCOME10 tests.
- For reproduction use the local dependencies described in V4 and run bash scripts/qa-v5/run.sh with PG_BIN, QA_TOOLS, DENO_HOME_QA and pg available. Uses a minimal local schema and counting substitutes for reservation RPCs. No Stripe login required.

## Remaining gates

Genuine Stripe success, failure and refund delivery, a second Stripe-originated delivery, and hosted end-to-end payment completion remain BLOCKED. Use only an existing isolated test account with verified destinations or separately approved, verified free infrastructure. Never trigger those events in the paired sandbox while it points to production. The locally signed tests do not certify concurrent cleanup, inventory changes, actual hosted triggers, refund arriving before the payment link exists, or exactly-once processing for all commerce side effects. Review and test those independently before any release.
