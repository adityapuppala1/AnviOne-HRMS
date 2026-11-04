import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { scoped, type PoolClient } from "@anvi/database";
import type { Principal } from "@anvi/authz";
import type { PlatformStore } from "./platform.store";
import type { UploadedFile } from "./document.store";
import {
  MAX_DOCUMENT_BYTES,
  detectType,
  hasActivePdfContent,
  sanitizeFileName,
} from "./document.validation";
import {
  financeEvidenceResultSchema,
  financeEvidenceListSchema,
  type financeEvidenceUploadSchema,
  type financeEvidenceDecisionSchema,
  type financePageQuerySchema,
} from "@anvi/contracts";
import type { z } from "zod";
export class FinanceEvidenceStore {
  constructor(private readonly platform: PlatformStore) {}
  private async scope<T>(
    actor: Principal,
    entityId: string,
    action: string,
    work: (c: PoolClient) => Promise<T>,
    requestId?: string,
  ) {
    this.platform.require(actor, "finance.enter");
    try {
      return await scoped(this.platform.pool, actor, async (c) => {
        if (
          !(
            await c.query("SELECT finance_can($1,$2) AS allowed", [
              entityId,
              action,
            ])
          ).rows[0]?.allowed
        )
          throw new ForbiddenException("Document access unavailable.");
        if (requestId)
          await c.query("SELECT set_config('app.request_id',$1,true)", [
            requestId,
          ]);
        return work(c);
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "42501")
        throw new ForbiddenException(
          "Document access or independent review required.",
        );
      if (["40001", "23505", "40P01", "55P03"].includes(code ?? ""))
        throw new ConflictException(
          "Evidence or beneficiary changed; refresh before continuing.",
        );
      if (["22023", "23514", "23503", "23502"].includes(code ?? ""))
        throw new BadRequestException(
          "Check document metadata, dates and file.",
        );
      throw error;
    }
  }
  upload(
    actor: Principal,
    entityId: string,
    beneficiaryId: string,
    input: z.infer<typeof financeEvidenceUploadSchema>,
    file: UploadedFile | undefined,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "documents.upload",
      async (c) => {
        if (
          !file ||
          !Buffer.isBuffer(file.buffer) ||
          file.buffer.length === 0 ||
          file.buffer.length > MAX_DOCUMENT_BYTES ||
          file.size !== file.buffer.length
        )
          throw new BadRequestException("Choose one file up to 5 MiB.");
        const type = detectType(file.buffer);
        if (
          !type ||
          (type === "application/pdf" && hasActivePdfContent(file.buffer))
        )
          throw new BadRequestException(
            "Choose a PDF, PNG or JPEG without active PDF content.",
          );
        return financeEvidenceResultSchema.parse(
          (
            await c.query(
              "SELECT finance_upload_evidence($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS result",
              [
                input.requestId,
                entityId,
                beneficiaryId,
                input.beneficiaryVersion,
                input.title,
                input.category,
                input.issuedOn,
                input.expiresOn,
                sanitizeFileName(file.originalname, type),
                file.buffer,
              ],
            )
          ).rows[0].result,
        );
      },
      requestId,
    );
  }
  list(
    actor: Principal,
    entityId: string,
    beneficiaryId: string,
    q: z.infer<typeof financePageQuerySchema>,
  ) {
    return this.scope(actor, entityId, "documents.read", async (c) => {
      if (
        !(
          await c.query(
            "SELECT id FROM finance_beneficiary WHERE tenant_id=$1 AND entity_id=$2 AND id=$3",
            [actor.tenantId, entityId, beneficiaryId],
          )
        ).rowCount
      )
        throw new ForbiddenException("Beneficiary unavailable.");
      const row = (
        await c.query(
          `WITH visible AS(SELECT id,beneficiary_id AS "beneficiaryId",beneficiary_version AS "beneficiaryVersion",title,category,to_char(issued_on,'YYYY-MM-DD') AS "issuedOn",to_char(expires_on,'YYYY-MM-DD') AS "expiresOn",file_name AS "fileName",content_type AS "contentType",size_bytes AS "sizeBytes",status,version,uploaded_by AS "uploadedBy",to_char(uploaded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "uploadedAt",review_outcome AS "reviewOutcome",reviewed_by AS "reviewedBy",to_char(reviewed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "reviewedAt",review_reference AS "reviewReference",withdrawn_by AS "withdrawnBy",to_char(withdrawn_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "withdrawnAt",withdrawal_reference AS "withdrawalReference" FROM finance_evidence WHERE tenant_id=$1 AND entity_id=$2 AND beneficiary_id=$3) SELECT (SELECT count(*)::int FROM visible) AS total,coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."uploadedAt" DESC,r.id) FROM (SELECT * FROM visible ORDER BY "uploadedAt" DESC,id LIMIT $4 OFFSET $5) r),'[]'::jsonb) AS items`,
          [
            actor.tenantId,
            entityId,
            beneficiaryId,
            q.limit,
            (q.page - 1) * q.limit,
          ],
        )
      ).rows[0];
      return financeEvidenceListSchema.parse({ ...row, ...q });
    });
  }
  private async exists(
    c: PoolClient,
    actor: Principal,
    entityId: string,
    id: string,
  ) {
    if (
      !(
        await c.query(
          "SELECT id FROM finance_evidence WHERE tenant_id=$1 AND entity_id=$2 AND id=$3",
          [actor.tenantId, entityId, id],
        )
      ).rowCount
    )
      throw new ForbiddenException("Evidence unavailable.");
  }
  decide(
    actor: Principal,
    entityId: string,
    id: string,
    input: z.infer<typeof financeEvidenceDecisionSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      input.decision === "withdraw" ? "documents.upload" : "documents.review",
      async (c) => {
        await this.exists(c, actor, entityId, id);
        return financeEvidenceResultSchema.parse(
          (
            await c.query(
              "SELECT finance_decide_evidence($1,$2,$3,$4) AS result",
              [
                id,
                input.expectedVersion,
                input.decision,
                input.evidenceReference,
              ],
            )
          ).rows[0].result,
        );
      },
      requestId,
    );
  }
  download(actor: Principal, entityId: string, id: string, requestId: string) {
    return this.scope(
      actor,
      entityId,
      "documents.read",
      async (c) => {
        await this.exists(c, actor, entityId, id);
        const row = (
          await c.query<{
            bytes: Buffer;
            file_name: string;
            content_type: string;
          }>("SELECT * FROM finance_download_evidence($1)", [id])
        ).rows[0];
        if (!row) throw new ForbiddenException("Evidence unavailable.");
        return row;
      },
      requestId,
    );
  }
}
