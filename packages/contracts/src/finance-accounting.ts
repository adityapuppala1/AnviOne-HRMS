import { z } from "zod";
import {
  financeAccountTypeSchema,
  financeCurrencySchema,
  financeCurrencyPrecisionSchema,
} from "./finance";

export const financeConfigInputSchema = z.strictObject({
  currency: financeCurrencySchema,
  precision: financeCurrencyPrecisionSchema,
});
export const financeAccountInputSchema = z.strictObject({
  code: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .regex(/^[A-Za-z0-9._-]+$/),
  name: z.string().trim().min(2).max(120),
  type: financeAccountTypeSchema,
  postable: z.boolean(),
});
export const financePeriodInputSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(80),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
  })
  .refine((v) => v.startsOn <= v.endsOn, "Period end must follow its start");
export const financeAccountingSchema = z.strictObject({
  entityId: z.uuid(),
  config: financeConfigInputSchema.nullable(),
  accounts: z.array(
    financeAccountInputSchema.extend({
      id: z.uuid(),
      active: z.boolean(),
      version: z.number().int().positive(),
    }),
  ),
  periods: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      startsOn: z.iso.date(),
      endsOn: z.iso.date(),
      state: z.enum(["open", "closed"]),
      version: z.number().int().positive(),
    }),
  ),
  openingBalances: z.enum(["pending_review", "reviewed"]),
});
