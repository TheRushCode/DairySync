# Implementation plan

1. Establish a TypeScript workspace, shared input schemas and integer pricing. Use litres only. Store thousandths of a litre, hundredths of a percentage point, and integer paise. Round half up at the rate and individual receipt.
2. Provision account, membership and counter contexts online. Protect all tenant operations with a validated session. Partition IndexedDB by account and dairy. Permit offline re-entry only within an explicit device lease.
3. Post each accepted delivery and balanced journal in a MongoDB replica-set transaction. Serialize financial writes within a dairy, use immutable source IDs and preserve the historical chart. Project pending money separately on the counter.
4. Allocate unbilled entries to immutable settlement snapshots. Cap recovery at earnings, preserve remaining debt, record actual payments independently. Review late deliveries and require acknowledgement for stale devices.
5. Deliver the collection terminal, passbook, admin and reporting screens, localized receipts, restorable backup and a public introduction with a synthetic demo.
6. Exercise the real database, browser offline/reload, exports, responsive layout and critical accounting rules. Document evidence and outstanding limitations.

The initial release assumes browser printing, manual sharing, a single deployment origin, and online setup/finalization. Device storage can be evicted. Offline authorization cannot immediately reflect a server-side revocation.
