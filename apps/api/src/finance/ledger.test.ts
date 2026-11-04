import { describe, it, expect } from "vitest";
import {
  financeJournalPrepareSchema,
  financeAccessRequestSchema,
} from "@anvi/contracts";
const id = "71000000-0000-4000-8000-000000000010";
const opening = {
  entityId: id,
  periodId: id,
  currency: "INR",
  postingDate: "2026-01-01",
  source: { type: "opening_balance", id, version: 1 },
  evidenceReference: "reviewed evidence",
  zeroOpening: true,
  lines: [],
};
describe("journal request boundaries", () => {
  it("requires an explicit zero-opening attestation, never infers it from empty lines", () => {
    expect(financeJournalPrepareSchema.safeParse(opening).success).toBe(true);
    expect(
      financeJournalPrepareSchema.safeParse({ ...opening, zeroOpening: false })
        .success,
    ).toBe(false);
    expect(
      financeJournalPrepareSchema.safeParse({
        ...opening,
        source: { ...opening.source, type: "manual_journal" },
      }).success,
    ).toBe(false);
  });
  it("keeps monetary amounts as strings and refuses unknown authority fields", () => {
    const monetary = {
      ...opening,
      zeroOpening: false,
      lines: [
        { accountId: id, debit: "1.00", credit: "0" },
        { accountId: id, debit: "0", credit: "1.00" },
      ],
    };
    expect(financeJournalPrepareSchema.safeParse(monetary).success).toBe(true);
    expect(
      financeJournalPrepareSchema.safeParse({
        ...monetary,
        source: { ...monetary.source, type: "reversal" },
      }).success,
    ).toBe(false);
    expect(
      financeJournalPrepareSchema.safeParse({ ...monetary, preparedBy: id })
        .success,
    ).toBe(false);
    expect(
      financeJournalPrepareSchema.safeParse({
        ...monetary,
        lines: [{ accountId: id, debit: 1, credit: 0 }],
      }).success,
    ).toBe(false);
  });
  it("grants implemented journal actions only with explicit read dependencies", () => {
    const request = {
      requestId: id,
      tenantId: id,
      entityId: id,
      issuer: "urn:synthetic",
      subject: "synthetic",
      displayName: "Synthetic user",
      role: "founder",
      expiresAt: null,
      identityEvidence: "synthetic identity",
      approvalEvidence: "synthetic approval",
    };
    expect(
      financeAccessRequestSchema.safeParse({
        ...request,
        actions: ["workspace.read", "accounting.read", "journal.post"],
      }).success,
    ).toBe(true);
    expect(
      financeAccessRequestSchema.safeParse({
        ...request,
        actions: ["journal.post"],
      }).success,
    ).toBe(false);
    expect(
      financeAccessRequestSchema.safeParse({
        ...request,
        actions: ["workspace.read", "accounting.read", "access.manage"],
      }).success,
    ).toBe(false);
  });
});
