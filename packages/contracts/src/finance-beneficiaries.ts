import { z } from "zod";
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (value) =>
        !Array.from(value).some(
          (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
        ),
      "Control characters are not allowed",
    );
export const financeBeneficiaryProfileSchema = z
  .strictObject({
    type: z.enum(["vendor", "consultant", "other"]),
    legalName: text(200).min(2),
    displayName: text(120).min(2),
    address: text(1000),
    contactName: text(120),
    email: z.union([z.literal(""), z.email().max(254)]),
    phone: text(40),
    taxReference: text(120),
    paymentTerms: text(300),
    validFrom: z.iso.date(),
    validUntil: z.iso.date().nullable(),
    active: z.boolean(),
  })
  .refine(
    (p) => !p.validUntil || p.validUntil >= p.validFrom,
    "Eligibility end cannot precede its start",
  );
export const financeBeneficiaryProposalSchema = z
  .strictObject({
    requestId: z.uuid(),
    beneficiaryId: z.uuid().nullable(),
    expectedVersion: z.number().int().positive().nullable(),
    profile: financeBeneficiaryProfileSchema,
    rationale: text(500).min(3),
    evidenceReference: text(300).min(3),
  })
  .refine(
    (p) => (p.beneficiaryId === null) === (p.expectedVersion === null),
    "Existing parties require their current version",
  );
export const financeBeneficiaryDecisionSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
  approve: z.boolean(),
  evidenceReference: text(300).min(3),
});
export const financeBeneficiaryResultSchema = z.strictObject({
  id: z.uuid(),
  state: z.enum(["pending", "applied", "rejected"]),
  version: z.number().int().positive(),
});
export const financeBeneficiarySchema = z.strictObject({
  id: z.uuid(),
  profile: financeBeneficiaryProfileSchema,
  version: z.number().int().positive(),
  proposalId: z.uuid(),
});
export const financeBeneficiaryReviewSchema = z.strictObject({
  id: z.uuid(),
  beneficiaryId: z.uuid(),
  expectedVersion: z.number().int().positive().nullable(),
  profile: financeBeneficiaryProfileSchema,
  rationale: z.string(),
  evidenceReference: z.string(),
  proposedBy: z.uuid(),
  createdAt: z.iso.datetime(),
  state: z.enum(["pending", "applied", "rejected"]),
  version: z.number().int().positive(),
  reviewedBy: z.uuid().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  decisionReference: z.string().nullable(),
});
const pagination = {
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
};
export const financeBeneficiarySummarySchema = financeBeneficiarySchema.extend({
  profile: z.strictObject({
    displayName: z.string(),
    type: z.enum(["vendor", "consultant", "other"]),
    active: z.boolean(),
    validFrom: z.iso.date(),
    validUntil: z.iso.date().nullable(),
  }),
});
export function beneficiaryEligibility(
  profile: { active: boolean; validFrom: string; validUntil: string | null },
  asOf: string,
): "eligible" | "inactive" | "scheduled" | "expired" {
  if (!profile.active) return "inactive";
  if (profile.validFrom > asOf) return "scheduled";
  if (profile.validUntil && profile.validUntil < asOf) return "expired";
  return "eligible";
}
export const financeBeneficiaryListSchema = z.strictObject({
  items: z.array(financeBeneficiarySummarySchema),
  ...pagination,
});
export const financeBeneficiaryReviewsSchema = z.strictObject({
  items: z.array(financeBeneficiaryReviewSchema),
  ...pagination,
});
