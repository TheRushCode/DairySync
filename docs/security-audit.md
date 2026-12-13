> Email authentication update: [email-authentication.md](email-authentication.md) supersedes this report�s historical recovery-token-file procedure. The administrator command now emails recovery links and never writes token files.

# DairySync security audit — 13 December 2026

## Outcome and scope

The repository was reviewed and security fixes implemented in the working tree. This is a source/configuration review with local adversarial, integration and browser regression testing, dependency advisory checks, and a redacted secret scan. It is not a guarantee that the application has no vulnerabilities, nor certification of the hosting accounts.

**Release status: fixes are not yet pushed or deployed.** Public read-only checks returned HTTP 200 from both the Vercel frontend and Render health endpoint. The deployed frontend lacked CSP, X-Content-Type-Options, frame protection, Referrer-Policy and Permissions-Policy; it had provider HSTS. The deployed API had Helmet headers but lacked Permissions-Policy. New headers were verified in the generated Vercel output and local API. Production data was not modified during this audit.

Reviewed: all API routes and operation branches, shared schemas/accounting, authentication, database models/indexes, backup/restore, browser persistence and forms, rendering/exports, service worker, build scripts, dependency graph, reachable local Git history, Docker/Compose, Render, Vercel and CI configuration. Existing unrelated working-tree changes were preserved.

Not accessible for verification: Atlas account permissions, IP access lists, actual hosting secret settings, infrastructure snapshots, log retention/access, private networking, organization account security, unreachable Git objects, forks, third-party caches, or previously distributed backups. Only harmless public GET requests were made against production. No load test or destructive production penetration test was performed.

## Findings and implemented fixes

Severity describes the original finding and its conditions; a package advisory rating is not proof of exploitation in this application.

| ID | Severity | Finding | Fix and evidence |
| --- | --- | --- | --- |
| SEC-01 | Critical (advisory) | MongoDB driver had an affected SRV-domain validation version. The same dependency graph also contained High timeout/reply-isolation and Moderate OIDC advisories. | Mongoose 8.24.12 → 9.13.4; driver now 7.9.1. Full dependency audit reports zero advisories. Database transaction, isolation, financial and recovery tests pass after the major upgrade. |
| SEC-02 | High (runtime advisories) | Render pinned Node 24.12.0, below current security releases. npm audit does not audit the Node runtime. | Render, Docker, CI and .nvmrc now select 24.24.0; package engines require 24.24.0 or newer 24.x. Build/start scripts reject older runtimes. Hosting rollout remains required. |
| SEC-03 | High, conditional | Demo seeding could run against a production URI with publicly documented demo credentials; production login did not reject demo dairies. No evidence was obtained that production contained seeded accounts. | Seed now requires non-production plus a loopback database. Production authentication and session identity reject demo dairies. Production frontend no longer includes demo credential shortcuts. |
| SEC-04 | Medium | Command authorization ran inside the idempotency callback. An already-completed command could return a result before rechecking the caller's current role. This was a restricted-result replay, not evidence of a second financial mutation. | Every command checks the action's allowed roles before consulting idempotency results. Operator/accountant replay of owner actions is rejected with 403. |
| SEC-05 | Medium | Browser retry keys included serialized command bodies, retaining bank/UPI details in IndexedDB after a failed command. | SHA-256 command fingerprints replace plaintext keys; existing keys migrate when the database opens while preserving retry UUIDs. Browser test forces a failed bank-details command and confirms the marker is absent from metadata. Server records remain AES-GCM encrypted and public projections masked. |
| SEC-06 | Medium | Only authentication had an in-memory rate limiter; restarts reset it, and backup/restore/member operations were unlimited. | MongoDB-backed expiring counters cover API ingress, authentication IP, login account, authenticated user and sensitive operations. Tests verify 429/Retry-After, forwarded-IP spoof resistance with default proxy trust, and sensitive-operation limits. |
| SEC-07 | Medium | Frontend security headers were missing from Vercel output. API lacked Permissions-Policy. | Vercel emits CSP, HSTS, nosniff, DENY framing, no-referrer and Permissions-Policy. API retains Helmet and adds Permissions-Policy. Script execution is self-only; unsafe-inline is permitted only for existing styles. |
| SEC-08 | Medium | Legacy passwords used default-parameter scrypt and did not meet the requested Argon2id/bcrypt policy. | New hashes use Argon2id, 19 MiB memory, two iterations, parallelism one, per-password salts. Successful legacy login upgrades the hash. Malformed hashes fail closed. Dormant legacy accounts require login or an administrator-assisted reset to migrate. |
| SEC-09 | Medium, configuration-dependent | Production accepted non-TLS MongoDB URIs; the Compose production example bundled unauthenticated MongoDB. | Production rejects plaintext connections and certificate-verification bypasses, including URL-encoded options. Compose now requires an external TLS database and does not start an unauthenticated production database. Atlas authentication/network/least-privilege settings still require account verification. |
| SEC-10 | Low | Recovery had no implemented reset flow. | Added an administrator-issued recovery token and reset page/API. Tokens are random 256-bit values, stored only as hashes, expire in 15 minutes and are consumed transactionally once. Reset invalidates every session; credential versions and a serialized user update prevent an in-flight old login from restoring a session. Concurrent reset and stale-grant tests pass. |
| SEC-11 | Low | Unexpected action/auth fields were silently stripped; frontend validation was inconsistent. | Shared strict Zod schemas validate commands, registration, login, membership and recovery on both sides. Existing delivery/rate/settings schemas and numeric limits remain authoritative. Unknown fields and NoSQL object payloads are rejected. |
| SEC-12 | Low | Large JSON bodies were parsed before authentication; browser imports had no size bound; malformed JSON became a generic 500. | Auth body limit 16 KiB; ordinary authenticated API 256 KiB; restore up to 8 MiB only after owner authorization. Compressed request bodies are rejected. Browser imports require JSON filenames and ≤8 MB before reading. Parser failures return sanitized 400/413/415. Backup queries and envelope arrays are bounded. |
| SEC-13 | Low (advisory) | esbuild 0.27.7 had a Windows development-server file-read advisory. | tsx 4.21.0 → 4.23.16; esbuild now 0.28.2. Audit is clean and build/typecheck/browser tests pass. |
| SEC-14 | Low / hardening | Raw unmatched request paths could reach logs; sensitive extensions were not explicitly denied; repository/CI protections could be broader. | Logs record matched route patterns, status and duration, never bodies/tokens. Startup DB failures are sanitized. Sensitive paths/extensions return 404. Ignore rules cover key stores/backups; Docker excludes internal docs/tests; CI runs audit, history/build secret scans and API security regressions. |

Advisory sources: [MongoDB SRV validation](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c), [driver reply isolation](https://github.com/advisories/GHSA-77w5-j825-v4qm), [OIDC host restrictions](https://github.com/advisories/GHSA-c5cf-gf4q-92vj), [esbuild](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr). Node's [9 December security release](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases) identifies 24.24.0 as a patched release. Parameters and recovery design follow [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [OWASP password recovery](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

## Coverage of the 19 requested requirements

| # | Requirement | Result / boundary |
| --- | --- | --- |
| 1 | API keys | No private provider API keys found in frontend source/build. DB operations and encryption remain backend-only. Built assets scanned for known secret formats and actual local configured secret values without printing them. |
| 2 | Environment variables | .env excluded from Git/Docker; .env.example has no real credential. Server requires DATA_KEY; production requires explicit MongoDB and HTTPS origin. No VITE_* secret variables added. |
| 3 | Admin access | Server validates membership from the session. Owner-only master/rate/settings/member/backup/restore operations; owner/accountant financial operations; owner/operator collection. Replay authorization fixed. UI visibility is not the security boundary. |
| 4 | Authentication | Random HttpOnly, Secure in production, SameSite=Strict cookies; hashed session IDs; 12-hour expiry checked independently of TTL cleanup; logout deletes the server session. Recovery revokes all user sessions and closes stale-login races. |
| 5 | User data | Tenant always comes from the authenticated session, never a caller-selected tenant. X-Workspace must match user/dairy/device. Referenced farmer/chart/settlement rows are queried with tenant scope. Cross-tenant reads and financial references tested. |
| 6 | Forms/injection | Strict shared schemas, bounded strings/arrays and safe integer money. No user-supplied query operators or executable SQL. NoSQL objects rejected. Frontend feedback plus mandatory backend validation. |
| 7 | XSS | React escapes stored values; no unsafe HTML/eval rendering found. Stored attack payload tested in an actual browser. Export cells use safeCell to neutralize spreadsheet formulas. CSP adds defense in depth. |
| 8 | Rate limits | Shared MongoDB counters persist across restarts. API IP: 600/min; auth IP: 30/15 min; login email: 10/15 min; signed-in user: 300/min; backup/restore/member combined: 10/15 min. Fixed windows permit bursts at window boundaries. |
| 9 | API endpoints | Complete route inventory below. Strict origin + JSON on mutations, bounded bodies and input schemas, sessions and role/tenant checks. No arbitrary deletion or raw database query endpoint. |
| 10 | CORS | Intentionally same-origin: Vercel proxies /api to Render. No Access-Control-Allow-Origin wildcard or cross-origin credential allowance. Mutations require exact APP_ORIGIN. Cross-origin reads receive no browser CORS permission. |
| 11 | Headers | All requested header families configured for both app-serving Express and Vercel. Vercel output inspected locally; new headers await deployment. |
| 12 | Production errors/logs | Generic 500 responses and sanitized body-parser failures; no request body/password/token logs. API_ONLY avoids serving frontend through Render when configured. NODE_ENV must remain production on hosting. |
| 13 | Dependencies | npm audit: zero Critical/High/Moderate/Low after updates. Node runtime separately addressed. Native Argon2 package added; full install/build must run on deployment OS. |
| 14 | Unnecessary code | Demo controls removed from production bundle and blocked server-side; obsolete schema duplication/imports removed. Fixtures remain intentionally available for isolated tests only. No production test endpoint was added. |
| 15 | Files | Static root is only dist, never repository root. Explicit sensitive-path denials; bounded JSON import/export; backups encrypted and owner-only. No arbitrary filesystem upload/download or user-controlled server file path exists. |
| 16 | Database | TLS verified in production; transactions and unique tenant/source/idempotency indexes preserved. Driver patched. App uses one DB service credential; Atlas role, network access and credential rotation cannot be verified from source. |
| 17 | Passwords | Argon2id and legacy migration implemented; hashes never returned in projections. Recovery described below, with single-use tokens and session revocation. No automated mail service is configured. |
| 18 | Git | Reachable local history and current source/build scanned; no matching private key/provider token/credential or configured secret found. Ignore protections expanded. No credential requiring rotation was identified by these scans; this does not rule out exposure outside the scanned repository. |
| 19 | Audit/testing/report | Findings classified, repository fixes implemented, regression tests run, and this report records evidence and remaining release requirements. |

## Endpoint authorization inventory

All mutation endpoints require the exact configured origin and JSON. Account recovery has token authorization, not an existing session requirement.

| Endpoint | Required access and validation |
| --- | --- |
| GET /api/health | Public readiness boolean only; no database credentials/details. |
| POST /api/auth/register | Public, strict account schema; creates a new tenant owner, cannot select an existing tenant or role. Auth/IP limiter. |
| POST /api/auth/login | Public, strict credentials; password + membership verification; IP/account limits; demo blocked in production. |
| POST /api/auth/logout | Cookie token deletion, including when already expired; origin check. |
| POST /api/auth/reset-password | Valid unexpired one-time recovery token + new password; auth/IP limit. |
| GET /api/changes | Valid session/workspace; bounded safe integer cursor, tenant filter, 200-row pages; masked bank data. |
| POST /api/sync | Valid session; strict ≤50 mutation batch; collection role checked per mutation; authoritative price/reference validation and tenant idempotency. Empty heartbeat permits all member roles. |
| POST /api/command | Valid session; strict shared action schema; role check before replay and tenant scope on references. Owner: farmer/settings/draft/publish. Owner/accountant: charge/finalize/pay/correct/resolve. |
| GET /api/devices | Valid membership; tenant-only device status; user field excluded. |
| POST /api/members | Owner; strict email/password/role schema; sensitive limiter. |
| GET /api/backup | Owner; sensitive limiter; tenant-only encrypted bounded export. |
| POST /api/restore | Owner before large-body parsing; sensitive limiter; encrypted authenticated same-tenant envelope, bounded arrays and conflicts checked transactionally. |

Read access is intentionally shared within a dairy: the product exposes the common ledger and reporting data to members. Operator restrictions control financial **writes**, not a separate confidential financial-read tier. Changing that product policy would require filtered sync plus local-cache migration, not merely hiding pages.

## Verification evidence

- Final validation used official Node 24.24.0 downloaded into the ignored local audit folder and verified against the official SHA-256 checksums; the system Node installation was not changed.
- TypeScript typecheck, ESLint and production Vite build passed.
- Domain: 12/12 reported test results passed.
- Database integration: 12/12 reported results passed, including concurrency, tenant isolation, financial invariants and backup restoration.
- HTTP: 8/8 reported results passed, including CSRF, tenancy, missing authentication and logout invalidation.
- Security: 16/16 reported results passed, including Argon2, legacy upgrade, cookie flags, reset expiry/reuse/races, stale-login rejection, role replay, owner endpoint denial, rate limits, body limits, TLS config and secret masking.
- Browser (Edge): 5/5 passed, including offline reload/sync, failed storage, pending-work recovery, stored-XSS/text rendering, failed-command bank-data persistence and full collection/settlement/payment flow.
- Node test-runner counts include parent tests with nested cases; they are not counts of separate penetration techniques.
- Generated Vercel output contains six requested security header families and the correct Render API proxy.
- npm audit reports zero known package vulnerabilities. Security scanner inspected 96 reachable Git blobs and 83 frontend output files, plus current tracked/untracked nonignored source. No matches found. It uses explicit patterns and exact configured-secret matches, not a universal secret detector.
- Tests use dedicated loopback databases beginning `dairysync_security`, synthetic accounts and a synthetic encryption key. Atlas data and actual .env secrets were not changed.
- GitHub Actions now includes these source/API checks but has not run remotely for these uncommitted changes. Docker image execution and actual Vercel rollout remain unverified.

## Password recovery runbook

1. A trusted deployment administrator independently verifies the account holder using an established contact channel. Do not accept an email address alone as proof of ownership. Dairy owners cannot reset arbitrary existing users through the membership API.
2. In a trusted backend environment with the correct DB secrets, run `npm run password:reset -- verified-account-email`.
3. The command writes a token to a newly created `.local/password-reset-<random-id>.json` file, not stdout or application logs. The directory/file use restrictive POSIX modes; Windows administrators must also ensure the containing folder's ACL is private. This directory is excluded from Git, Docker and static hosting.
4. Privately deliver the token to the verified account holder, then delete that specific temporary file. Never paste it into Git, a public ticket, URL query string or a shared log.
5. The account holder opens `/reset-password`, pastes the token and enters a new password. Token lifetime is 15 minutes; issuing another token replaces the earlier one. A successful reset revokes all sessions and requires a fresh login.

There is deliberately no public token-issuance endpoint or simulated email delivery. If self-service email recovery is required, integrate a verified mail provider and abuse controls before exposing it. Existing browser copies of data cannot be remotely erased by a password reset.

## Required release and account-level checks

1. Review the working diff, commit/push the security change, and deploy **both** Render and Vercel. Current public deployments do not include these fixes. Pin Render NODE_VERSION to 24.24.0; use a patched 24.x runtime on Vercel. Build/start intentionally fail on older runtimes.
2. Render: NODE_ENV=production, API_ONLY=true, exact APP_ORIGIN=https://dairy-sync-nine.vercel.app, Atlas MONGO_URL and the **existing** DATA_KEY. Vercel: API_ORIGIN=https://dairysync-api.onrender.com only. Do not put DB credentials or DATA_KEY in Vercel or any VITE_* value. Never replace DATA_KEY casually; existing encrypted data/backups depend on it.
3. Verify Atlas service credentials are scoped to the application database, with only the operations required by this app, transactions and index creation. Restrict network access to trusted service egress/private connectivity. Do not retain an unrestricted internet allowlist for production. Verify encrypted snapshots and restore procedures separately.
4. Keep TRUST_PROXY_HOPS unset until the complete routing topology is verified. Direct Render and Vercel-proxied requests have different paths; blindly trusting a numeric hop count can accept forged forwarding headers. The safe default ignores forwarding headers but can aggregate traffic behind provider proxies, causing shared-IP throttling. Account and user limits still apply; tune trusted ingress and edge abuse controls before larger-scale use.
5. Verify fresh production headers, Secure cookies, successful login/sync/logout and one authorized backup after rollout. Do not run the adversarial or fixture suites against production. Enable GitHub secret scanning/push protection where available and protect deployment branches/accounts.

Offline IndexedDB and downloaded pending-work JSON contain business data by design. Same-browser-profile/OS access is outside the session boundary; use dedicated OS accounts, device encryption and screen locks on collection counters. Revocation is enforced on the server, but an offline client cannot immediately learn that it was revoked. These product constraints, account controls, deployment validation and ongoing advisory monitoring remain operational responsibilities.
