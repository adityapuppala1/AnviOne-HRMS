# Finance accounting setup acceptance evidence

2026-11-04, branch `feat/finance-ledger`. Scope: the first persistent M2 master-data slice, not completed M2 or a Finance release. [Implementation plan and limits](../plans/finance-accounting-setup.md).

## Current checks

- Unit suite: 111 passed, including three explicit setup contract tests.
- Full integration invocation: 362 passed. The accounting test was subsequently expanded; its latest targeted invocation passes 13 tests, including the parent suite.
- Accounting checks cover HR/read-only/cross-entity denial, populated-table tenant isolation, immutable currency adoption, classified unique accounts, mandatory configuration, direct edit/delete denial, read-committed overlapping-period concurrency, repeatable-read snapshot conflict, successful HTTP request correlation, strict input and CSRF, transactional id-only events, and revocation of stale contexts.
- Format, lint, typecheck and build pass. Final Opus source review found no critical finding or commit blocker; its disposition is below.
- The full browser invocation finished 50/54. Assets passes on a clean rerun after an API restart; onboarding passes after waiting for the closing dialog. The final accounting journey passes after correcting the label locator and real mobile overflow. Both shifts scenarios pass after the bounded roster/pagination fixture fixes; see the [browser follow-up](browser-fixtures-2026-11-04.md). All four originally failing scenarios have passing targeted evidence. No green full-suite invocation is claimed.
- Accounting screenshots at [desktop light](finance/masters-1440-light.png), [desktop dark](finance/masters-1440-dark.png), [phone light](finance/masters-390-light.png) and [phone dark](finance/masters-390-dark.png) show actual synthetic persisted records and the overlap error. Axe reports zero violations at all four combinations; desktop light and phone dark were visually inspected.

Initial test failures were fixed forward-only in migrations 079 and 080. Initial Opus review prompted 081: a declarative exclusion constraint replaces isolation-dependent overlap probing; a fixed event definer preserves the actor's HR context; readiness distinguishes denied visibility from empty books; HTTP correlation is preserved.

The initial review's claim that 078 narrowed existing actions was rejected with evidence: 074 already restricted both tables to two read actions, and 078 widens that to include setup. Base 071 already rejects empty action arrays. Migrations execute transactionally; partial migration replay is not the upgrade model. Missing actor context is denied by `finance_can` before mutation. Immutable master limits are explicit in the UI and plan, with correction required before journal release.

No production upgrade, production OIDC, human policy approval, real currency/calendar review, or accountant sign-off of opening balances was performed. No real grants or financial balances were created. Synthetic fixture entities and append-only events remain for traceability; test grants are deactivated/revoked. The two pre-existing untracked shift screenshots are preserved.

## Independent review disposition

Final cumulative Opus source review of 078–081, contracts, store/controller and expanded integration tests found no critical issue or blocker to committing this bounded slice. The additional read-only reviewer also found no blocking issue; all three requested test additions pass.

Opus requested an outbox uniqueness verification before commit. The live synthetic database and migration 003 both show `UNIQUE (tenant_id, entity_id, event_type, aggregate_id, aggregate_version)`, so config events cannot collide with another producer's event type. The config's immutable version-1 event is unique within its own namespace.

Readiness means masters are present, not an accepted or complete fiscal calendar. The portal explicitly states fiscal-year grouping, closure, journals and opening review are pending. Read caps/pagination and reviewed correction/deactivation are prerequisites before the journal slice ships. Account codes are currently case-sensitive and text-sorted; account/period labels have length/trim checks but no dedicated control/bidi-character restriction. These minor limits are retained for the next master-correction slice. The outbox allowlist upgrade validates the existing table under a schema lock, so production upgrade rehearsal remains required. No production migration rehearsal is claimed.

Staged whitespace diagnostics report a blank final line in applied migration 079. It is preserved under the forward-only rule; no clean whitespace-diagnostic claim is made. Git also notes normal line-ending canonicalisation for that PowerShell-written file. Neither changes the executed SQL or migration ordering.
