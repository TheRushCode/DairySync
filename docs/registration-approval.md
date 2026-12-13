# DairySync registration approval

## Design and scope

The clean baseline was 7208cec. The React Router client uses Tailwind, existing theme variables, i18next and Dexie. Express verifies the strict same-origin cookie, session version, verified email, membership and X-Workspace binding. MongoDB transactions serialize writes through Dairy. The service worker excludes API responses and Vercel already rewrites deep links to the SPA. The admin bundle loads separately.

Registration creates a pending dairy and submission event in the existing transaction. Email verification remains mandatory. Only a verified owner can be approved. The status page checks the server on entry, refresh and reconnect. Approval opens the existing workspace. Rejection closes the request. Suspension blocks all memberships for that dairy. The server checks current status before operational routes and again at the shared write lock. No change to financial formulas, receipt rendering, outbox keys or conflict resolution.

The administrator uses the same Argon2id, hashed session IDs, strict HttpOnly cookie, origin checks, global API limits and account throttle. A one-hour platform session replaces the current cookie. Use a separate browser profile for parallel owner and admin work. The server rechecks platform role and credential version on every admin request. Admin accounts have no operational membership. Admin views project account metadata only. Reasons are visible to dairy users. Keep them free of internal notes.

## Local setup

Use the repository's Node 24.24 or newer 24.x runtime. From the repository root run the following in PowerShell. Keep the existing environment if already configured.

~~~powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm run db:local
~~~

In another terminal configure the existing DATA_KEY, MONGO_URL and email settings per README and [email authentication](email-authentication.md). Use a separate local replica set database and keep production secrets out of development. The following uses PowerShell 7 and prompts for the secret without saving it in shell history.

~~~powershell
$env:MONGO_URL='mongodb://127.0.0.1:27019/dairysync_local?replicaSet=rs0'
$env:APP_ORIGIN='http://localhost:5173'
$env:FRONTEND_URL=$env:APP_ORIGIN
$env:OFFLINE_HOURS='12'
npm run migrate
$env:SUPER_ADMIN_EMAIL=Read-Host 'Dedicated administrator email'
$env:SUPER_ADMIN_PASSWORD=Read-Host 'Unique password of 16 to 128 characters' -MaskInput
try { npm run admin:create } finally { Remove-Item Env:SUPER_ADMIN_PASSWORD }
npm run dev
~~~

Open http://localhost:5173/admin/login and then /admin/dashboard. Ordinary registration stays at /register. For service worker testing set both origins to http://localhost:4100, run npm run build and npm start. OFFLINE_HOURS accepts positive hours up to 12 and defaults to 12. It also bounds the dairy session lifetime. Keep administrator variables in the provisioning process only. Repeating provisioning preserves the password and refuses ordinary user conversion.

## Database and release order

1. Back up Atlas, verify restoration in isolation and record the exact UTC cutover. Pause new registrations and coordinate a maintenance window for legacy writes. Rehearse on a restored copy first. Run npm run migrate to create indexes before the authorized apply step.
2. Set the same cutoff on every run. Use a past instant with an explicit timezone. Preview first.

~~~powershell
$env:APPROVAL_CUTOFF=Read-Host 'UTC cutover such as 2026-12-13T09:00:00.000Z'
npm run migrate:approval
~~~

3. Review eligible counts and every ID in review. Only accounts lacking both status and registration timestamp, with one verified ordinary owner, a dated settings record and pre-cutoff operational evidence qualify. The settings timestamp is an estimate for legacy registrations. Resolve ambiguous identities against backups and ownership records before enabling enforcement. Missing status blocks access. Preserve explicit statuses and investigate inconsistent metadata manually. Obtain authorization before applying to production.

~~~powershell
npm run migrate:approval -- --apply
npm run migrate:approval
~~~

4. Verify counts, IDs, memberships and operational record totals. The repeat preview should show zero eligible. Provision the administrator. Deploy the API on Render and the matching Vercel build in the same maintenance window. Keep existing origin and cookie configuration. Smoke test deep links, owner and operator access, a pending request, review, suspension, queue recovery and logout. Refresh installed app shells before resuming operations.
5. For rollback pause writes and registration. Restore the previous matched releases behind maintenance access controls. The previous API cannot enforce approval. Preserve new decisions and queued data. Compare the backup with legacy_approved audit events and reconcile only affected metadata from the backup after authorization. Never restore an old database over subsequent collections or payments.

User.platformRole and Session.admin mark platform access. Dairy adds status, ownerEmail, registeredAt, changedAt, changedBy and reason with indexes for registration order, status with registration or change date, and email. AdminEvent records submission, login success or failure, migration and decisions with event ID, administrator and dairy IDs when applicable, status change, reason and time. It is indexed by time, dairy/time and action/time. No existing operational document is rewritten by migration.

## API

All routes below are relative to /api. Send JSON with the configured Origin on writes.

- POST /auth/register, /auth/verify-email and /auth/login preserve OTP flow. Verified session responses include status. POST /auth/logout terminates either session.
- GET /account/status requires a valid dairy session and X-Workspace. Returns current status, metadata and applicable reason. Other dairy operations require approved status. A blocked request returns 403 DAIRY_BLOCKED.
- POST /admin/login takes email and password. All remaining admin routes require a current Super Admin session.
- GET /admin/dashboard returns counts, UTC registrations today, recent accounts, approvals and events.
- GET /admin/dairies supports q, status, sort (oldest or newest) and page. Requests use status=pending. GET /admin/dairies/:id returns metadata for a UUID.
- POST /admin/dairies/:id/approve or /reject accepts pending accounts. /suspend accepts approved accounts and /reactivate accepts suspended accounts. Send version equal to changedAt from the latest response. Reject and suspend require a trimmed reason of 8–500 characters. Conflicts return 409. Each accepted change and its audit entry commit together.
- GET /admin/audit accepts action, dairy and page. Lists use one-based pages of 15. Missing sessions return 401 and wrong roles return 403.

## File inventory

New files

- apps/api/src/approval.ts handles admin access, lists, counts, decisions and account middleware.
- apps/api/src/admin-cli.ts provisions administrators and migrates legacy accounts.
- apps/web/src/admin.tsx and apps/web/src/admin.css implement the Control Centre and scoped responsive styles.
- apps/web/src/account-gate.tsx protects operational routes and renders status screens.
- tests/approval.test.ts verifies access, transitions, concurrency, migration and audit behavior.
- tests/browser/approval.spec.ts exercises suspension, offline recovery and expiry.
- docs/registration-approval.md contains this report and runbook.

Modified files

- apps/api/src/db.ts adds schema fields, indexes, events and the transactional status check.
- apps/api/src/auth.ts sets initial status, records submissions, restricts platform memberships and supplies session metadata.
- apps/api/src/server.ts mounts the guards and admin router, preserves blocked sync errors and notifies verified registrants.
- apps/api/src/email/service.ts reuses the existing delivery provider for status changes.
- apps/web/src/main.tsx connects routes, OTP completion and sign-in to account checks.
- apps/web/src/store.ts handles access revocation, offline save expiry and cancellable requests.
- apps/web/src/verify-email.tsx corrects the post-verification message.
- package.json adds provisioning, migration and approval test scripts.
- tests/auth-support.ts mocks status mail and activates operational fixtures. tests/email.test.ts verifies pending status after OTP. tests/integration.test.ts and tests/security.test.ts explicitly approve operational fixtures.
- tests/browser/auth-fixture.ts and tests/browser/email.spec.ts exercise real admin approval in a separate browser context before existing workflows.

## Limits

Offline suspension takes effect when connectivity returns or the existing authorization expires. Local browser storage and device time assume a trusted counter device. A disconnected client cannot learn a remote decision immediately. The API remains authoritative. Status mail is best effort after commit with a sanitized failure log. The current status remains available in the app. MFA is a future enhancement. Unanchored literal search may require additional indexing at large scale. No live provider, production migration, deployment or physical printer test was performed.

## Verification

Before editing, type checking, lint, all 12 domain tests and the Vite build passed on Node 24.24.0. Rollup reported existing annotation warnings from Zod. Against the changed source, npm run build (including tsc --noEmit), npm run lint and git diff --check passed. The API runs via tsx and has no standalone bundling step. The production Vite entry grew from 166.52 to 167.57 kB gzip. The separate admin JavaScript bundle is about 2.6 kB gzip.

Run npm test, npm run integration, npm run test:http, npm run test:email, npm run test:security, npm run test:approval and npm run e2e sequentially. Use a disposable loopback replica set with MONGO_URL set to mongodb://127.0.0.1:27019/dairysync_security_approval?replicaSet=rs0, a fresh synthetic DATA_KEY and port 4100 free. Build first. Browser tests use Edge and a mock mail transport.

Passed 12 domain, 12 integration, 9 HTTP, 17 email, 16 security, 2 approval and 7 browser tests. Coverage includes tenant isolation, password reset, approval concurrency, rejection, operator suspension, reactivation, migration, admin sign-in, pending route protection, offline expiry, single synchronization after suspension, storage failure, pending export recovery, multilingual receipt rendering, farmers, rates, collection, advance, settlement and partial payment. The provisioning CLI created one isolated account and recognized it on repeat. Dry run CLI returned zero changes on an empty test database. Production data was not inspected. Physical hardware, full report and feed workflows, theme variants on every page and delivery to real inboxes remain unverified.

## Changing administrator credentials

Open /admin/credentials after signing in. Enter the current password. To change only the password, leave the email blank, enter a 16–128 character password twice and press Continue. To change email, enter the new address and press Continue to receive a six-digit code. Enter the code and press Save credentials. You may include a password change in the same submission. Codes expire in five minutes and allow five attempts. Successful changes invalidate every session and require signing in with the new credentials.

Before production release, configure the existing verified sender, EMAIL_PROVIDER, BREVO_API_KEY or SMTP settings, FRONTEND_URL and EMAIL_OTP_SECRET. Run npm run migrate to create indexes, including AdminCredentialChallenge. The Render API must use NODE_ENV=production and APP_ORIGIN equal to the Vercel origin. Vercel API_ORIGIN must point to the HTTPS Render service. Credentials and codes must never be placed in VITE variables. Use a backup and the approval migration rollout above for legacy accounts.

The new POST /api/admin/credentials/email-challenge and /update routes require the existing Super Admin cookie, trusted Origin and current password. Changes commit with an audit event, increment authVersion and delete sessions, reset tokens and pending verification challenges. Email challenges store a keyed digest. Duplicate emails remain protected by the user unique index. A notification is attempted to the previous address after saving.

The local demo intercepts email in memory. The isolated automated test supplies that intercepted code, changes email and password, verifies that old credentials fail and new credentials succeed, and checks that the previous session returns 401. This tests application behavior without claiming delivery to an inbox.
