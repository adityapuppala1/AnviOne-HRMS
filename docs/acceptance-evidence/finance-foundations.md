# Finance foundations: execution evidence

Date: 2026-11-04. Branch: `feat/finance-foundations`, base `88e6e7d107212e1e161630ddfbd5437952256b8b`. Historical evidence for the initial pure arithmetic foundation; the [access slice](finance-access.md) records the subsequent migrations, APIs, UI and current verification. Synthetic fixtures only; this initial foundation had no database changes or real financial records.

## Delivered

- Discovery, architecture decision, milestone inventory and 112 requirement rows preserving all specification acceptance IDs.
- Decimal-string contracts and bigint arithmetic with explicit precision and bounds.
- Strict functional-currency journal preflight: balance, positive one-sided lines, account/entity/tenant context, period state/date and bounded line count.
- User decision: prepare a clean start with reviewed opening balances. This is approval of the cutover approach, not approval of any balance values or journals.

Implementation: `packages/contracts/src/finance.ts`, `apps/api/src/finance/money.ts`, `apps/api/src/finance/journal.ts`. Tests: `apps/api/src/finance/finance.test.ts`.

## Executed checks

| Command                                             | Result                                           |
| --------------------------------------------------- | ------------------------------------------------ |
| `pnpm test` before implementation                   | Passed: 11 files, 59 tests                       |
| Targeted Finance Vitest run, initial implementation | Passed: 44 tests                                 |
| `pnpm test`, initial implementation                 | Passed: 12 files, 103 tests                      |
| `pnpm lint`                                         | Passed                                           |
| `pnpm typecheck`                                    | Passed                                           |
| `pnpm build`                                        | Passed: server, portal and candidate application |

Final regression: `pnpm test` passed all 106 tests (47 Finance tests and 59 existing tests). Trailing newline amounts/currency codes are explicitly rejected. Targeted ESLint passed after the final changes. `pnpm contracts:generate` passed and generated OpenAPI files have no diff; no Finance endpoint is advertised. `git diff --check` passed.

Repository-wide `pnpm format:check` reports formatting in the user-supplied, pre-existing untracked Finance specification. Its text was preserved. The new implementation and evidence files were formatted separately.

## Acceptance limits

No persistent ledger, API endpoint, Finance UI, migration, Founder/Super Admin binding, RLS policy, privilege grant or payment execution was added. The context validator is a pure domain check and does not enforce authenticated database access. Existing expense payment behavior remains a known release-blocking integration gap.

No integration/browser suite, database locking test, real statement import, opening-balance review, accounting acceptance, independent security review, migration rehearsal, installation or restore was executed. No screenshot is supplied because this slice has no UI. Full baseline checks and review remain required before a complete module slice is committed/released. The repository calls for an Opus security review; that specific review has not occurred.

Legacy migration is no longer the chosen cutover path. Clean-start acceptance still requires the actual account mapping, trial balance/opening subledger amounts, evidence, independent reviewer, one-time source posting and reconciliation. Real Mercury parser acceptance remains pending a protected fixture and parser implementation.
