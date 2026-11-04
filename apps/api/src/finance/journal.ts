import { financeJournalDraftSchema } from "@anvi/contracts";
import { fromMinorUnits, toMinorUnits } from "./money";

export interface JournalContext {
  tenantId: string;
  entityId: string;
  currency: string;
  precision: number;
  period: {
    id: string;
    tenantId: string;
    entityId: string;
    startsOn: string;
    endsOn: string;
    state: "open" | "closed";
  };
  accounts: readonly {
    id: string;
    tenantId: string;
    entityId: string;
    active: boolean;
    postable: boolean;
  }[];
}

/**
 * Pure preflight only, not authority to post. The future posting transaction must
 * load this context through scoped reads, lock the period, and enforce balances,
 * immutable journals and source uniqueness in PostgreSQL as well.
 */
export function validateJournal(input: unknown, context: JournalContext) {
  const draft = financeJournalDraftSchema.parse(input);
  const { period } = context;
  if (
    draft.entityId !== context.entityId ||
    period.tenantId !== context.tenantId ||
    period.entityId !== context.entityId ||
    draft.periodId !== period.id
  ) {
    throw new Error("Journal scope does not match accounting context");
  }
  if (draft.currency !== context.currency) {
    throw new Error("Journal must use the entity functional currency");
  }
  if (
    period.state !== "open" ||
    draft.postingDate < period.startsOn ||
    draft.postingDate > period.endsOn
  ) {
    throw new Error("Journal date must belong to an open accounting period");
  }
  const accounts = new Map(
    context.accounts.map((account) => [account.id, account]),
  );
  let debits = 0n;
  let credits = 0n;
  const lines = draft.lines.map((line) => {
    const account = accounts.get(line.accountId);
    if (
      !account ||
      account.tenantId !== context.tenantId ||
      account.entityId !== context.entityId ||
      !account.active ||
      !account.postable
    ) {
      throw new Error("Journal account is not available for posting");
    }
    const debit = toMinorUnits(line.debit, context.precision);
    const credit = toMinorUnits(line.credit, context.precision);
    if (debit > 0n === credit > 0n) {
      throw new Error("Each journal line must have exactly one positive side");
    }
    debits += debit;
    credits += credit;
    return {
      ...line,
      debit: fromMinorUnits(debit, context.precision),
      credit: fromMinorUnits(credit, context.precision),
    };
  });
  if (debits !== credits)
    throw new Error("Journal debits and credits must balance");
  return {
    ...draft,
    lines,
    totalDebit: fromMinorUnits(debits, context.precision),
    totalCredit: fromMinorUnits(credits, context.precision),
  };
}
