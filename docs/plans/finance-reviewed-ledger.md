# Reviewed Finance ledger execution plan

Source of authority: ANVI FINANCE V3 sections 4–6, 18, 23–25 and 29; the user authorised continued implementation and selected a clean start with reviewed opening balances. Continue from commit b010052, without changing applied migrations 071–081 or granting real identities access.

## Global constraints

Tenant/entity relationships and live capability checks apply in PostgreSQL as well as the API. Money remains decimal strings and exact numeric arithmetic, never floating point. Posted accounting is immutable. A preparer cannot approve their own master change or journal. Domain evidence stays private; audit/outbox carry identifiers, states and counts only. Use the existing free shared UI components and copy catalogues. No AI or actual payment execution. No fictional approvals of real books.

### Task 1: Reviewed accounting masters and fiscal years

Add versioned proposals to rename/deactivate/reactivate accounts without changing their canonical code or classification. Require an independent reviewer, live setup permissions, expected versions, private evidence and atomic history/events. Adopt explicit fiscal-year dates and link existing periods only after independent review. Exclude overlapping years and reject periods outside the proposed year. Preserve historical proposal records.

Interfaces: account versions and adopted fiscal-year/period relationships are consumed by journal preparation and posting. Expected: direct runtime updates fail, own review fails, stale proposals fail, cross-scope reads/writes fail, repeated decisions do not duplicate events, rejected proposals change no master.

### Task 2: Exact persistent journals and opening review

Persist canonical headers and lines, source identity/version and account snapshots. Require adopted years, open periods, active posting accounts, explicit currency precision, one positive side per line and exact balance. Enforce source replay/conflict behavior and distinct preparer/poster in fixed database functions. Add linked reversal preparation, draft withdrawal and close locks. Opening balances are reviewed journal postings, never seeded or inferred zeros.

Interfaces: consume Task 1 masters under locks; expose versioned journal records and posted-only trial balance to Task 3. Expected: excess precision, cross-scope references, self-posting, source races, posted edits/deletes, stale decisions and posting/close races fail safely and roll back their events. Trial balance shows incompleteness until reviewed opening balances exist.

### Task 3: Connected Finance UI and contracts

Expose strict contracts and generated OpenAPI for proposals, independent decisions, fiscal years, journal preparation/review, reversals, close and trial balance. Use human-readable account/period selectors, decimal text inputs, effective action guards, bounded lists and explicit incomplete states. Preserve the read-only access path. Expected: connected browser journeys reload persisted records; maker cannot see a self-approval action; desktop/phone and light/dark have no overflow or axe violations.

### Task 4: Verification, independent review and delivery record

Run targeted red/green tests during implementation, then the repository checks and full integration/browser suites once; fix failures with focused reruns. Obtain the required independent Opus review of cumulative security/migration changes and fix important findings forward-only. Reconcile the complete requirement matrix, handoff, tracker and acceptance evidence without claiming later Finance milestones delivered. Commit each completed coherent slice; do not push or deploy implicitly.

## Following work

The remaining V3 workstream includes full permission administration, beneficiaries/evidence, requests and conditional approvals, bank settlement/reconciliation, HR obligations/expense bridge, budgets/procurement, AR/intercompany, forecasts/reporting and production/cutover gates. The ledger is a prerequisite for these workflows. Real policy decisions, verified source workbooks and production sign-offs must remain visibly outstanding where no input exists.

## Completed execution record

Tasks 1-4 are complete for this bounded ledger slice on 2026-11-04. Applied forward migrations 082-087; all 114 unit and 390 full integration tests pass. Full browser 51/55 followed by passing targeted reruns of all four failed scenarios; Finance includes four viewport/theme axe checks. Format, lint, TypeScript, build and generated-contract drift checks pass. Fresh independent review and Opus closure have no remaining Important source blockers. See [evidence](../acceptance-evidence/finance-reviewed-ledger.md) for the precise review disposition and remaining release boundaries. Commit subject: `feat(finance): add reviewed ledger and opening balances`.
