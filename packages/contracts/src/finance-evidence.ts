import { z } from "zod";
export const financeEvidenceUploadSchema = z
  .strictObject({
    requestId: z.uuid(),
    beneficiaryVersion: z.number().int().positive(),
    title: z.string().trim().min(2).max(160),
    category: z.enum(["tax_identity", "contract"]),
    issuedOn: z.iso.date().nullable(),
    expiresOn: z.iso.date().nullable(),
  })
  .refine(
    (v) => !v.issuedOn || !v.expiresOn || v.expiresOn >= v.issuedOn,
    "Expiry must not precede issue date",
  );
export const financeEvidenceDecisionSchema = z.strictObject({
  expectedVersion: z.number().int().positive(),
  decision: z.enum(["accept", "reject", "withdraw"]),
  evidenceReference: z.string().trim().min(3).max(300),
});
export const financeEvidenceResultSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(["pending", "accepted", "rejected", "withdrawn"]),
  version: z.number().int().positive(),
});
export const financeEvidenceSchema = financeEvidenceResultSchema.extend({
  beneficiaryId: z.uuid(),
  beneficiaryVersion: z.number().int().positive(),
  title: z.string(),
  category: z.enum(["tax_identity", "contract"]),
  issuedOn: z.iso.date().nullable(),
  expiresOn: z.iso.date().nullable(),
  fileName: z.string(),
  contentType: z.enum(["application/pdf", "image/png", "image/jpeg"]),
  sizeBytes: z.number().int().positive().max(5242880),
  uploadedBy: z.uuid(),
  uploadedAt: z.iso.datetime(),
  reviewOutcome: z.enum(["accepted", "rejected"]).nullable(),
  reviewedBy: z.uuid().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  reviewReference: z.string().nullable(),
  withdrawnBy: z.uuid().nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
  withdrawalReference: z.string().nullable(),
});
export const financeEvidenceListSchema = z.strictObject({
  items: z.array(financeEvidenceSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
});
export function evidenceCondition(
  item: {
    status: "pending" | "accepted" | "rejected" | "withdrawn";
    beneficiaryVersion: number;
    expiresOn: string | null;
  },
  currentVersion: number,
  asOf: string,
) {
  if (item.status !== "accepted") return item.status;
  if (item.beneficiaryVersion !== currentVersion) return "profile_changed";
  if (item.expiresOn && item.expiresOn < asOf) return "expired";
  return "accepted";
}
