# Finance integration discovery

Inspected 4 November 2026. Specification: [ANVI FINANCE V3](ANVI_FINANCE_V3_AnviOne_End_to_End_Plan_and_Master_System_Prompt.md).

## Checkout and evidence

The active source branch was `feat/phase-0-foundation`, commit `88e6e7d107212e1e161630ddfbd5437952256b8b`. Implementation started on `feat/finance-foundations` from that commit. No branches were merged. Existing untracked files were the supplied specification and two shifts evidence screenshots; they are preserved.

Read `docs/HANDOFF.md`, `CLAUDE.md` and root `AGENTS.md`. The additional referenced `RTK.md` was not present in this checkout. No nested `AGENTS.md` was found. The handoff predates the root manifest: use Node `24.22.1` / pnpm `11.21.0`, not its older Node 22 instructions. The lockfile and manifests resolve NestJS `12.2.0`, React `19.3.1`, React Router `8.5.0`, Zod `4.6.7` and pg `8.23.1`. The development Compose file selects PostgreSQL `18.6` and Valkey `8.1.5`.

Code inspection is not deployment verification. Unit baseline: `pnpm test`, 11 files / 59 tests passed before changes. Full integration/browser baseline remains unexecuted in this slice. Known intermittent checks in the handoff remain open, not assumed fixed.

## Observed integration map

| Area              | Observed implementation                                                                                                                      | Finance consequence                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Portal            | `apps/portal/app/routes.ts`, `routes/workspace.tsx`, `lib/api.ts`; workspace clears React Query client on context changes                    | Register native nested routes after access is implemented; retain context clearing and include finance scope/version in query keys                     |
| UI                | `packages/ui`, `@anvi/ui`; copy catalogues under portal `lib`; shared tokens and free Untitled components                                    | Reuse actual component APIs and preserve HRMS styling; no new screen in this foundation slice                                                          |
| Identity          | `apps/api/src/auth.ts`, `session.controller.ts`, `platform.store.ts`; server-resolved roles, OIDC and session rotation                       | Reuse identity, CSRF and session validation; do not introduce Finance passwords                                                                        |
| Role policy       | `packages/contracts/src/index.ts`, `packages/authz/src/index.ts`; five HRMS roles and active-role policy                                     | Founder/Super Admin do not exist; platform administration is not Finance authority                                                                     |
| Identity DB       | `001_foundation.sql`, `004_identity_operations.sql`; bindings require employee, allowed-role constraint and unique active employment binding | Non-employee Founder needs reviewed model work; initial privileged grants need an operator path, not generic HR editing                                |
| API               | `apps/api/src/app.ts`; global session guard and registered domain controllers                                                                | Finance services will use the same guard and safe error responses                                                                                      |
| Persistence       | `packages/database/src/index.ts`; transaction-local tenant/entity/domain scopes; forward migration runner                                    | Add explicit Finance scopes and database enforcement; do not reuse HR write scope or bypass RLS                                                        |
| Existing records  | `legal_entity`, `employee`, identity bindings; projects, expenses, documents and exit modules                                                | Establish explicit tenant/entity/employee/source references; legal entity and HR tenant are distinct                                                   |
| Expense execution | `apps/api/src/expense.store.ts:335`; `pay` uses `expense.manage` and directly updates claim state                                            | Existing payment path is not canonical Finance settlement. Replace atomically with the settlement bridge; until then Finance execution is not released |
| Payroll           | Handoff excludes payroll; no authoritative payroll implementation established                                                                | Implement approved obligations and compensation ownership before claiming payroll integration                                                          |
| Events            | `apps/worker/src/main.ts` processes outbox receipts                                                                                          | Add real idempotent Finance consumers; a receipt is not external delivery                                                                              |
| Audit             | Existing platform/database helpers; repository forbids personal values in generic metadata                                                   | Financial reasons/amounts belong in scoped domain history; audit/outbox carry identifiers/status/counts                                                |
| Migrations        | Current migration sequence ends at `070_shifts_review_fixes.sql`                                                                             | Recheck numbering before adding a migration; none added/applied here                                                                                   |
| Operations        | `compose.yaml` contains database/cache only; `infra/docker`, CI and `scripts/build-server.mjs` provide existing build infrastructure         | Complete production stack, private storage, identity and restore rehearsal still required                                                              |
| Validation        | Vitest, node:test PostgreSQL integration, Playwright, generated contracts and CI                                                             | Unit preflight does not establish persisted accounting, RLS or race correctness                                                                        |

## Inputs and decisions

The legacy Finance source/database, Mercury workbook and exact named logo were not found in the repository inventory. The user selected a clean start with reviewed opening balances on 2026-11-04. Legacy migration is not the selected cutover path; real Mercury regression still requires the protected workbook. Do not commit private source statements. Legal entity classification, adopted fiscal calendars, opening balances, tax rules, FX policy and accounting owner approval are also outstanding. CRM/inventory contracts are not established. These dependencies do not block exact-money foundations.

Use a modular Finance domain in the existing API and PostgreSQL transaction boundary. [ADR 0011](../adr/0011-finance-foundations.md) records the first arithmetic/posting decisions. Strict Founder/Super Admin access remains the target. Existing access is not broadened by this slice.

The [requirements matrix](finance-requirements.md) retains all numbered specification sections and acceptance IDs, including unimplemented work. Engineering owns implementation/test rows; identity/security operators own privileged-access review, finance owners own accounting policy acceptance, and operations owners own restore/cutover acceptance. Named human owners are not yet supplied.

## Milestone delivery sequence

| Milestone | Next work / gate                                                                                                      | Current state                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| M0        | Discovery, inventory, traceability and fresh full baseline                                                            | Discovery, unit/integration and browser scenario evidence recorded; see precise full-run/rerun results                        |
| M1        | Founder/Super Admin identity, explicit grants, scopes, revocation, guarded shell, provisioning and independent review | Access/setup slice tested; full permission editor and reauthentication remain pending                                         |
| M2        | Entity/calendar/COA, transactional ledger, immutable journals, source idempotency, close locks and trial balance      | Functional-currency ledger, reviewed masters/calendar/opening, close and trial balance implemented; FX and statements pending |
| M3        | Beneficiaries, private evidence, policy snapshots and approval workflow                                               | Reviewed profiles and private supporting files implemented; bank verification and payment policy pending                      |
| M4        | Bank imports, manual execution, allocations and reconciliation                                                        | Not started; real Mercury input outstanding                                                                                   |
| M5        | Employee/compensation/recurrence and canonical expense settlement bridge                                              | Not started                                                                                                                   |
| M6        | Project budgets, procurement, receipt and asset controls                                                              | Not started                                                                                                                   |
| M7        | Receivables, intercompany and consolidation                                                                           | Not started                                                                                                                   |
| M8        | Ledger-derived dashboards, forecasts, alerts, close and actual exports                                                | Not started                                                                                                                   |
| M9        | Complete UI, desktop/mobile/accessibility and HRMS regression                                                         | Not started                                                                                                                   |
| M10       | Production package, reviewed opening-balance cutover, clean install, upgrade and restore                              | Not started; clean-start approach selected by user                                                                            |
| M11       | Independent security/accounting acceptance and cutover                                                                | Not started                                                                                                                   |

No completed milestone or delivery-date commitment is inferred from these unit tests. The specification's 16–24 week multidisciplinary planning allowance remains provisional; a measured workstream estimate requires M0 completion and identified team capacity.

## Access implementation update: 4 November 2026

The guarded Finance setup workspace, separate operator/checker provisioning, multiple Founder/Super Admin memberships, nullable nonemployee identity, role isolation, entity/action scope, expiry and revocation are now implemented. See [access evidence and independent review](../acceptance-evidence/finance-access.md) and the [operations runbook](../runbooks/finance-access.md). Applied forward migrations are 071–077; no applied file was edited. The full M1 permission editor and M2 ledger remain pending. Prior discovery observations above describe the starting checkout, not the final implementation.

The source specification was formatted without changing its prose. The previously missing-file formatting exception is resolved. Full regression results are recorded in the access evidence rather than inferred from the starting baseline.

## Persistent accounting setup follow-up (2026-11-04)

Migrations 078–081 and the [setup slice](finance-accounting-setup.md) add explicit immutable currency/precision, classified accounts and non-overlapping periods. Reviewed setup grants do not change existing read access. No real opening balances are entered. Fiscal years, reviewed master correction, journals, independent opening review and trial balance remain the next M2 work. [Evidence](../acceptance-evidence/finance-accounting-setup.md).

## Reviewed ledger follow-up (2026-11-04)

Forward migrations 082-087 implement reviewed account name/active changes with version history, explicit contiguous fiscal-year adoption, exact persistent journals, independent opening review, immutable posted accounting, withdrawal, linked inverses, ordered final close and a posted-only trial balance. API and portal use six explicitly grantable actions; existing grants are not expanded. See [operations](../runbooks/finance-ledger.md) and [execution evidence](../acceptance-evidence/finance-reviewed-ledger.md). This is the functional-currency ledger core, not completion of M2 or the entire Finance platform. FX, statutory mappings/statements, subledgers, payments and HR settlement remain pending.

Reviewed non-employee beneficiary profiles are the next Finance M3 core: explicit read/manage grants, private versioned proposals and independent review. See [operations](../runbooks/finance-beneficiaries.md) and [evidence](../acceptance-evidence/finance-beneficiaries.md). Bank destinations, uploaded evidence, employee links, request approval/execution and full permission administration remain pending.

Beneficiary supporting documents now have private uploads/downloads, pinned-profile independent review, expiry/profile-change indicators and own history-preserving withdrawal. See [operations](../runbooks/finance-evidence.md) and [verification](../acceptance-evidence/finance-evidence.md). Explicit documents.read/upload/review grants are required; no automatic tax/identity/bank verification or payment authority is granted. Banking, transaction invoices, employee mapping and payment policy/execution remain pending.
