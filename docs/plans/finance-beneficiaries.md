# Reviewed beneficiary profiles

Authority: Finance V3 section7 and M3; user authorised continued implementation of pending tasks. Extend the existing Finance workspace, reviewed operator/checker access, private writer and live RLS pattern.

Deliver an entity-scoped, separately authorised register for vendor, consultant and other approved non-employee parties. Capture legal/display name, address/contact, tax reference, payment terms and effective eligibility dates. Proposed creates and changes require another authorised identity, expected versions, private evidence and append-only decision history. No automatic duplicate merges. Stable party IDs survive changes. Bank destination verification, employee/employment mapping, file evidence and payment approvals are separate dependent work; records must visibly state they are not payment-ready or bank-verified.

1. Write failing strict-contract and live DB tests. Add explicit beneficiaries.read/manage actions through a forward-only migration; no existing membership gains access. Require workspace.read for read, both reads for manage. Implement fixed prepare/review functions, FORCE RLS, private immutable proposals and id-only events. Prove replay, stale/self decisions, cross-scope and revoked access denial.
2. Add bounded list/detail/review API, generated contracts and shared-component portal register, proposals and independent review. No raw IDs or JSON entry. All UI copy comes from catalogues; errors use catalogue messages.
3. Run checks and the full suites once, then focused fixes; never overlap browser and integration rate-counter resets. Obtain independent Opus security/migration review and fix important findings forward-only. Update requirements, handoff, tracker, runbook and screenshots. Commit this coherent slice; preserve the two original shift screenshots and do not push/deploy.

Security: no banking fields accepted; employees cannot be fabricated as generic parties. Runtime has no raw table mutation rights. Financial profile evidence stays out of generic audit/outbox. Profile review establishes the recorded party profile only, not identity/tax/document verification. Recovery is a separately reviewed new proposal, never history rewriting. Production fiscal policy, payment verification and cutover remain external release gates.

## Execution complete

Tasks 1-3 complete on 2026-11-04. Forward migrations 088-092 applied; no applied migration edited. 118 unit / 402 full integration pass. Full browser 55/56 followed by final expenses+beneficiary 2/2 closure; four viewport/theme axe and minimum-value-width probes pass. Format/lint/types/build/OpenAPI drift pass. Fresh reviewer and Opus findings closed. [Precise evidence](../acceptance-evidence/finance-beneficiaries.md). This completes the reviewed profile core, not full M3/V3. Remaining banking/document/employee/request controls stay recorded as pending. Commit subject: feat(finance): add reviewed beneficiary profiles.
