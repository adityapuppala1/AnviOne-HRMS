import { z } from "zod";
import {
  financeCurrencySchema,
  financeCurrencyPrecisionSchema,
  financeJournalDraftSchema,
  financeJournalLineSchema,
  financeAccountTypeSchema,
} from "./finance";
import { financePageQuerySchema } from "./finance-review";

// Report totals may exceed an individual persisted line's 18 integer digits.
export const financeTotalSchema = z
  .string()
  .max(67)
  .regex(/^(0|[1-9][0-9]{0,59})(\.[0-9]{1,6})?$/);
export const financeJournalPrepareSchema = financeJournalDraftSchema
  .omit({ lines: true })
  .extend({
    lines: z.array(financeJournalLineSchema).max(1000),
    zeroOpening: z.boolean().default(false),
    evidenceReference: z.string().trim().min(3).max(300),
  })
  .refine(
    (v) =>
      v.zeroOpening
        ? v.source.type === "opening_balance" && v.lines.length === 0
        : v.lines.length >= 2,
    "Monetary journals need two lines; zero openings require an explicit attestation",
  );
export const financeJournalDecisionSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
  evidenceReference: z.string().trim().min(3).max(300),
});
export const financeJournalReverseSchema = z.strictObject({
  periodId: z.uuid(),
  postingDate: z.iso.date(),
  evidenceReference: z.string().trim().min(3).max(300),
});
export const financeJournalResultSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(["draft", "posted", "withdrawn"]),
  version: z.number().int().positive(),
});
export const financePeriodResultSchema = z.strictObject({
  id: z.uuid(),
  state: z.literal("closed"),
  version: z.number().int().positive(),
});
export const financeJournalQuerySchema = financePageQuerySchema.extend({
  status: z.enum(["all", "draft", "posted", "withdrawn"]).default("all"),
});
export const financeJournalSummarySchema = z.strictObject({
  id: z.uuid(),
  entityId: z.uuid(),
  periodId: z.uuid(),
  periodName: z.string(),
  currency: financeCurrencySchema,
  postingDate: z.iso.date(),
  source: z.strictObject({
    type: z.enum(["manual_journal", "opening_balance", "reversal"]),
    id: z.uuid(),
    version: z.number().int().positive(),
  }),
  zeroOpening: z.boolean(),
  reversalOf: z.uuid().nullable(),
  status: z.enum(["draft", "posted", "withdrawn"]),
  version: z.number().int().positive(),
  preparedBy: z.uuid(),
  preparedAt: z.iso.datetime(),
  postedBy: z.uuid().nullable(),
  postedAt: z.iso.datetime().nullable(),
  withdrawnBy: z.uuid().nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
  evidenceReference: z.string(),
  decisionReference: z.string().nullable(),
  lineCount: z.number().int().nonnegative(),
  totalDebit: financeTotalSchema,
  totalCredit: financeTotalSchema,
  canPost: z.boolean(),
  canWithdraw: z.boolean(),
  canReverse: z.boolean(),
});
export const financeJournalSchema = financeJournalSummarySchema.extend({
  lines: z
    .array(
      z.strictObject({
        position: z.number().int().positive(),
        accountId: z.uuid(),
        accountCode: z.string(),
        accountName: z.string(),
        accountVersion: z.number().int().positive(),
        debit: financeTotalSchema,
        credit: financeTotalSchema,
      }),
    )
    .max(1000),
});
export const financeJournalListSchema = z.strictObject({
  items: z.array(financeJournalSummarySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
});
export const financeTrialBalanceQuerySchema = financePageQuerySchema.extend({
  asOf: z.iso.date(),
});
export const financeTrialBalanceSchema = z.strictObject({
  entityId: z.uuid(),
  currency: financeCurrencySchema,
  precision: financeCurrencyPrecisionSchema,
  asOf: z.iso.date(),
  openingBalances: z.enum(["pending_review", "reviewed"]),
  openingDate: z.iso.date().nullable(),
  balanced: z.boolean(),
  totalDebit: financeTotalSchema,
  totalCredit: financeTotalSchema,
  debitBalance: financeTotalSchema,
  creditBalance: financeTotalSchema,
  items: z.array(
    z.strictObject({
      accountId: z.uuid(),
      code: z.string(),
      name: z.string(),
      type: financeAccountTypeSchema,
      debit: financeTotalSchema,
      credit: financeTotalSchema,
      debitBalance: financeTotalSchema,
      creditBalance: financeTotalSchema,
    }),
  ),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
});
