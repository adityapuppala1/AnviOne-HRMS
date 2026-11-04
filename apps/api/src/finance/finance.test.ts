import { describe, expect, it } from "vitest";
import { financeJournalDraftSchema } from "@anvi/contracts";
import { fromMinorUnits, toMinorUnits } from "./money";
import { validateJournal, type JournalContext } from "./journal";

const entityId = "10000000-0000-4000-8000-000000000001";
const periodId = "10000000-0000-4000-8000-000000000002";
const bankId = "10000000-0000-4000-8000-000000000003";
const capitalId = "10000000-0000-4000-8000-000000000004";
const tenantId = "10000000-0000-4000-8000-000000000005";
const otherId = "10000000-0000-4000-8000-000000000006";
const context = (): JournalContext => ({
  tenantId,
  entityId,
  currency: "INR",
  precision: 2,
  period: {
    id: periodId,
    tenantId,
    entityId,
    startsOn: "2026-04-01",
    endsOn: "2027-03-31",
    state: "open",
  },
  accounts: [bankId, capitalId].map((id) => ({
    id,
    tenantId,
    entityId,
    active: true,
    postable: true,
  })),
});
const draft = () => ({
  entityId,
  periodId,
  currency: "INR",
  postingDate: "2026-11-04",
  source: { type: "manual_journal" as const, id: otherId, version: 1 },
  lines: [
    { accountId: bankId, debit: "10000000", credit: "0" },
    { accountId: capitalId, debit: "0", credit: "10000000" },
  ],
});

describe("Finance exact money", () => {
  it("adds decimal fractions and amounts beyond JS safe integers exactly", () => {
    expect(toMinorUnits("0.1", 2) + toMinorUnits("0.2", 2)).toBe(30n);
    expect(toMinorUnits("999999999999999999.999999", 6)).toBe(
      999999999999999999999999n,
    );
    expect(fromMinorUnits(-123n, 2)).toBe("-1.23");
  });
  it.each([
    "-1",
    "+1",
    "01",
    "1e3",
    "NaN",
    "Infinity",
    "1,000",
    " 1",
    "1 ",
    "1\n",
    "1\r\n",
    ".5",
    "1.",
    "1000000000000000000",
    "0.0000001",
  ])("rejects non-canonical or out-of-range input %s", (value) => {
    expect(() => toMinorUnits(value, 2)).toThrow();
  });
  it("rejects numbers at the runtime boundary", () => {
    expect(() => toMinorUnits(0.1 as unknown as string, 2)).toThrow();
  });
  it("never rounds excess currency precision, including trailing zeroes", () => {
    expect(() => toMinorUnits("1.001", 2)).toThrow(/precision/);
    expect(() => toMinorUnits("1.000", 2)).toThrow(/precision/);
    expect(() => toMinorUnits("1.0", 0)).toThrow(/precision/);
    expect(toMinorUnits("1.001", 3)).toBe(1001n);
  });
  it.each([-1, 7, 1.5, NaN, Infinity])(
    "rejects invalid configured precision %s",
    (precision) => {
      expect(() => toMinorUnits("1", precision)).toThrow();
      expect(() => fromMinorUnits(1n, precision)).toThrow();
    },
  );
  it("round trips supported scales and boundary values", () => {
    for (let precision = 0; precision <= 6; precision++) {
      for (const value of [0n, 1n, 10n, 999999999999999999n]) {
        expect(toMinorUnits(fromMinorUnits(value, precision), precision)).toBe(
          value,
        );
      }
    }
  });
});

describe("Finance journal preflight (not database posting)", () => {
  it("normalizes a balanced crore funding entry without mutating the caller", () => {
    const input = draft();
    const result = validateJournal(input, context());
    expect(result.totalDebit).toBe("10000000.00");
    expect(result.totalCredit).toBe("10000000.00");
    expect(result.lines[0]?.credit).toBe("0.00");
    expect(input.lines[0]?.debit).toBe("10000000");
    expect(JSON.stringify(result)).toContain("10000000.00");
  });
  it("balances split decimal lines exactly", () => {
    const input = draft();
    input.lines = [
      { accountId: bankId, debit: "0.1", credit: "0" },
      { accountId: bankId, debit: "0.2", credit: "0" },
      { accountId: capitalId, debit: "0", credit: "0.3" },
    ];
    expect(validateJournal(input, context()).totalDebit).toBe("0.30");
  });
  it("rejects a one-minor-unit imbalance even at large magnitudes", () => {
    const input = draft();
    input.lines[0]!.debit = "999999999999999999.99";
    input.lines[1]!.credit = "999999999999999999.98";
    expect(() => validateJournal(input, context())).toThrow(/balance/);
  });
  it.each([
    ["0", "0"],
    ["1", "1"],
  ])("rejects invalid debit/credit sides %s/%s", (debit, credit) => {
    const input = draft();
    input.lines[0] = { accountId: bankId, debit, credit };
    expect(() => validateJournal(input, context())).toThrow(/positive side/);
  });
  it("rejects excess precision on balanced lines", () => {
    const input = draft();
    input.lines[0]!.debit = "1.001";
    input.lines[1]!.credit = "1.001";
    expect(() => validateJournal(input, context())).toThrow(/precision/);
  });
  it.each(["2026-04-01", "2027-03-31"])(
    "accepts period boundary %s",
    (postingDate) => {
      expect(
        validateJournal({ ...draft(), postingDate }, context()).postingDate,
      ).toBe(postingDate);
    },
  );
  it.each(["2026-03-31", "2027-04-01"])(
    "rejects outside period %s",
    (postingDate) => {
      expect(() =>
        validateJournal({ ...draft(), postingDate }, context()),
      ).toThrow(/period/);
    },
  );
  it("rejects a closed period", () => {
    const scope = context();
    scope.period.state = "closed";
    expect(() => validateJournal(draft(), scope)).toThrow(
      /open accounting period/,
    );
  });
  it.each(["entityId", "periodId"])("rejects mismatched %s", (key) => {
    expect(() =>
      validateJournal({ ...draft(), [key]: otherId }, context()),
    ).toThrow(/scope/);
  });
  it.each(["tenantId", "entityId"])(
    "rejects a period from another %s",
    (key) => {
      const scope = context();
      Object.assign(scope.period, { [key]: otherId });
      expect(() => validateJournal(draft(), scope)).toThrow(/scope/);
    },
  );
  it.each([
    { tenantId: otherId },
    { entityId: otherId },
    { active: false },
    { postable: false },
    { id: otherId },
  ])("rejects unavailable accounts: %j", (changes) => {
    const scope = context();
    scope.accounts = scope.accounts.map((account) => ({
      ...account,
      ...changes,
    }));
    expect(() => validateJournal(draft(), scope)).toThrow(/account/);
  });
  it("rejects mixed functional currency", () => {
    expect(() =>
      validateJournal({ ...draft(), currency: "USD" }, context()),
    ).toThrow(/functional currency/);
  });
  it("rejects whitespace in currency codes", () => {
    expect(
      financeJournalDraftSchema.safeParse({ ...draft(), currency: "INR\n" })
        .success,
    ).toBe(false);
  });
  it("rejects state mass assignment, invalid dates, numeric money and excessive line counts", () => {
    expect(
      financeJournalDraftSchema.safeParse({ ...draft(), status: "posted" })
        .success,
    ).toBe(false);
    expect(
      financeJournalDraftSchema.safeParse({
        ...draft(),
        postingDate: "2026-02-30",
      }).success,
    ).toBe(false);
    expect(
      financeJournalDraftSchema.safeParse({
        ...draft(),
        lines: [{ accountId: bankId, debit: 1, credit: 0 }, draft().lines[1]],
      }).success,
    ).toBe(false);
    expect(
      financeJournalDraftSchema.safeParse({
        ...draft(),
        lines: Array.from({ length: 1001 }, () => draft().lines[0]),
      }).success,
    ).toBe(false);
    expect(
      financeJournalDraftSchema.safeParse({ ...draft(), lines: [] }).success,
    ).toBe(false);
  });
});
