# Email verification and password recovery implementation

## Implementation status

DairySync now verifies email before creating a normal session and supports Brevo-delivered self-service password recovery. Both Brevo HTTPS API and Nodemailer STARTTLS transports are real implementations. Automated tests replace email delivery with in-memory mocks; no real OTP/reset email was sent during testing. Actual inbox delivery needs the deployment owner's credentials, verified sender and a staging smoke test.

No production migration or destructive database operation was performed for this feature. Hosting rollout and real inbox delivery still require the configuration and validation described below. Existing unrelated local changes were preserved. The application has cookie sessions and owner/operator/accountant membership roles, not JWT/refresh tokens. Inspection found no dairy approval, suspension, account-status or Super Admin implementation. Those workflows were not added or simulated. Existing membership, role, tenant and production demo restrictions remain in force after verification.

## Functionality and access rules

- Registration creates the existing user/dairy/membership/settings records with email unverified and returns HTTP 202. It sends one six-digit OTP via the selected provider and never grants a normal session before verification.
- Password-proven retries recover the same pending account, including when delivery failed. Wrong-password retries and already-verified duplicate accounts return a generic conflict. Concurrent registration preserves the unique email constraint and creates one tenant.
- Login verifies the password before checking verification. Verified accounts retain the existing login contract; unverified accounts receive a restricted challenge and no session. Repeated login cannot reset cooldown/hourly counters.
- OTPs use crypto.randomInt, retain leading zeroes, and are HMAC-SHA256 protected by an independent server secret. The MAC binds purpose, user, email and challenge version. Immediately preceding code values are not reissued accidentally.
- A 256-bit verification ticket is stored only as SHA-256 and expires after 15 minutes. The frontend stores this purpose-restricted ticket and masked-email/countdown metadata in sessionStorage so verification survives refresh. It never persists the OTP or password. Tickets are not normal sessions and cannot select another tenant.
- OTP expiry defaults to five minutes. Incorrect attempts persist transactionally; five attempts exhaust the code. Replacement codes invalidate the prior MAC. A 60-second cooldown, five total sends per account/hour (initial send included), and a global incorrect-attempt budget persist in MongoDB across tickets, processes and restarts. Concurrent requests serialize on the user row. The hourly window is anchored to its first send, not reset by replacement.
- Successful verification atomically consumes all tickets, clears the OTP, records verification time, deletes old sessions and increments authVersion. Session issuance then rechecks current membership, role and dairy/demo restrictions. An in-flight pre-verification login cannot restore an old session.
- Protected APIs check isEmailVerified server-side even for old sessions. Offline records remain intact; an offline device cannot observe a server-side revocation immediately, and must verify online before syncing.
- Forgot-password returns the same generic HTTP 200 message for existing, absent and delivery-failure accounts. A common 11-second response floor reduces avoidable account-enumeration timing differences; email attempts are bounded to ten seconds. Database outages or extreme contention can still affect latency. Persistent IP and five-per-email/hour limits apply.
- Reset tokens are 32 random bytes, SHA-256 stored, expire after 15 minutes and replace prior reset tokens. No GET consumes a token. Successful reset atomically changes the Argon2id password, records passwordChangedAt, consumes the token, revokes sessions and verification tickets, and increments authVersion. It sends a password-changed notice but never marks email verified or logs the user in. Notice failure does not roll back an already committed password change.
- The administrator reset command retains its command-line interface but now sends the reset link through Brevo instead of writing a plaintext token file. It does not bypass email verification. Sender/provider errors are sanitized and never expose credentials, OTPs or reset tokens in API responses/logs.

## Created and modified files

New backend modules:

- apps/api/src/email/config.ts — provider-specific environment validation and bounded challenge policy.
- apps/api/src/email/templates.ts — reusable escaped HTML and plain-text templates.
- apps/api/src/email/service.ts — one selected real transport, reusable sendEmail and mailer helpers, timeouts and sanitized failures.
- apps/api/src/email-verification.ts — HMAC OTP state, hashed restricted tickets, persistent resend/attempt limits and transactional verification.
- apps/api/src/migrate-email.ts — idempotent dry-run/apply migration.

Updated backend/shared modules: auth.ts, db.ts, limits.ts, server.ts, reset-password.ts, packages/domain/src/index.ts. Business operations, pricing, farmers, settlements, reports and sync implementations were not modified.

Frontend: new verify-email.tsx and forgot-password.tsx; updated reset-password.tsx, main.tsx, store.ts; minimal OTP input CSS in style.css. Existing forms/components, themes and layout are reused. The reset page captures the query token into memory and removes it from the address bar immediately; no analytics or external resources were added.

Tests: new tests/email.test.ts, tests/auth-support.ts, tests/browser/auth-fixture.ts and tests/browser/email.spec.ts. Existing HTTP/security/browser registration setup was adapted to the real verification contract using test-only in-memory mail captures. No mock API or bypass was added to production.

Configuration/documentation: .env.example, render.yaml, package.json, package-lock.json, .github/workflows/ci.yml, README.md and this report.

## Database schema and migration

The User schema gains:

| Field | Default |
| --- | --- |
| isEmailVerified | false |
| emailVerifiedAt | null |
| passwordChangedAt | null |

The existing hash, authVersion, email unique index, IDs and memberships remain. No User TTL index is added.

Separate EmailVerification documents hold user ID, email binding, challenge version, hidden otpHash, OTP expiry, attempts, last-send time, hourly window/send/failure counters. This collection deliberately has no TTL that could prematurely erase abuse counters. VerificationTicket documents contain a hashed random ticket, user/dairy/device/authVersion/email binding and TTL expiry. Expiration is explicitly checked regardless of MongoDB's delayed TTL cleanup. PasswordReset keeps its existing separate hashed-token/TTL schema. API responses are explicit whitelists and do not serialize these documents.

Before production migration: back up the database, configure and test the verified Brevo sender, and ensure existing account holders can receive mail. There is no grandfathered verification or hidden administrator bypass.

Run from the backend workspace with its normal secret environment:

```powershell
# Read-only report; default mode does not update records.
npm run migrate:email
# Optional explicit application, only after reviewing the dry-run and approving production changes.
npm run migrate:email -- --apply
```

The report contains counts, not email addresses or credentials. Apply only fills missing verification fields and normalizes valid, non-colliding email addresses. It does not alter already-present verification flags/timestamps, passwords, roles, dairy IDs or business records. Missing verification flags are treated as false even before running migration. Re-running is safe.

Invalid email addresses or case-normalized collision groups require administrator-assisted identity verification and a reviewed correction to the existing account's email. Preserve the user ID and memberships; do not delete/recreate accounts or mark them verified. Resolve collisions individually, invalidate sessions/challenges for a corrected account, then let its holder log in and verify the corrected inbox. No public email-change or administrator verification bypass was introduced. There is no Super Admin in this repository; any future administrative role must follow the same email proof and access checks.

## API contracts

All mutations retain exact APP_ORIGIN checks, JSON content type, bounded bodies and shared Zod validation. Normal identity cookies remain Secure/HttpOnly/SameSite=Strict in production. No cross-origin browser credential mode was enabled; Vercel's /api proxy remains the path used by the frontend.

| Endpoint | Request | Result |
| --- | --- | --- |
| POST /api/auth/register | Existing email, password, device, name, village | 202 VerificationRequired; no session cookie |
| POST /api/auth/login | Existing email, password, device, optional dairy | 200 normal existing identity + cookie when verified; otherwise 202 VerificationRequired |
| POST /api/auth/verify-email | verificationChallenge, otp (six-character digit string) | 200 existing identity + session after verification/access recheck |
| POST /api/auth/resend-otp | verificationChallenge | 200 updated VerificationRequired, or sanitized coded error with retry guidance |
| POST /api/auth/forgot-password | email | 200 generic message regardless of existence/delivery outcome |
| POST /api/auth/reset-password | token, newPassword, confirmPassword | 200 { reset: true }, no automatic login |

For compatibility, reset-password also accepts the earlier token/password request. Mixed old/new password fields are rejected, and newPassword requires matching confirmPassword. Password policy remains 12–128 characters; the UI recommends a longer unique passphrase and provides length feedback and a visibility toggle.

VerificationRequired includes code=EMAIL_VERIFICATION_REQUIRED, verificationChallenge, maskedEmail, expiresAt, resendAt, challengeExpiresAt and delivery=sent/cooldown/failed. A failed delivery includes deliveryCode=EMAIL_DELIVERY_FAILED while preserving the pending account/ticket. Sending successfully means the provider accepted the message, not a guarantee of inbox delivery.

Errors use { error, code?, retryAfter? }. Relevant codes: INVALID_VERIFICATION_CHALLENGE, INVALID_OTP, OTP_EXPIRED, OTP_ATTEMPTS_EXCEEDED, OTP_RESEND_COOLDOWN, RATE_LIMIT_EXCEEDED, INVALID_RESET_TOKEN, RESET_TOKEN_EXPIRED and EMAIL_ALREADY_VERIFIED. Rate/cooldown responses use 429 and Retry-After. Expired tokens already removed by TTL naturally return INVALID_RESET_TOKEN. ACCOUNT_PENDING_APPROVAL is not fabricated because no approval system exists.

## Required backend environment

Copy the email block from .env.example and fill credentials privately. Do not overwrite the current DATA_KEY or MongoDB URI. No email secret belongs in Vercel or a VITE_* variable.

| Variable | Value/default |
| --- | --- |
| EMAIL_PROVIDER | brevo-api (default) or brevo-smtp |
| BREVO_API_KEY | Backend REST API key; required only in API mode |
| BREVO_SMTP_HOST | smtp-relay.brevo.com |
| BREVO_SMTP_PORT | 587 |
| BREVO_SMTP_USER | Brevo SMTP login, required only in SMTP mode |
| BREVO_SMTP_KEY | Brevo SMTP key, required only in SMTP mode |
| EMAIL_FROM_NAME | DairySync |
| EMAIL_FROM_ADDRESS | Sender verified in Brevo |
| FRONTEND_URL | https://dairy-sync-nine.vercel.app |
| EMAIL_OTP_SECRET | Independent cryptographically random 32-byte secret encoded as exactly 64 hex characters |
| EMAIL_OTP_EXPIRY_MINUTES | 5 (allowed 1–10) |
| EMAIL_OTP_RESEND_COOLDOWN_SECONDS | 60 (minimum 60) |
| EMAIL_OTP_MAX_ATTEMPTS | 5 (maximum 5) |
| EMAIL_OTP_MAX_RESENDS_PER_HOUR | 5 (maximum 5 total sends/hour) |
| PASSWORD_RESET_EXPIRY_MINUTES | 15 (allowed 1–30) |

Production FRONTEND_URL must be the same exact HTTPS origin as APP_ORIGIN, without a trailing slash/path/credentials. Local development can use http://localhost:5173 for both. The server validates email configuration at startup and fails with a sanitized message when required settings are missing. Generate the independent OTP secret privately:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Changing EMAIL_OTP_SECRET invalidates outstanding OTPs. Coordinate changes across all instances; do not reuse DATA_KEY or an API credential as the OTP secret.

## Brevo setup

1. In Brevo, verify the sender address used by EMAIL_FROM_ADDRESS. Authenticate the sending domain (including the Brevo-provided DNS records) and confirm transactional sending is enabled on the account.
2. For the default HTTPS transport, create/use a transactional API key and place it only in BREVO_API_KEY. Requests go to https://api.brevo.com/v3/smtp/email with a ten-second timeout and no redirect/fallback/retry that could duplicate messages.
3. For SMTP, obtain the separate SMTP login and SMTP key. Put them in BREVO_SMTP_USER/BREVO_SMTP_KEY and select brevo-smtp. A REST API key is rejected as the SMTP password. The reusable Nodemailer transport requires STARTTLS, validates the server certificate, sets TLS 1.2 minimum and disables file/URL message access and debug logging.
4. Disable transactional click tracking for authentication links where the Brevo account supports it; request provider assistance if needed. The API payload removes the tracking pixel, but Brevo does not provide a universally supported per-message click-tracking-disable setting. Do not assume arbitrary X-Mailin-track headers disable it. Inspect a staging reset email to verify its link behavior. Plain-text alternatives are included and no remote image/tracking script is embedded in templates.
5. Send a staging registration and reset request to a controlled real inbox. Check spam/delivery events and sender authentication. Never use routine automated suites to send actual emails.

References: [Brevo send email](https://developers.brevo.com/reference/send-transac-email), [Brevo tracking behavior](https://help.brevo.com/hc/en-us/articles/11643306229906-Can-I-anonymize-the-tracking-of-opens-and-clicks-for-my-emails), [Nodemailer SMTP options](https://nodemailer.com/smtp).

## Local testing and verification

Use Node 24.24.0 or newer patched 24.x. Start npm run db:local separately. Run integration/security/email/browser suites only with an isolated loopback database whose name starts dairysync_security. Test support asserts that URI and never points to Atlas. It supplies synthetic email config, captures messages only in process memory, and mocks provider calls. Do not start a second API on port 4100 while the HTTP/security/browser suites run; those suites now own and close their test API.

```powershell
$env:MONGO_URL='mongodb://127.0.0.1:27019/dairysync_security_email_test?replicaSet=rs0'
$env:DATA_KEY='abababababababababababababababababababababababababababababababab'
$env:NODE_ENV='test'
npm test
npm run integration
npm run test:http
npm run test:security
npm run test:email
npm run build
npm run e2e
npm run lint
npm run security:scan
```

The displayed DATA_KEY is deliberately synthetic and is for the isolated test database only. Use your private unique key for normal operation. Build before browser tests because the API serves the built frontend.

Verification results are recorded at completion below. Pending-approval/suspended-dairy test cases are not applicable to this repository; existing membership/demo restrictions and cross-tenant access are tested instead. The CI API checks now use mocked transports and do not require Brevo secrets.

## Render and Vercel deployment procedure (not executed)

1. Obtain approval for production deployment/migration. Prepare a database backup and verify the account email dry-run results. Live unverified accounts will lose server access until email verification, so ensure sender delivery is working first and tell counter operators to sync pending work before rollout.
2. Render: keep existing NODE_VERSION=24.24.0, NODE_ENV=production, API_ONLY=true, APP_ORIGIN, MONGO_URL and DATA_KEY. Add EMAIL_PROVIDER=brevo-api, BREVO_API_KEY, EMAIL_FROM_NAME, EMAIL_FROM_ADDRESS, FRONTEND_URL and EMAIL_OTP_SECRET. Optional policy values can remain at documented defaults. render.yaml includes required API-mode settings; existing Blueprint services still need their actual secret values configured manually.
3. Render Free blocks outbound SMTP ports 25/465/587. Use the Brevo HTTPS API on that plan. SMTP 587 requires a hosting plan/network that permits it; do not attempt to bypass provider restrictions. See [Render SMTP policy](https://render.com/articles/can-i-send-email-over-smtp-from-render).
4. Keep Render build command npm ci --include=dev && npm run typecheck, start npm start, health path /api/health. Run the reviewed migration dry-run and, only after approval, --apply through a trusted environment using the same database; Render Free may require using a trusted local admin machine because shell/one-off jobs are not available on that plan.
5. Vercel: no new secrets. Keep API_ORIGIN=https://dairysync-api.onrender.com, repository root, Other framework, patched Node 24.x, npm ci --include=dev, build npm run build && node scripts/vercel.mjs, output override disabled. Existing filesystem fallback handles direct navigation to /verify-email, /forgot-password and /reset-password. The frontend already has no-referrer/CSP headers and caches no API responses. Reset links reach Vercel's edge in the initial request; restrict provider log access/retention and disable account analytics query capture where configurable.
6. Deploy both backend and frontend together: old frontend builds do not understand HTTP 202 verification responses. Accept the app update prompt or refresh to load the new static assets; preserve IndexedDB/pending entries.
7. Verify actual delivery, OTP expiry/resend, password reset, login/logout and sync with a controlled staging/authorized account. Confirm no secret values appear in logs. Do not run synthetic bulk or adversarial suites against production.

Keep default proxy trust conservative until the complete direct Render/Vercel ingress chain is verified. Persistent per-account and per-user limits work regardless; IP limits can aggregate behind provider proxies. Do not blindly set TRUST_PROXY_HOPS to trust arbitrary forwarding headers.

## Remaining operational limitations

Brevo API credentials, sender verification, DNS authentication, account tracking controls and actual inbox delivery are not verified by mocked tests. Password-changed notifications are attempted once after a committed reset; delivery failure is safely ignored and does not undo the password. OTP/reset messages are attempted once with bounded timeouts; an uncertain timeout may have delivered the message, and later explicit resends replace the previous challenge. There is no durable encrypted email outbox in this scope. Recoverable pending accounts and explicit resend/reset requests handle transient delivery failure.

Reset query tokens are removed from the browser URL and never persisted locally; refreshing after removal requires reopening the original email link. They may still appear in the mail provider and initial hosting request metadata, so provider access and tracking controls matter. Already downloaded offline business data cannot be remotely erased or retroactively hidden by verification/session revocation.

This feature does not add dairy approval, user suspension management, Super Admin roles, SMS recovery, public email changes or a new authentication system. All necessary manual configuration and staging checks must be completed before describing production email delivery as validated.

## Final validation results

Validated locally on Node 24.24.0 with isolated loopback MongoDB replica-set databases and mocked email delivery:

| Check | Result |
| --- | --- |
| TypeScript (frontend/backend/shared/tests) | Passed |
| ESLint | Passed |
| Production build | Passed |
| Domain tests | 12/12 |
| Financial/tenant database integration | 12/12 reported results, including parent/subtests |
| HTTP/session/verification/rate-limit tests | 9/9 reported results |
| Existing security regressions | 16/16 reported results |
| Email auth/provider/migration tests | 17/17 |
| Edge browser workflows including email verification/reset | 6/6 |
| Generated Vercel fallback and no-referrer header | Passed for all three auth routes |
| npm dependency audit | Zero known advisories |
| Source/reachable Git/built-asset secret scan | No matches; 130 reachable Git blobs and 83 built frontend files scanned |

The first browser attempt used a stale build and failed at the new verification page; after building the new UI, all browser workflows passed. A shared test database initially let one suite consume another suite's persistent IP-rate budget; test support now assigns a process-specific database suffix instead of weakening or clearing rate limits. Production controls were not bypassed to make tests pass.

Live Brevo delivery, Render/Vercel rollout and production migration remain manual, approval-dependent validation steps. This report supersedes historical administrator token-file recovery instructions in the previous security report.

Migration CLI dry-run was additionally executed against a fresh isolated test database; it returned counts and created no collections or indexes. The final email browser test also simulated a provisioned legacy user with a missing verification flag and confirmed the app redirects to login when the server rejects synchronization, preserving its local storage.
