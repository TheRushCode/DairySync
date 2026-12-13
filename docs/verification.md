> Security update (2026-12-13): see [security-audit.md](security-audit.md) for the current dependency audit, recovery implementation and security regression results. Earlier results below are historical.

# Verification record

Release verification completed in this workspace on 7 December 2026, using the user's Asia/Calcutta date context.

## Environment

- Windows host, Node 24.12.0 and MongoDB 8.2.
- A single-node local MongoDB replica set on 127.0.0.1:27019.
- Built Vite application served by Express on http://localhost:4100.
- Installed Microsoft Edge controlled by Playwright in headless mode.
- All identities, rates and transactions used for testing were synthetic.

## Executed checks

| Check | Actual result |
| --- | --- |
| TypeScript | Passed |
| ESLint | Passed |
| Production build | Passed |
| Domain unit tests | 12 passed |
| Replica-set integration tests | 12 reported passes, including the parent workflow and 11 subtests |
| HTTP security tests | 8 reported passes, including the parent workflow and 7 subtests |
| Browser tests | 4 passed in 16.6 seconds on the final run |

The build emits upstream Zod annotation warnings. Rollup removes those comments and finishes successfully.

## Financial and database evidence

Tests exercised formula rounding, exact matrix matching and duplicate cells, unsupported quantity units, precision rejection, historical effective rates, SNF derivation validation, balanced journals, linked reversal lines, leap-year billing periods, carry-forward debt and spreadsheet text escaping.

The real replica-set workflow exercised simultaneous retries, same-key/different-payload rejection, legitimate multiple deliveries, cross-tenant referenced IDs, operator restrictions, advance/feed recovery, pending-counter blocks, stale-counter acknowledgement requirements, concurrent finalization, partial payment retries and overpayment rejection. Late offline entries remained visible for review.

Backup checks verified encryption, tenant mismatch rejection, tamper rejection, matching-record deduplication and recovery of an actually removed synthetic collection. Restore retained two collection records without duplicating the existing journals.

HTTP checks verified tenant-scoped pull queries, cross-tenant mutation rejection, exact-Origin enforcement, unauthenticated export rejection, workspace/session mismatch rejection, NoSQL-shaped login input rejection and server-side logout invalidation.

## Browser evidence

The production application saved a collection while offline, reloaded offline with the entry intact, reconnected and synchronized. A storage exception on the final outbox write produced an error with no receipt and no retained collection row.

A second browser workflow registered a new dairy, created a farmer, previewed and published a rate chart, used keyboard entry, recorded milk and an advance, finalized a settlement, recorded a partial payment, and downloaded an encrypted backup.

A pending-work recovery check exported an offline collection, removed that specific synthetic local record, imported the export through Settings, verified its return and synchronized it successfully.

The tests verified widths of 360, 390, 768, 1024 and 1440 pixels with no page-wide horizontal overflow. Tables use their own scroll container. Dark preference survived reload and System remained selectable. Actual Marathi and Hindi receipts were printed to PDF, rasterized and visually inspected for readable Devanagari shaping. XLSX download completed.

The final measured browser click-to-visible-receipt interval was 95 ms. Earlier runs measured 140–199 ms. These intervals include UI work and are not an isolated IndexedDB benchmark. No collection-throughput or hardware performance guarantee follows from them.

Evidence is in test-results/evidence. The generated HTML test report is in playwright-report/index.html. Browser tests overwrite these temporary evidence directories on subsequent runs.

## Remaining verification and product limits

- Docker and Compose configuration was written but not run on this host.
- No physical analyzer, scale, thermal printer, messaging provider or payment provider was connected.
- npm audit reported one low-severity transitive esbuild advisory affecting its development-server behavior. There were no moderate, high or critical advisories in the last completed audit. A compatible npm audit fix did not remove that advisory.
- English remains the complete administrative language. Marathi/Hindi translations cover navigation, collection and receipt labels, while some administrative prose and server errors remain English.
- PDF generation uses browser Print / Save PDF. Large histories, long multi-page statements, other browsers, accessibility with assistive technology, multi-node failure and sustained load have not been exhaustively verified.
- The initial browser provisioning downloads the tenant history. Full application backups are bounded to 10,000 business rows and a 7.5 MB encrypted payload. Authentication metadata needs a separate infrastructure recovery process.
- Financial corrections are supported for collections. The UI exposes quantity correction, while the API accepts validated quality replacements. General reversal of arbitrary charges and finalized-statement cancellation are outside this release.
- Automated cloud backups, centralized monitoring and account recovery require deployment setup. No public deployment or real payment/notification was performed.

See policies.md for the exact accounting, sync and recovery behavior.
