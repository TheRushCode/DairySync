# Accounting, sync and operation policies

## Architecture

The modular monolith has shared Zod schemas and pure pricing/accounting utilities under packages/domain. API modules separate authentication, persistence, operations, fixtures and backups. The browser uses route-level lazy loading. IndexedDB is partitioned by user and dairy. All tenant reads and writes are derived from a database-backed session and validated membership.

The current storage model uses an indexed tenant event collection for business records and journals. Mutable masters have revisions. Financial events are append-only through application routes. A dairy sequence provides ordered pull sync and serializes financial transactions. This deliberate single-dairy write serialization prioritizes invariant enforcement. High-volume deployments need measured contention analysis before scaling.

## Numerical rules

Only litres are supported. Quantity uses integer thousandths of a litre. Fat, SNF and CLR use integer hundredths. Rates and money use integer paise. Inputs reject excess precision. Formula rates round half up to one paise, then each delivery rounds half up to one paise. Aggregation sums already-rounded receipt amounts.

Formula rate is base paise plus the rounded sum of Fat coefficient × Fat and SNF coefficient × SNF. Coefficients are paise per percentage point. Matrix matching is exact at hundredth precision. Missing cells are errors. There is no interpolation or fallback. Published versions are immutable, ordered by effective timestamp, with each version active until the next starts. Subsequent versions must start in the future. The first chart may be backdated for initial provisioning.

Estimated SNF uses CLR / 4 + 0.21 × Fat + 0.36, rounded to 0.01. This requires an enabled dairy setting and is labeled estimated. Input CLR and the method version remain attached. Measured SNF remains the default.

Date inputs represent inclusive business dates. Each collection also keeps its event timestamp. Clock/date disagreement enters review. Reports group Cow and Buffalo separately. Weighted quality is sum(quantity × quality) / sum(quantity), within one milk stream and litre basis.

## Ledger treatment

Every financial source event posts a balanced journal in the same MongoDB transaction.

| Event | Debit | Credit |
| --- | --- | --- |
| Collection | Milk procurement expense | Farmer payable |
| Cash advance | Farmer advance receivable | Cash |
| Feed charge | Feed receivable | Feed sales |
| Advance recovery | Farmer payable | Advance receivable |
| Feed recovery | Farmer payable | Feed receivable |
| Actual payment | Farmer payable | Cash |
| Opening payable | Opening equity | Farmer payable |
| Opening advance | Advance receivable | Opening equity |

Feed cost and inventory accounting are outside this release. Cash is the simplified payment account for cash/bank recordings. References identify the actual payment but bank reconciliation is manual.

Settlement creation allocates source entries and posts recovery only. It does not recognize milk expense again. Recovery uses oldest dated debt first and is capped by the configured percentage of period earnings. Unrecovered balances carry forward. Finalized snapshots preserve gross, allocations, net and source IDs. Net is never negative.

10-day cycles are days 1–10, 11–20 and 21–month-end. 15-day cycles are days 1–15 and 16–month-end. Explicit windows up to one year are supported. Overlapping finalized windows for a farmer are rejected. Partial payments cannot exceed unpaid net. A unique reference protects accidental duplicate payment entry, alongside mutation idempotency.

Corrections retain the original. Before allocation, a reversal debits payable and credits milk expense, and a replacement posts normally. After allocation, the original statement remains immutable. A billed reversal creates recoverable debt and credits milk expense, then posts the replacement in an open adjustment date. The UI currently supports quantity corrections. The validated API also accepts corrected quality readings and rate references. General non-milk reversal and cancellation interfaces remain future work.

## Sync and access

Server sessions use random HttpOnly SameSite=Strict cookies, 12-hour expiration, and server-side invalidation. Mutations require an exact configured Origin and JSON content type. The client sends a workspace identity header, checked against the session, to prevent a tab using a different logged-in account. Passwords use Argon2id (19 MiB, two iterations, parallelism one); successful legacy scrypt logins upgrade their hashes. Login and sensitive endpoints use shared MongoDB rate counters. Administrator-issued, single-use recovery tokens expire after 15 minutes and revoke all sessions when consumed. See security-audit.md for the recovery procedure. Sensitive bank/UPI fields use AES-256-GCM with tenant-associated data. Public projections mask bank details. Logs exclude request bodies and secrets.

A provisioned tab can reload offline until its 12-hour lease expires. Session storage holds identity and expiry, without a bearer token. Closing the tab requires online login to reopen the workspace. Pending IndexedDB records remain. Offline access cannot instantly observe server revocation. Local operating-system or browser-profile access is outside the application access boundary.

Each local delivery atomically writes its receipt record, pending journal projection and outbox item. It is a provisional financial effect until server acceptance. Failed storage writes never create a receipt. Accepted records replace local rows by stable ID. Review dismissal removes the provisional effect and preserves the server review audit.

Outbox retries use bounded 50-item batches, exponential backoff up to 60 seconds, jitter, and stable UUIDs. Foreground sync runs on open, reconnect and every 15 seconds. Web Locks serialize tabs. Server transactions and tenant/key uniqueness prevent duplicate journals even after a committed response is lost. Reusing the key with another payload fails. Acknowledgements persist before cleanup, and acknowledged items are retained.

Pull uses 200-row pages and a durable sequence cursor. Masters are updated with a new sequence and explicit revision checks. Deactivation preserves farmers and history. There is no destructive delete endpoint requiring tombstones.

Finalization rejects known pending counters and unresolved server reviews. Counters older than ten minutes require explicit acknowledgement, recorded in the statement. Unseen offline entries can exist despite an empty server counter. Later deliveries for a closed period enter review and require an open posting date.

The service worker caches build assets only. API responses bypass it. New workers wait until the user explicitly updates. IndexedDB version 1 uses additive stores. Future migrations must retain pending rows and outbox keys.

## Backup and recovery

The full export is an authenticated AES-GCM envelope with version, tenant and creation metadata. It includes business records and idempotency outcomes, and excludes passwords, sessions, users and encryption keys. Memberships and login accounts must be recovered separately through infrastructure snapshots. The export is bounded to 10,000 business rows and 7.5 MB encrypted payload. Use a consistent database snapshot for larger installations.

Keep DATA_KEY in a separate secure recovery store. Restore requires the same key and tenant. Preview validates the authenticated envelope and compares existing records. Identical records are skipped, different existing versions reject the whole operation, and missing records receive fresh server cursor sequences in one transaction. This supports recovery of missing records, not overwriting newer financial history. A disaster recovery database must preserve the original tenant and authentication metadata through an infrastructure snapshot before application restore.

The pending-work export is a separate, unencrypted JSON file containing local mutation IDs and account/dairy metadata. Keep it private. Sync before restoring where possible. Never clear browser storage to solve sync errors. Log back into the original account and dairy to resume pending work. Settings includes a recovery importer with a missing-entry preview, account and tenant checks, schema validation, conflicting-ID rejection and an atomic restore of local records, projections and outbox items. Existing IDs are skipped. Exported pending online command keys remain available for administrator-assisted recovery.

## Deployment

Local development runs an unauthenticated loopback-only replica set. Production requires HTTPS, a private MongoDB replica set with authentication/TLS, a persistent data volume, an independent DATA_KEY, and a matching APP_ORIGIN. Do not expose MongoDB publicly. Configure trusted reverse-proxy handling explicitly if IP-based rate limits are used behind a proxy.

infra/compose.yaml provides an application deployment example behind an HTTPS reverse proxy and requires an external authenticated TLS MongoDB replica set. It no longer starts an unauthenticated database alongside the production app. It does not configure highly available storage or automatic backups. Use deployment-managed MongoDB credentials and secret injection for an external authenticated replica set. The Docker configuration has not been exercised on this Windows host.

GET /api/health reports database connection readiness. Startup verifies replica-set support and creates indexes. MongoDB uniqueness enforces tenant record IDs, source journal IDs, farmer codes, payment references, chart timestamps, membership pairs and idempotency keys.

No background worker is required. Reports run in the browser over the local replica and lazy-load the XLSX library. Larger deployments need bounded server reporting and export jobs. The current initial sync downloads the tenant history and the browser keeps it locally, so this release targets small village dairies. There is no tested upper capacity guarantee.

Key rotation requires decrypting and re-encrypting sensitive fields and issuing new encrypted backups under the replacement key. Preserve old keys until old backups expire. Never simply replace DATA_KEY on an existing installation.

Configure encrypted off-host snapshots, retention, restore drills and monitoring in your deployment. Application JSON exports alone do not configure cloud backup. Monitor API errors, response latency, outbox age and retry states, unresolved reviews, registered counter freshness and database transaction conflicts. The current UI exposes counter/retry state and logs safe API failures. Central metrics storage and alerting require deployment integration.

## External integrations and limitations

WhatsApp links prepare a message for manual sending. Opening a link makes no delivery claim. Generic XLSX payout worksheets have no bank import certification and transfer no money. Use browser print or Save PDF for receipts and statements. No physical scale, analyzer or printer has been tested.

Pricing is proposed, configurable marketing content with no subscription enforcement or checkout. Automated notifications, money transfer providers, hardware protocols, tanker dispatch, farmer accounts and full inventory accounting are future modules.

English is the complete administrative language. Marathi and Hindi cover primary navigation, collection fields and receipt labels, with bundled fonts. Administrative prose and API errors retain English fallbacks. PDF output depends on browser print support. Browser evidence and generated receipt PDFs document the tested Edge environment.

