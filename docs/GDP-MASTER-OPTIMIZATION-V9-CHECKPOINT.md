# GDP Clothing V9 • release decision

**NO-GO.** Two outstanding requirements are protection of private artwork by admin MFA and proof of a recoverable separate Storage copy. The scheduled database backup evidence from V8 stands. Supabase database backups exclude Storage file contents.

## Staging

GitHub staging gdp-master-optimization-v1 was advanced from 3971cac9df862853e03a06fa7a1d4a0b64a6790f to 7ec5c45f67ac14074efbecd36200f4147e7fef57 using an expected-head non-force update. The consolidated GitHub commit has the exact tree 802607c1460dd66abec71b09583d2d99a6c742fe of local V8 9da6b1852622dd2e839eaea9745786a08fa71058. GitHub confirmed the branch head. The [skip ci] marker was used. GitHub reported zero push runs and zero statuses. Cloudflare deployment history was not independently verified. V9 is local only. Its incremental bundle requires the local V8 commit.

## Read-only inspection and local rehearsal

- PASS for the two candidate migrations on a scoped catalog replica. Production still had 165 ledger entries ending at 20261211132804. The new receipt and preview tables, accept_quote RPC, restrictive lead policy and direct intent column were absent. Only 20261214000100_quote_receipts and 20261214000200_welcome_direct_intent belong to this change set. The V8 ledger remains the history reference. No broad replay, repair or renumbering.
- The PostgreSQL rehearsal used production column definitions and defaults, 51 constraints including foreign keys, 16 additional indexes, 28 policies, role grants, relevant default grants and 10 triggers across orders, checkout_sessions, discounts, sales_leads, coupon_redemptions and order_coupon_reservations. Storage tests used the 19 existing object policies and catalog admin helpers. The replica uses synthetic supporting records, simplified auth and Storage tables and simulated claims. It exercises test orders only. It does not reproduce every hosted extension, live finance posting, production volume, signed URL or service-mediated download. Full system parity is unverified.
- PASS for transaction abort and commit in release order, existing session conversion, order claim, workflow triggers, wrong-link denial, one coupon redemption, customer isolation, server-only RPCs, invalid preview rollback, eight concurrent identical quote submissions yielding one receipt, conflict handling and quote MFA. A transaction temporarily reinstated the original redemption body, retained the redemption and two previews, then rolled back to the candidate. No database restore took place.
- An initial fixture lacked the service role's order_items read grant. The production catalog confirmed it and the local replica was corrected. Anonymous tests clear synthetic JWT claims when switching roles. No production grant changed.
- FAIL under existing Storage policies in the replica. An admin account at AAL1 could read all five synthetic private rows. The production policy definitions use is_admin() without an explicit second-factor requirement there. This is a policy finding, not evidence anyone accessed customer files. PASS locally with scripts/qa-v9/artwork-mfa-review.sql. It adds a restrictive policy for authenticated admins across artwork-production, customer-uploads, design-proofs and dtf-artwork. AAL1 access was denied even during MFA enrollment grace. The tests covered anonymous denial, owner isolation, AAL2 review, service access, public catalog reads and AAL1 insert/delete controls. This proposed SQL is outside automatic migrations and has not been applied to production.
- Unaffected V8 real sandbox checkout, gateway, inventory, refund and browser tests were not repeated. No payment requests, database restoration, production writes, deployment requests, merges, new paid resources or billable Storage downloads were initiated. No changes to Live Mode, webhooks, WELCOME10, GST 0%, PST 6%, production MFA settings, rendering or artwork resolution.

## Storage coverage

| Bucket | Visibility | Objects | Bytes |
|---|---|---:|---:|
| customer-uploads | Private | 889 | 3,164,192,151 |
| artwork-production | Private | 150 | 188,599,027 |
| dtf-artwork | Private | 8 | 74,620,980 |
| design-proofs | Private | 0 | 0 |
| finance-receipts | Private | 0 | 0 |
| product-images | Public | 162 | 230,861,107 |
| Total | | 1,209 | 3,658,273,265 |

**BLOCKED for real file recovery.** No confirmed separate backup was located by the workspace, saved-file and Drive name searches. This does not rule out a copy on a personal device. The inventory is a metadata snapshot only. No production filenames, individual object keys, customer files or credentials were exported. A matching inventory alone cannot prove the source bytes. No recurring backup is enabled by this work.

## Offline recovery procedure

Use existing encrypted local media only. Do not start a hosted restore, create another project or run the existing network exporter without separate transfer and zero-cost verification. The following procedure operates solely on an **already existing** local export with manifest.json from scripts/backup-supabase-storage.mjs and the corresponding bucket folders. A raw file collection without that manifest needs a separate reconciliation. Never send the service key, passphrase, manifest or artwork in chat.

1. On a trusted computer use Node 24 and a private, stable filesystem outside Git. Allow room for the source, a sealed copy and an extraction. Keep the original read-only. Use a unique high-entropy archive passphrase of at least 20 characters supplied privately as GDP_ARCHIVE_PASSPHRASE for the process. Keep it separately in a password manager. Clear the variable afterward.
2. Use docs/qa-v9/inventory.json for the inspected snapshot. For a later snapshot obtain a fresh JSON array using the read-only scripts/qa-v9/inventory.sql. Keep the inventory with the matching archive. The fingerprint covers sorted hashes of exact object names, byte counts and millisecond modification times. The tool also checks each local file against its manifest SHA-256. A stale or incomplete export must be investigated.
3. From the repository root run the following with actual paths. SEALED and RECOVERED must be new directories. The tool uses scrypt and AES-256-GCM, authenticates the encrypted manifest and each file, and never uploads or overwrites Storage objects.

```sh
node scripts/qa-v9/offline.mjs seal SOURCE docs/qa-v9/inventory.json SEALED
node scripts/qa-v9/offline.mjs verify SEALED docs/qa-v9/inventory.json
node scripts/qa-v9/offline.mjs extract SEALED docs/qa-v9/inventory.json RECOVERED
```

4. Verify the sealed copy again on a separate existing device. Confirm the recovered filenames, checksums and representative print file dimensions and DPI locally. Keep the recovery key separate. Retain prior verified generations. Do not use a partially written directory. This snapshot requires 1,209 matching objects including the public images. The tool caps individual files at 128 MiB, above the current largest file of 36,871,896 bytes.
5. PASS on synthetic offline tests for byte-identical recovery, incorrect passphrase, mismatched inventory, existing destination, corruption, changed bytes, missing input, symlinks and unsafe paths. No real backup was created. Reproduce with node --test scripts/qa-v9/offline.test.mjs. For local SQL checks use bash scripts/qa-v9/run.sh with PG_BIN pointing to PostgreSQL 17 tools and NODE_PATH providing pg. Never execute catalog.sql against a hosted project.

## Release and rollback gates

1. Close Storage recovery and review the MFA candidate. Verify actual Storage API reads, writes, signed-link creation and service-role callers in a separately approved isolated environment. Existing signed links and server-only paths need independent controls. Retain the private access restriction if rolling back other features.
2. Before any later authorization to release, refresh the schema comparison and backup timestamps, verify rollback artifacts and recovery capacity, freeze the reviewed candidate and check in-flight payments. Keep existing webhook processing available. Never roll out QA fixtures or the whole historical migration folder.
3. After separate authorization only, apply the reviewed MFA restriction and verify access. Apply the two feature migrations in timestamp order with short lock timeouts, recheck grants and schema cache, then roll out the reviewed webhook, payment-session, lead handler and frontend. Preserve hosted checkout and gateway behavior from the V8 comparison. Keep guest OTP and preview writes disabled until their respective checks pass.
4. Stop intake on any access leak, incorrect price, inventory mismatch, duplicate payment processing or confirmation regression. Revert compatible frontend and handlers, preserve receipts, private policies and linkage columns. Drain and reconcile new direct intents, refunds, stock and coupons before considering reinstating the prior redemption function. Avoid destructive down migrations and database rewinds. No recovery action is authorized by this report.
