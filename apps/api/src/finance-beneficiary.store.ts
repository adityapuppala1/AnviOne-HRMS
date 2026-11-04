import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { scoped, type PoolClient } from "@anvi/database";
import type { Principal } from "@anvi/authz";
import {
  financeBeneficiarySchema,
  financeBeneficiaryListSchema,
  financeBeneficiaryReviewsSchema,
  financeBeneficiaryResultSchema,
  financeBeneficiaryProposalSchema,
  financeBeneficiaryDecisionSchema,
  financePageQuerySchema,
} from "@anvi/contracts";
import type { z } from "zod";
import type { PlatformStore } from "./platform.store";
export class FinanceBeneficiaryStore {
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
          throw new ForbiddenException("Beneficiary access unavailable.");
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
          "Independent beneficiary authorisation required.",
        );
      if (["23505", "40001", "40P01", "55P03"].includes(code ?? ""))
        throw new ConflictException(
          "Beneficiary record changed; refresh before continuing.",
        );
      if (["22023", "23514", "23503", "23502"].includes(code ?? ""))
        throw new BadRequestException(
          "Check the beneficiary profile, version and evidence.",
        );
      throw error;
    }
  }
  list(
    actor: Principal,
    entityId: string,
    q: z.infer<typeof financePageQuerySchema>,
  ) {
    return this.scope(actor, entityId, "beneficiaries.read", async (c) => {
      const result = (
        await c.query(
          `WITH visible AS (SELECT id,jsonb_build_object('displayName',profile->'displayName','type',profile->'type','active',profile->'active','validFrom',profile->'validFrom','validUntil',profile->'validUntil') AS profile,version,proposal_id AS "proposalId" FROM finance_beneficiary WHERE tenant_id=$1 AND entity_id=$2) SELECT (SELECT count(*)::int FROM visible) AS total,coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM (SELECT * FROM visible ORDER BY id LIMIT $3 OFFSET $4) r),'[]'::jsonb) AS items`,
          [actor.tenantId, entityId, q.limit, (q.page - 1) * q.limit],
        )
      ).rows[0];
      return financeBeneficiaryListSchema.parse({ ...result, ...q });
    });
  }
  detail(actor: Principal, entityId: string, id: string) {
    return this.scope(actor, entityId, "beneficiaries.read", async (c) => {
      const row = (
        await c.query(
          'SELECT id,profile,version,proposal_id AS "proposalId" FROM finance_beneficiary WHERE tenant_id=$1 AND entity_id=$2 AND id=$3',
          [actor.tenantId, entityId, id],
        )
      ).rows[0];
      if (!row) throw new ForbiddenException("Beneficiary unavailable.");
      return financeBeneficiarySchema.parse(row);
    });
  }
  reviews(
    actor: Principal,
    entityId: string,
    q: z.infer<typeof financePageQuerySchema>,
    beneficiaryId?: string,
  ) {
    return this.scope(actor, entityId, "beneficiaries.read", async (c) => {
      const row = (
        await c.query(
          `WITH visible AS (SELECT id,beneficiary_id AS "beneficiaryId",expected_version AS "expectedVersion",profile,rationale,evidence_reference AS "evidenceReference",proposed_by AS "proposedBy",created_at AS "createdAt",state,version,reviewed_by AS "reviewedBy",reviewed_at AS "reviewedAt",decision_reference AS "decisionReference" FROM finance_beneficiary_proposal WHERE tenant_id=$1 AND entity_id=$2 AND ($5::uuid IS NULL OR beneficiary_id=$5)) SELECT (SELECT count(*)::int FROM visible) AS total,coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."createdAt" DESC,r.id) FROM (SELECT * FROM visible ORDER BY "createdAt" DESC,id LIMIT $3 OFFSET $4) r),'[]'::jsonb) AS items`,
          [
            actor.tenantId,
            entityId,
            q.limit,
            (q.page - 1) * q.limit,
            beneficiaryId ?? null,
          ],
        )
      ).rows[0];
      return financeBeneficiaryReviewsSchema.parse({
        ...row,
        ...q,
        items: row.items.map((r: Record<string, unknown>) => ({
          ...r,
          createdAt: new Date(String(r.createdAt)).toISOString(),
          reviewedAt: r.reviewedAt
            ? new Date(String(r.reviewedAt)).toISOString()
            : null,
        })),
      });
    });
  }
  propose(
    actor: Principal,
    entityId: string,
    input: z.infer<typeof financeBeneficiaryProposalSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "beneficiaries.manage",
      async (c) =>
        financeBeneficiaryResultSchema.parse(
          (
            await c.query(
              "SELECT finance_propose_beneficiary($1,$2,$3,$4,$5,$6,$7) AS result",
              [
                input.requestId,
                entityId,
                input.beneficiaryId,
                input.expectedVersion,
                input.profile,
                input.rationale,
                input.evidenceReference,
              ],
            )
          ).rows[0].result,
        ),
      requestId,
    );
  }
  decide(
    actor: Principal,
    entityId: string,
    id: string,
    input: z.infer<typeof financeBeneficiaryDecisionSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "beneficiaries.manage",
      async (c) => {
        if (
          !(
            await c.query(
              "SELECT id FROM finance_beneficiary_proposal WHERE tenant_id=$1 AND entity_id=$2 AND id=$3",
              [actor.tenantId, entityId, id],
            )
          ).rowCount
        )
          throw new ForbiddenException("Beneficiary proposal unavailable.");
        return financeBeneficiaryResultSchema.parse(
          (
            await c.query(
              "SELECT finance_review_beneficiary($1,$2,$3,$4) AS result",
              [
                id,
                input.expectedVersion,
                input.approve,
                input.evidenceReference,
              ],
            )
          ).rows[0].result,
        );
      },
      requestId,
    );
  }
}
