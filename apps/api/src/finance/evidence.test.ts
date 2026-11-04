import { it, expect } from "vitest";
import {
  financeEvidenceUploadSchema,
  financeEvidenceDecisionSchema,
  evidenceCondition,
  financeAccessRequestSchema,
} from "@anvi/contracts";
const input = {
  requestId: crypto.randomUUID(),
  beneficiaryVersion: 1,
  title: "Synthetic evidence",
  category: "tax_identity",
  issuedOn: "2026-01-01",
  expiresOn: "2026-12-31",
};
it("requires reviewed party versions and rejects unsupported verification and bank fields", () => {
  expect(financeEvidenceUploadSchema.safeParse(input).success).toBe(true);
  for (const changes of [
    { beneficiaryVersion: 0 },
    { verified: true },
    { category: "invoice" },
    { bankAccount: "123" },
    { expiresOn: "2025-01-01" },
  ])
    expect(
      financeEvidenceUploadSchema.safeParse({ ...input, ...changes }).success,
    ).toBe(false);
  expect(
    financeEvidenceDecisionSchema.safeParse({
      expectedVersion: 1,
      decision: "accept",
      evidenceReference: "Synthetic review",
    }).success,
  ).toBe(true);
});
it("distinguishes expiry and changed profiles from acceptance", () => {
  const item = {
    status: "accepted" as const,
    beneficiaryVersion: 1,
    expiresOn: "2026-01-31",
  };
  expect(evidenceCondition(item, 1, "2026-01-31")).toBe("accepted");
  expect(evidenceCondition(item, 1, "2026-02-01")).toBe("expired");
  expect(evidenceCondition(item, 2, "2026-01-01")).toBe("profile_changed");
});
it("does not turn beneficiary profile access into document access", () => {
  const base = {
    requestId: crypto.randomUUID(),
    tenantId: crypto.randomUUID(),
    entityId: crypto.randomUUID(),
    issuer: "urn:synthetic",
    subject: "synthetic",
    displayName: "Synthetic user",
    role: "founder",
    expiresAt: null,
    identityEvidence: "Synthetic evidence",
    approvalEvidence: "Synthetic evidence",
  };
  expect(
    financeAccessRequestSchema.safeParse({
      ...base,
      actions: [
        "workspace.read",
        "beneficiaries.read",
        "documents.read",
        "documents.upload",
      ],
    }).success,
  ).toBe(true);
  expect(
    financeAccessRequestSchema.safeParse({
      ...base,
      actions: ["workspace.read", "beneficiaries.read", "documents.upload"],
    }).success,
  ).toBe(false);
});
