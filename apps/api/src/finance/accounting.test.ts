import { describe, it, expect } from "vitest";
import {
  financeConfigInputSchema,
  financeAccountInputSchema,
  financePeriodInputSchema,
} from "@anvi/contracts";

describe("explicit accounting setup", () => {
  it("requires an explicit currency and precision without defaults", () => {
    expect(
      financeConfigInputSchema.safeParse({ currency: "INR" }).success,
    ).toBe(false);
    expect(
      financeConfigInputSchema.parse({ currency: "INR", precision: 2 }),
    ).toEqual({ currency: "INR", precision: 2 });
    expect(
      financeConfigInputSchema.safeParse({ currency: "inr", precision: 2 })
        .success,
    ).toBe(false);
  });
  it("rejects reversed period dates and unknown configuration fields", () => {
    expect(
      financePeriodInputSchema.safeParse({
        name: "Transition",
        startsOn: "2026-04-01",
        endsOn: "2026-03-31",
      }).success,
    ).toBe(false);
    expect(
      financeConfigInputSchema.safeParse({
        currency: "INR",
        precision: 2,
        country: "IN",
      }).success,
    ).toBe(false);
  });
  it("accepts explicit classification and rejects ambiguous account codes", () => {
    expect(
      financeAccountInputSchema.safeParse({
        code: "1000",
        name: "Bank",
        type: "asset",
        postable: true,
      }).success,
    ).toBe(true);
    expect(
      financeAccountInputSchema.safeParse({
        code: "1000 2000",
        name: "Bank",
        type: "asset",
        postable: true,
      }).success,
    ).toBe(false);
  });
});
