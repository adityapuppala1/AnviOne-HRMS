import { it, expect } from "vitest";
import {
  financeBeneficiaryProfileSchema,
  financeBeneficiaryProposalSchema,
  financeAccessRequestSchema,
  beneficiaryEligibility,
} from "@anvi/contracts";
export const profile = {
  type: "vendor",
  legalName: "Synthetic vendor",
  displayName: "Synthetic vendor",
  address: "",
  contactName: "",
  email: "",
  phone: "",
  taxReference: "",
  paymentTerms: "",
  validFrom: "2026-01-01",
  validUntil: null,
  active: true,
};
it("validates bounded non-employee profiles without bank destinations or forged verification", () => {
  expect(financeBeneficiaryProfileSchema.safeParse(profile).success).toBe(true);
  for (const extra of [
    { bankAccount: "123" },
    { verified: true },
    { type: "employee" },
    { validUntil: "2025-12-31" },
  ])
    expect(
      financeBeneficiaryProfileSchema.safeParse({ ...profile, ...extra })
        .success,
    ).toBe(false);
  expect(
    financeBeneficiaryProfileSchema.safeParse({ ...profile, email: "invalid" })
      .success,
  ).toBe(false);
});
it("requires a target version only for corrections", () => {
  const input = {
    requestId: crypto.randomUUID(),
    beneficiaryId: null,
    expectedVersion: null,
    profile,
    rationale: "Synthetic reason",
    evidenceReference: "Synthetic evidence",
  };
  expect(financeBeneficiaryProposalSchema.safeParse(input).success).toBe(true);
  expect(
    financeBeneficiaryProposalSchema.safeParse({
      ...input,
      beneficiaryId: crypto.randomUUID(),
    }).success,
  ).toBe(false);
});
it("makes beneficiary access explicit and dependent", () => {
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
    approvalEvidence: "Synthetic approval",
  };
  expect(
    financeAccessRequestSchema.safeParse({
      ...base,
      actions: [
        "workspace.read",
        "accounting.read",
        "beneficiaries.read",
        "beneficiaries.manage",
      ],
    }).success,
  ).toBe(true);
  expect(
    financeAccessRequestSchema.safeParse({
      ...base,
      actions: ["workspace.read", "accounting.read", "beneficiaries.manage"],
    }).success,
  ).toBe(false);
});

it("evaluates enabled profiles against explicit inclusive eligibility dates", () => {
  const value = {
    active: true,
    validFrom: "2026-01-01",
    validUntil: "2026-01-31",
  };
  expect(beneficiaryEligibility(value, "2025-12-31")).toBe("scheduled");
  expect(beneficiaryEligibility(value, "2026-01-01")).toBe("eligible");
  expect(beneficiaryEligibility(value, "2026-01-31")).toBe("eligible");
  expect(beneficiaryEligibility(value, "2026-02-01")).toBe("expired");
  expect(
    beneficiaryEligibility({ ...value, active: false }, "2026-01-01"),
  ).toBe("inactive");
});
