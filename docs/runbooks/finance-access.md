# Finance access operations

This slice adds an authorised Finance setup workspace at `/finance`, not accounting posting or payment execution. Only active Founder/Super Admin memberships can enter it. Ordinary HRMS roles, including Platform admin, cannot grant access. AI remains off.

## Operator separation

Production uses two separately controlled database credentials: `anvione_finance_operator` prepares requests and `anvione_finance_reviewer` inspects/approves/rejects or revokes them. Neither connection can perform the other's grant step. Neither is granted to the application or worker. The private writer role cannot log in. Assign these credentials to distinct accountable people and keep their evidence references in controlled records. Separate DB connections establish technical separation; the application cannot prove that two credentials are held by different people.

Production credentials must be configured by database operations, use SCRAM authentication and certificate-validated TLS (`sslmode=verify-full`), and be distributed separately. Do not use `trust` authentication. Roles have no default password and remain `NOLOGIN` after migration unless an explicit corresponding password is configured for the migration runner. Local `pnpm setup:local` creates random separate credentials only for the guarded synthetic development database; `pnpm db:migrate` installs those credentials and enables the configured connections. This local convenience is not production provisioning. A production shell should load only the credential it needs.

The `pnpm finance:access` convenience command loads the local `.env`. For a production operator shell with separately supplied environment, run `pnpm exec tsx scripts/finance-access.ts` with the same input flags; this avoids loading development credentials. Do not put either operator credential in the application's production environment.

Verify the configured OIDC issuer and immutable subject with the identity owner. Email/name alone is not identity verification. `request.issuer` must match the production `OIDC_ISSUER`; normal OIDC sign-in still validates the configured issuer and required MFA context. Demo sign-in remains loopback/development only. No Finance login password is introduced.

## Prepare a request

Use `pnpm finance:access --help`. The command accepts private JSON on stdin or `--file PRIVATE_JSON_PATH`, bounded to 16 KiB. It validates only unless `--apply` is explicitly supplied. Dry-run checks input syntax only: it does not attest to database scope, identity verification or accounting review.

Example structure (replace all example IDs with verified target IDs):

```json
{
  "operation": "request",
  "request": {
    "requestId": "71000000-0000-4000-8000-000000000010",
    "tenantId": "71000000-0000-4000-8000-000000000011",
    "entityId": "71000000-0000-4000-8000-000000000012",
    "issuer": "https://identity.example.invalid/approved-tenant",
    "subject": "verified-immutable-subject",
    "displayName": "Approved identity display name",
    "role": "founder",
    "actions": ["workspace.read", "accounting.read"],
    "expiresAt": "2026-12-01T00:00:00Z",
    "identityEvidence": "controlled-identity-review-reference",
    "approvalEvidence": "controlled-finance-authorisation-reference"
  }
}
```

`workspace.read`, `accounting.read` and `accounting.manage` are currently grantable. Setup write access requires all three actions and a new independently reviewed request; existing read grants remain read-only. Other action names are reserved in the target contracts but rejected at the current request/database boundary. The later posting/payment/access-editor slices must deliberately introduce and review their capabilities. Use an expiry where policy requires it; null expiry is explicit non-expiring access, not a default grant to everyone.

With the maker credential loaded, run `pnpm finance:access --file PRIVATE_JSON_PATH` to validate, then `pnpm finance:access --file PRIVATE_JSON_PATH --apply` to create a pending request. Retain its request ID. Identical replay returns the same request; changed contents under the same ID conflict. A request alone does not grant access.

## Review independently

The reviewer obtains the evidence through the controlled source and loads only `FINANCE_REVIEWER_DATABASE_URL`. To inspect, use private JSON `{"operation":"inspect","requestId":"<request UUID>"}` and the same command with `--apply`. Inspect output contains private identity/evidence references; keep it out of generic logs, screenshots and tickets. Confirm entity, issuer/subject, role, action list, expiry and independent authorisation before deciding.

Approve using `{"operation":"review","requestId":"<request UUID>","approve":true}`. Use `false` to reject. The result returns membership ID and version. The process reuses an existing active identity in the same tenant; it refuses a conflicting/inactive identity. A legitimate non-employee Founder gets an identity binding with no employment or payroll record. Several Super Admin identities are supported.

Approvals bind to the membership version observed when the request was prepared. If access changed or was revoked, the old request fails and the maker must prepare a new reviewed request. Replaying a completed decision cannot create a second grant. Pre-snapshot pending requests from migrations 071/072 must be prepared again. Session role changes use the existing workspace switcher and rotate session tokens.

## Revoke and recover

Use `{"operation":"revoke","membershipId":"<membership UUID>","version":1,"requestId":"<new operation UUID>"}` with the current expected version. The reviewer connection can revoke immediately. Missing/stale versions fail. Revocation/expiry is checked by session resolution and Finance data access on every subsequent request; the portal also clears context caches on role switching and polls access while open. An already delivered response cannot be recalled from a screen without a new request.

The independent operator/checker path is the recovery path even when no usable Finance session remains. Restore the correct existing OIDC identity; never create another payroll employee or change a production demo login to recover access. Keep operator credentials separately recoverable. Renew via a new reviewed request against the latest version. Preserve old requests and audit records. Grant approval/update and revocation invalidate the affected Finance-role session tokens atomically; signing in again is required, and renewal cannot revive an old revoked token. Other active HRMS-role sessions are unaffected.

## Evidence and remaining work

Generic audit rows contain action and record IDs, not subjects, evidence text, amounts or bank details. Protected request records retain identity/authorisation references; the fixed DB actor IDs identify the operator/checker channels. Human accountability depends on the separately held credentials and referenced external records, and is not represented as a completed in-app human approval system.

This slice does not provide the planned checklist permission editor, templates, field policies, account scopes, delegated intake, reauthentication for bank changes or Finance accounting workflows. No actual opening balances are entered or approved. [Acceptance evidence](../acceptance-evidence/finance-access.md) records executed tests and review disposition.

## Reviewed ledger capabilities

Migrations 084�087 allow `workspace.read`, `accounting.read`, `accounting.manage`, `journal.prepare`, `journal.post`, and `period.close`. Every write capability requires both read actions. Existing memberships are unchanged: new actions require a fresh independently reviewed operator/checker request. Prepare and post can be assigned separately. A master reviewer currently shares `accounting.manage` with a proposer but must be a different identity. No generic HR role gains these capabilities. `access.manage` remains reserved and ungrantable here. [Ledger operations](finance-ledger.md) covers opening review, corrections and final close.

## Beneficiary profile capabilities

Migrations088-092 add beneficiaries.read and beneficiaries.manage to the explicit reviewed grant allowlist. Read requires workspace.read; manage requires workspace.read, accounting.read and beneficiaries.read. Existing memberships do not expand. Use a fresh operator/checker request and sign in again after access changes. Profile authority does not grant banking, document verification, payment execution or HR employee access. See [beneficiary operations](finance-beneficiaries.md).

## Supporting-document grants

Forward093/094 add documents.read, documents.upload and documents.review, requiring workspace.read, beneficiaries.read and documents.read. No accounting.read grant is needed for document-only readers. Upload permits own withdrawal, including after review; review permits independent accept/reject only. Existing grants are unchanged. Use the existing reviewed operator/checker process; see [evidence operations](finance-evidence.md).
