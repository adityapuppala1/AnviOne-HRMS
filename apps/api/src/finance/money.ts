import {
  financeAmountSchema,
  financeCurrencyPrecisionSchema,
} from "@anvi/contracts";

/** Exact minor units. Precision is trusted entity configuration, not client input. */
export function toMinorUnits(value: string, precision: number): bigint {
  financeCurrencyPrecisionSchema.parse(precision);
  const parsed = financeAmountSchema.parse(value);
  const [whole = "0", fraction = ""] = parsed.split(".");
  if (fraction.length > precision) {
    throw new RangeError("Amount exceeds configured currency precision");
  }
  return (
    BigInt(whole) * 10n ** BigInt(precision) +
    BigInt(fraction.padEnd(precision, "0") || "0")
  );
}

/** Totals may exceed one persisted amount; bigint totals remain exact. */
export function fromMinorUnits(value: bigint, precision: number): string {
  financeCurrencyPrecisionSchema.parse(precision);
  const negative = value < 0n;
  const digits = (negative ? -value : value)
    .toString()
    .padStart(precision + 1, "0");
  const result =
    precision === 0
      ? digits
      : `${digits.slice(0, -precision)}.${digits.slice(-precision)}`;
  return `${negative ? "-" : ""}${result}`;
}
