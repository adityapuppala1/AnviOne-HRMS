import { z } from "zod";

// Finance amounts use decimal strings. NUMERIC(24,6) permits 18 integer digits.
// Currency precision is configured separately; input is never silently rounded.
export const financeAmountSchema = z
  .string()
  .max(25)
  .regex(
    /^(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$/,
    "Use a non-negative decimal amount with at most 18 integer and 6 fractional digits",
  )
  .refine((value) => value === value.trim(), "Whitespace is not allowed");
export const financeCurrencySchema = z
  .string()
  .length(3)
  .regex(/^[A-Z]{3}$/);
export const financeCurrencyPrecisionSchema = z.number().int().min(0).max(6);
export const financeAccountTypeSchema = z.enum([
  "asset",
  "liability",
  "equity",
  "revenue",
  "expense",
]);

export const financeJournalLineSchema = z.strictObject({
  accountId: z.uuid(),
  debit: financeAmountSchema,
  credit: financeAmountSchema,
});

// First foundation: functional-currency journals only. FX posting needs its own
// reviewed rate and transaction-currency contract before it can be accepted.
export const financeJournalDraftSchema = z.strictObject({
  entityId: z.uuid(),
  periodId: z.uuid(),
  currency: financeCurrencySchema,
  postingDate: z.iso.date(),
  source: z.strictObject({
    type: z.enum(["manual_journal", "opening_balance"]),
    id: z.uuid(),
    version: z.number().int().positive(),
  }),
  lines: z.array(financeJournalLineSchema).min(2).max(1000),
});
export type FinanceJournalDraft = z.infer<typeof financeJournalDraftSchema>;

export const financeActionSchema = z.enum([
  "workspace.read",
  "accounting.read",
  "accounting.manage",
  "journal.prepare",
  "journal.post",
  "period.close",
  "beneficiaries.read",
  "beneficiaries.manage",
  "documents.read",
  "documents.upload",
  "documents.review",
  "access.manage",
]);
export const financeWorkspaceSchema = z.strictObject({
  cutoverApproach: z.literal("reviewed_opening_balances"),
  entities: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      actions: z.array(financeActionSchema),
      version: z.number().int().positive(),
      expiresAt: z.iso.datetime().nullable(),
    }),
  ),
});
export const financeReadinessSchema = z.strictObject({
  entityId: z.uuid(),
  access: z.literal("verified"),
  cutoverApproach: z.literal("reviewed_opening_balances"),
  accounting: z.enum(["not_configured", "masters_configured", "not_permitted"]),
});
export const financeAccessRequestSchema = z.strictObject({
  requestId: z.uuid(),
  tenantId: z.uuid(),
  entityId: z.uuid(),
  issuer: z.string().min(3).max(500),
  subject: z.string().min(1).max(255),
  displayName: z.string().trim().min(2).max(120),
  role: z.enum(["founder", "super_admin"]),
  actions: z
    .array(
      z.enum([
        "workspace.read",
        "accounting.read",
        "accounting.manage",
        "journal.prepare",
        "journal.post",
        "period.close",
        "beneficiaries.read",
        "beneficiaries.manage",
        "documents.read",
        "documents.upload",
        "documents.review",
      ]),
    )
    .min(1)
    .max(11)
    .refine(
      (actions) =>
        !actions.some((action) =>
          [
            "accounting.manage",
            "journal.prepare",
            "journal.post",
            "period.close",
          ].includes(action),
        ) ||
        (actions.includes("workspace.read") &&
          actions.includes("accounting.read")),
      "Accounting setup requires workspace and accounting read access",
    )
    .refine(
      (actions) =>
        !actions.includes("beneficiaries.read") ||
        actions.includes("workspace.read"),
      "Beneficiary read requires workspace access",
    )
    .refine(
      (actions) =>
        !actions.includes("beneficiaries.manage") ||
        (actions.includes("workspace.read") &&
          actions.includes("accounting.read") &&
          actions.includes("beneficiaries.read")),
      "Beneficiary management requires explicit read access",
    )
    .refine(
      (actions) =>
        !actions.some((a) => a.startsWith("documents.")) ||
        (actions.includes("workspace.read") &&
          actions.includes("beneficiaries.read") &&
          actions.includes("documents.read")),
      "Document actions require explicit profile and document read access",
    ),
  expiresAt: z.iso.datetime().nullable(),
  identityEvidence: z.string().trim().min(3).max(300),
  approvalEvidence: z.string().trim().min(3).max(300),
});
