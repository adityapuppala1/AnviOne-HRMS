# ADR 0011: Exact Finance amounts and journal preflight

Date: 2026-11-04. Status: accepted for the pure arithmetic foundation; persistence and security design still require review.

## Decision

Finance remains a modular domain inside the existing NestJS API. Contracts live in `packages/contracts/src/finance.ts`; domain logic begins in `apps/api/src/finance`. No separate credentials, database service or public endpoint is introduced by this slice.

Amount input uses unsigned decimal strings with at most 18 integer and 6 fractional digits, matching the proposed `NUMERIC(24,6)` storage boundary. No JavaScript floating-point money conversion is allowed. Each configured currency supplies its precision (0–6), and values with more fractional digits are rejected, including redundant trailing zeroes. This avoids implicit rounding. Currency configuration must validate supported codes; a three-letter syntax match alone does not establish a real configured currency.

Calculations use bigint minor units. Results serialize back to decimal strings. Aggregate totals may exceed a single persisted amount and remain exact. Signed totals are permitted for reporting, but debit/credit input values are non-negative; each line has exactly one positive side. Negative amounts are not used to encode journal direction.

The first journal contract accepts only functional-currency manual journals/opening balances with explicit entity, period, date and source identity/version. It requires 2–1000 lines, known active postable accounts in the supplied tenant/entity context, an open period containing the posting date, and equal debit/credit totals. The validator neither posts nor approves a journal. Source versions are metadata, not permission to post one source repeatedly. Opening-balance review and FX conversion remain separate future controls.

## Mandatory persistence follow-up

The posting service must derive its context from authenticated, scoped database reads, never the caller's purported permissions or account catalogue. The in-memory context and date bounds are not a security boundary or durable period lock.

Use composite tenant/entity foreign keys, unique canonical source-posting identities, database balancing enforcement, immutable posted lines/dimensions and linked reversal records. Posting and period closure must take compatible locks on the same period row within their transactions. A repeated source with different content must conflict, not silently reuse a journal. PostgreSQL runtime-credential tests must prove these properties and races before exposure.

Founder/Super Admin eligibility, grants, non-employee identities and RLS need an independently reviewed forward migration and session/provisioning design. The current five-role HRMS policy is untouched. No generic existing role acquires Finance authority.

The existing expense `pay` action must eventually use one canonical Finance settlement service and derive payment status from allocations. Replacing it without the settlement bridge would break existing HRMS behavior, so it is explicitly unresolved and blocks Finance release.

## Access slice decision (2026-11-04)

Finance roles are derived from explicit tenant/entity memberships at authentication time, rather than added to the generic HR identity-binding role array. The active role remains the sole entry context. Live membership checks protect the selected entity; group scope does not remove RLS. A non-employee identity has a nullable employment link and an explicit display identity, with no HR self-service grants.

Initial access and recovery use separate maker/checker database connections, protected request evidence and membership-version snapshots. Grants are limited to current read capabilities. Future capability families require their own reviewed migration and new explicit assignments. Operator roles remain NOLOGIN until configured credentials are supplied. The full in-app checklist editor, templates, field/account scopes and human approval system remain separate work.

Migrations 071–077 and the existing session/CSRF/OIDC architecture implement this boundary. Independent review findings and concrete regression results are recorded in [finance-access.md](../acceptance-evidence/finance-access.md). No accounting policy or opening balances are approved by this access decision.

## Consequences

### Persistent master-data follow-up (2026-11-04)

The first persistent M2 slice adopts an explicit currency/precision, classified accounts and non-overlapping accounting periods. See [setup plan](../plans/finance-accounting-setup.md). `accounting.manage` is now grantable only with both read actions, through the existing independent operator/checker process; existing grants are unchanged. Immutable masters are an initial boundary, and reviewed correction/deactivation must precede journal release. PostgreSQL `btree_gist` exclusion protects periods under snapshot isolation. The event writer uses a fixed trigger-only definer without changing HR entity context. No balances, fiscal-year grouping, ledger posting or close behavior are claimed by master setup.

The first change is usable shared validation code with exact arithmetic, not a financial platform or ledger. It deliberately has no user-visible posting action. FX, tax, accounting policy, rounding adjustments, opening-balance acceptance and financial statements cannot be inferred from the validator. No real financial data is needed for its tests.

## Reviewed persistent ledger decision (2026-11-04)

Migrations 082-087 implement the next coherent M2 core. Storage deliberately uses unconstrained PostgreSQL numeric with explicit magnitude/scale checks, superseding the proposed NUMERIC(24,6): a constrained typmod rounds before a trigger can reject excess precision. Shared bigint money utilities now live in contracts; aggregate decimal strings have a separate larger reporting bound.

Fixed definer functions own mutations; runtime has scoped SELECT and function execution only. FORCE RLS and composite relationships retain tenant/entity boundaries. Live membership SHARE locks serialize revocation against master changes and journal mutations. Prepare/post/close share period locks; calendar adoption and ordered close use a scoped entity advisory lock. Posted snapshots, dimensions and lines are immutable; the sole editable transition is a different identity posting a draft. Source identity, normalized payload fingerprints and version checks prevent duplicate posting across retries. Audit/outbox contain identifiers, states and counts, never private evidence or amounts.

Trial rows, global totals and opening completeness use one SQL statement and one MVCC snapshot. Explicit zero openings have no monetary lines and still require independent posting. An accepted opening record/date cannot be replaced; corrections use separately reviewed adjustments on or after that date. Zero attestations have no monetary reversal. Inactive accounts require independent reactivation before reversal. Close is final, ordered, and blocks retroactive fiscal-year adoption behind closed periods. Identity separation cannot prove two OIDC subjects are different humans; operations owns that evidence.

Historical account baselines captured at migration 083 are labelled upgrade snapshots, not reconstructed history. Full fresh installations apply the entire migration chain before user activity. The earlier local experimental window before 083 has no fabricated name history. Bounded catalogues currently cap accounts at 1000, periods at 600 and adopted years at 100; exceeding a cap returns an explicit conflict rather than a partial catalogue. Journals cap at 1000 lines. Production scale and DDL lock rehearsal remain release gates. See [review evidence](../acceptance-evidence/finance-reviewed-ledger.md).

## Reviewed beneficiary profile core (2026-11-04)

The non-employee party register uses separate beneficiaries.read/manage capabilities and entity-scoped FORCE RLS. Forward migrations 088-092 preserve existing grants, add immutable proposal snapshots, and require a different live authorised identity for every create/change. Current profiles point to applied proposals; complete proposed snapshots remain private history. Rejection of stale proposals is allowed without changing a current profile; stale approval is denied. Replays bind actor, entity, version and exact content. The existing membership lock and id-only event emitter are reused without changing HR context. No destination banking, employee impersonation, verified status or payable status is accepted. This is part of M3, with document, banking, employee and payment controls still pending. [Operations](../runbooks/finance-beneficiaries.md).

## Private beneficiary evidence (2026-11-04)

Forward093/094 add version-bound file metadata and a private byte table with FORCE RLS. New document grants have independent read/upload/review scopes and do not require accounting access. Runtime has no content SELECT; a fixed audited download function holds the live membership lock and returns one attachment after authorisation/audit. Writes preserve immutable bytes/metadata and human review fields through own withdrawal. Function and trigger both guard independent acceptance against current beneficiary version and UTC expiry under compatible locks. Files never authorise payment; profile changes invalidate their displayed condition. Byte-derived types/size/hash and existing active-PDF checks are structural, not malware scanning. Storage quota/scanner/restore gates remain production work. Audit/outbox contain identifiers only; historical files remain authorised private reads.
