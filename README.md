# DairySync

Email OTP verification, Brevo setup, password recovery and migration: [docs/email-authentication.md](docs/email-authentication.md).

Security audit, verified fixes, recovery procedure and deployment checks: [docs/security-audit.md](docs/security-audit.md).

An offline-first dairy collection application with React, TypeScript, Express, MongoDB replica-set transactions and Dexie.

## Run locally

Requires Node 24.24.0 or a newer 24.x security release (tested with 24.24.0), npm, and MongoDB 8.2 with mongod on PATH.

1. Run `npm ci`.
2. Copy `.env.example` to `.env`.
3. Generate DATA_KEY with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and put the output in .env. Keep it secret and preserve it for backup recovery.
4. Run `npm run db:local` in a terminal. Data stays in .local/mongo. The script initializes a single-node replica set on loopback port 27019.
5. Configure the Brevo variables and independent EMAIL_OTP_SECRET from [the email setup guide](docs/email-authentication.md). For Vite development, set both FRONTEND_URL and APP_ORIGIN to http://localhost:5173. Run `npm run migrate`; register with a real inbox to receive the verification OTP.
6. Run `npm run dev` and open http://localhost:5173.

For offline operation, use the production build. Run `npm run build`, set APP_ORIGIN and FRONTEND_URL to http://localhost:4100 in non-production local mode, then run `npm start` and open http://localhost:4100. Sign in and verify email while online, and wait for the service worker to install. Reload once before testing offline. Development mode does not install a worker.

The current workspace is configured for the built application on port 4100. Switch APP_ORIGIN back to http://localhost:5173 when using the Vite development command.

The generated local .env contains a random installation key. Never commit it.

## Synthetic demonstration

Seed data creates two isolated dairies. Every identity and rate is fictional.

The optional `npm run seed` is restricted to local development. Its example.test addresses cannot receive real email. Automated browser fixtures use an in-memory mail mock and explicitly verified synthetic accounts; there is no production demo verification bypass.

| Account | Role |
| --- | --- |
| khed@example.test | Owner |
| operator-khed@example.test | Operator |
| accountant-khed@example.test | Accountant |
| shirur@example.test | Owner |
| operator-shirur@example.test | Operator |
| accountant-shirur@example.test | Accountant |

All seeded accounts use `Synthetic-Dairy-2026!`. Seed only in a private demonstration installation. The seed skips existing accounts and never deletes records. The demo button opens the seeded owner login. Seed dates are fixed to 2026-12-06 for reproducibility.

## Daily workflow

Create farmers and publish a Cow or Buffalo rate chart before entering deliveries. The terminal accepts farmer code or full name, litres, Fat and measured SNF. Owners may enable estimated SNF from CLR. Enter advances and feed charges online. Settlement preview syncs the current counter and checks registered counters before finalization. Record actual payments with a unique reference after confirming cash or bank activity.

Owner manages members, farmers, settings and rate publication. Operator collects milk. Accountant and owner post financial adjustments, settle, record payments and resolve reviews. The API enforces these roles.

## Verification commands

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run integration` with the local replica set running
- `npm run test:http` with the local API running on localhost:4100
- `npm run build`
- `npm run e2e` with the built application running on localhost:4100 and APP_ORIGIN matching

Browser checks use installed Microsoft Edge in headless mode. Change the Playwright channel or install its Chromium distribution for another environment. Test output goes to test-results and playwright-report. Integration tests create uniquely named synthetic dairies in the configured database. Use a dedicated test database for repeated runs.

## Design and operations

See docs/policies.md for accounting, pricing, sync, backup and deployment details, and docs/verification.md for actual verification results.

Core interfaces support English, Marathi and Hindi collection and receipt labels. Some administrative descriptions and server validation messages remain English. Browser Print / Save PDF supplies offline PDF export with bundled Devanagari fonts. The integration adapters are interfaces for future physical device implementations.

This is a verified local core release with the limitations documented below. Hosting, encrypted off-host infrastructure backups, mail recovery, automated WhatsApp, subscription checkout, direct payouts, tanker dispatch and a farmer login app require further configuration or implementation.

