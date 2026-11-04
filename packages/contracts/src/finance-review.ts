import { z } from "zod";

const text = z.string().trim().min(3).max(300);
export const financeAccountProposalSchema = z.strictObject({
  requestId: z.uuid(),
  accountId: z.uuid(),
  expectedVersion: z.number().int().positive(),
  name: z.string().trim().min(2).max(120),
  active: z.boolean(),
  rationale: z.string().trim().min(3).max(500),
  evidenceReference: text,
});
export const financeFiscalProposalSchema = z
  .strictObject({
    requestId: z.uuid(),
    name: z.string().trim().min(2).max(120),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    periodIds: z
      .array(z.uuid())
      .min(1)
      .max(60)
      .refine((ids) => new Set(ids).size === ids.length),
    rationale: z.string().trim().min(3).max(500),
    evidenceReference: text,
  })
  .refine((v) => v.startsOn <= v.endsOn, "Fiscal year dates must be in order");
export const financeMasterDecisionSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
  approve: z.boolean(),
  evidenceReference: text,
});
export const financePageQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const financeMasterResultSchema = z.strictObject({
  id: z.uuid(),
  state: z.enum(["pending", "applied", "rejected"]),
  version: z.number().int().positive(),
});
export const financeReviewListSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      kind: z.enum(["account", "fiscal_year"]),
      accountId: z.uuid().nullable(),
      accountVersion: z.number().int().positive().nullable(),
      accountCode: z.string().nullable(),
      name: z.string(),
      active: z.boolean().nullable(),
      startsOn: z.iso.date().nullable(),
      endsOn: z.iso.date().nullable(),
      periodIds: z.array(z.uuid()),
      rationale: z.string(),
      evidenceReference: z.string(),
      proposedBy: z.uuid(),
      createdAt: z.iso.datetime(),
      state: z.enum(["pending", "applied", "rejected"]),
      version: z.number().int().positive(),
      reviewedBy: z.uuid().nullable(),
      reviewedAt: z.iso.datetime().nullable(),
      decisionReference: z.string().nullable(),
    }),
  ),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
});
export const financeFiscalYearsSchema = z.array(
  z.strictObject({
    id: z.uuid(),
    name: z.string(),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    periodIds: z.array(z.uuid()),
    adoptedAt: z.iso.datetime(),
  }),
);
export const financeAccountHistorySchema = z.strictObject({
  items: z.array(
    z.strictObject({
      version: z.number().int().positive(),
      name: z.string(),
      active: z.boolean(),
      proposalId: z.uuid().nullable(),
      capturedAt: z.iso.datetime(),
      provenance: z.enum(["upgrade_snapshot", "created", "reviewed_change"]),
    }),
  ),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
});
