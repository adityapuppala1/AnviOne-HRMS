# Finance accounting setup — M2 first persistent slice

2026-11-04. Implements the master-data prerequisites in Finance V3 sections 4–6 and 25. The user selected a clean start with independently reviewed opening balances. No real accounts, calendar, currency or opening amounts are inferred or seeded.

## Delivered behavior

An explicitly authorised Founder or Super Admin selects an entity at `/finance`. `accounting.read` exposes its persisted functional currency, precision, chart and accounting periods. A separately reviewed `accounting.manage` grant enables setup forms; it requires `workspace.read` and `accounting.read`. Existing read grants gain no write rights.

Currency and precision are explicitly adopted once. Accounts have stable codes, labels, classifications and posting eligibility. Periods use explicit inclusive dates; short transition periods are accepted. PostgreSQL excludes overlapping periods even across independent connections and repeatable-read snapshots. Nothing assigns an April/March fiscal year based on country.

Masters are immutable in this slice, including names and dates. The UI warns before saving. A reviewed correction/deactivation workflow is a prerequisite before journal posting is released. Fiscal-year grouping, period closure, account hierarchy and policy adoption are also pending. Configuration presence is not approval of accounting policy. A configured entity still shows opening balances pending independent review, with no fabricated zero cash or balance sheet.

## Implementation and security

Migrations 078–081 add entity/tenant composite relationships, FORCE RLS, live capability checks, context-bound creator fields and atomic id-only audit/outbox events. Only SELECT and INSERT are granted to the application. UPDATE, DELETE, TRUNCATE and direct event-function execution are unavailable. Finance setup retains the actor's home HR entity context; a narrow trigger-only function owned by the existing non-login Finance writer records the selected Finance entity. Request IDs match successful HTTP responses.

078 was applied to the guarded synthetic local database during testing. Its table-specific trigger defect was corrected in 079, event allowlist integration in 080, and independent-review hardening in 081. Applied migrations remain unchanged. 081 requires PostgreSQL's `btree_gist` extension; the local PostgreSQL image supplies it. Production database operations must verify extension availability before upgrading.

Contracts reject unknown fields and invalid date order. The API returns 403 for denied capabilities, 409 for duplicate adoption/codes and overlapping periods, and 400 for malformed setup input. Protected account labels and dates stay in domain tables, never audit/outbox payloads. AI remains off.

## Verification and next slice

See [acceptance evidence](../acceptance-evidence/finance-accounting-setup.md). Tests use isolated synthetic legal entities and actual reviewed grants, preserve append-only evidence and revoke/deactivate their grants afterward. They do not approve real opening balances.

Next M2 work: reviewed master correction/deactivation; fiscal years and adoption evidence; exact persisted journal/line relationships; version-bound preparer/checker review; source idempotency; immutable posting and linked reversals; close locks; trial balance and financial statements derived only from posted journals. Add independent Opus review and direct-DML/concurrency/rollback acceptance tests for that slice before commit. Do not enable journal actions or connect HR expense settlement before their canonical ledger workflow exists.
