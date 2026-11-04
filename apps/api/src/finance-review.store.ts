import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { scoped, type PoolClient } from "@anvi/database";
import type { Principal } from "@anvi/authz";
import type { z } from "zod";
import {
  financeAccountProposalSchema,
  financeFiscalProposalSchema,
  financeMasterDecisionSchema,
  financeMasterResultSchema,
  financePageQuerySchema,
  financeReviewListSchema,
  financeFiscalYearsSchema,
  financeAccountHistorySchema,
} from "@anvi/contracts";
import type { PlatformStore } from "./platform.store";

export class FinanceReviewStore {
  constructor(private readonly platform: PlatformStore) {}
  private async scope<T>(
    actor: Principal,
    entityId: string,
    action: string,
    work: (client: PoolClient) => Promise<T>,
    requestId?: string,
  ) {
    this.platform.require(actor, "finance.enter");
    try {
      return await scoped(this.platform.pool, actor, async (client) => {
        const allowed = await client.query(
          "SELECT finance_can($1,$2) AS allowed",
          [entityId, action],
        );
        if (!allowed.rows[0]?.allowed)
          throw new ForbiddenException(
            "Finance access is not available for this action.",
          );
        if (requestId)
          await client.query("SELECT set_config('app.request_id',$1,true)", [
            requestId,
          ]);
        return work(client);
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "42501")
        throw new ForbiddenException(
          "An authorised independent Finance reviewer is required.",
        );
      if (["23505", "23P01", "40001", "40P01", "55P03"].includes(code ?? ""))
        throw new ConflictException(
          "This record changed or overlaps an adopted calendar. Refresh before continuing.",
        );
      if (["22023", "23514", "23503", "23502"].includes(code ?? ""))
        throw new BadRequestException(
          "Check the account version, evidence and complete fiscal-period coverage.",
        );
      throw error;
    }
  }
  proposeAccount(
    actor: Principal,
    entityId: string,
    input: z.infer<typeof financeAccountProposalSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "accounting.manage",
      async (c) =>
        financeMasterResultSchema.parse(
          (
            await c.query(
              "SELECT finance_propose_master($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS result",
              [
                input.requestId,
                entityId,
                "account",
                input.accountId,
                input.expectedVersion,
                input.name,
                input.active,
                null,
                null,
                [],
                input.rationale,
                input.evidenceReference,
              ],
            )
          ).rows[0].result,
        ),
      requestId,
    );
  }
  proposeFiscal(
    actor: Principal,
    entityId: string,
    input: z.infer<typeof financeFiscalProposalSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "accounting.manage",
      async (c) =>
        financeMasterResultSchema.parse(
          (
            await c.query(
              "SELECT finance_propose_master($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS result",
              [
                input.requestId,
                entityId,
                "fiscal_year",
                null,
                null,
                input.name,
                null,
                input.startsOn,
                input.endsOn,
                input.periodIds,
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
    input: z.infer<typeof financeMasterDecisionSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "accounting.manage",
      async (c) => {
        const record = await c.query(
          "SELECT id FROM finance_master_proposal WHERE tenant_id=$1 AND entity_id=$2 AND id=$3",
          [actor.tenantId, entityId, id],
        );
        if (!record.rows.length)
          throw new ForbiddenException("Finance proposal is unavailable.");
        return financeMasterResultSchema.parse(
          (
            await c.query(
              "SELECT finance_review_master($1,$2,$3,$4) AS result",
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
  list(
    actor: Principal,
    entityId: string,
    query: z.infer<typeof financePageQuerySchema>,
  ) {
    return this.scope(actor, entityId, "accounting.read", async (c) => {
      const args = [
        actor.tenantId,
        entityId,
        query.limit,
        (query.page - 1) * query.limit,
      ];
      const total = (
        await c.query(
          "SELECT count(*)::int AS total FROM finance_master_proposal WHERE tenant_id=$1 AND entity_id=$2",
          args.slice(0, 2),
        )
      ).rows[0].total;
      const { rows } = await c.query(
        `SELECT p.id,p.kind,p.account_id AS "accountId",p.account_version AS "accountVersion",a.code AS "accountCode",p.name,p.active,
        to_char(p.starts_on,'YYYY-MM-DD') AS "startsOn",to_char(p.ends_on,'YYYY-MM-DD') AS "endsOn",
        ARRAY(SELECT period_id FROM finance_proposal_period WHERE tenant_id=p.tenant_id AND entity_id=p.entity_id AND proposal_id=p.id ORDER BY period_id) AS "periodIds",p.rationale,p.evidence_reference AS "evidenceReference",
        p.proposed_by AS "proposedBy",p.created_at AS "createdAt",p.state,p.version,p.reviewed_by AS "reviewedBy",p.reviewed_at AS "reviewedAt",p.decision_reference AS "decisionReference"
        FROM finance_master_proposal p LEFT JOIN finance_account a ON a.tenant_id=p.tenant_id AND a.entity_id=p.entity_id AND a.id=p.account_id
        WHERE p.tenant_id=$1 AND p.entity_id=$2 ORDER BY p.created_at DESC,p.id LIMIT $3 OFFSET $4`,
        args,
      );
      return financeReviewListSchema.parse({
        items: rows.map((r) => ({
          ...r,
          createdAt: r.createdAt.toISOString(),
          reviewedAt: r.reviewedAt?.toISOString() ?? null,
        })),
        total,
        page: query.page,
        limit: query.limit,
      });
    });
  }
  fiscalYears(actor: Principal, entityId: string) {
    return this.scope(actor, entityId, "accounting.read", async (c) => {
      const { rows } = await c.query(
        `SELECT f.id,f.name,to_char(f.starts_on,'YYYY-MM-DD') AS "startsOn",to_char(f.ends_on,'YYYY-MM-DD') AS "endsOn",f.adopted_at AS "adoptedAt",
        ARRAY(SELECT period_id FROM finance_fiscal_period WHERE tenant_id=f.tenant_id AND entity_id=f.entity_id AND fiscal_year_id=f.id ORDER BY period_id) AS "periodIds"
        FROM finance_fiscal_year f WHERE f.tenant_id=$1 AND f.entity_id=$2 ORDER BY f.starts_on DESC LIMIT 101`,
        [actor.tenantId, entityId],
      );
      if (rows.length > 100)
        throw new ConflictException(
          "Fiscal calendar list requires a narrower range.",
        );
      return financeFiscalYearsSchema.parse(
        rows.map((r) => ({ ...r, adoptedAt: r.adoptedAt.toISOString() })),
      );
    });
  }
  history(
    actor: Principal,
    entityId: string,
    accountId: string,
    query: z.infer<typeof financePageQuerySchema>,
  ) {
    return this.scope(actor, entityId, "accounting.read", async (c) => {
      const args = [actor.tenantId, entityId, accountId];
      const total = (
        await c.query(
          "SELECT count(*)::int AS total FROM finance_account_revision WHERE tenant_id=$1 AND entity_id=$2 AND account_id=$3",
          args,
        )
      ).rows[0].total;
      const { rows } = await c.query(
        'SELECT version,name,active,proposal_id AS "proposalId",captured_at AS "capturedAt",provenance FROM finance_account_revision WHERE tenant_id=$1 AND entity_id=$2 AND account_id=$3 ORDER BY version DESC LIMIT $4 OFFSET $5',
        [...args, query.limit, (query.page - 1) * query.limit],
      );
      return financeAccountHistorySchema.parse({
        items: rows.map((r) => ({
          ...r,
          capturedAt: r.capturedAt.toISOString(),
        })),
        total,
        page: query.page,
        limit: query.limit,
      });
    });
  }
}
