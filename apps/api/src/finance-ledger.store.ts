import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { scoped, type PoolClient } from "@anvi/database";
import type { Principal } from "@anvi/authz";
import type { z } from "zod";
import {
  financeJournalPrepareSchema,
  financeJournalDecisionSchema,
  financeJournalReverseSchema,
  financeJournalQuerySchema,
  financeJournalResultSchema,
  financePeriodResultSchema,
  financeJournalSchema,
  financeJournalListSchema,
  financeTrialBalanceQuerySchema,
  financeTrialBalanceSchema,
} from "@anvi/contracts";
import type { PlatformStore } from "./platform.store";

const journalColumns = `j.id,j.entity_id AS "entityId",j.period_id AS "periodId",p.name AS "periodName",j.currency,to_char(j.posting_date,'YYYY-MM-DD') AS "postingDate",
 jsonb_build_object('type',j.source_type,'id',j.source_id,'version',j.source_version) AS source,j.zero_opening AS "zeroOpening",j.reversal_of AS "reversalOf",j.status,j.version,
 j.prepared_by AS "preparedBy",j.prepared_at AS "preparedAt",j.posted_by AS "postedBy",j.posted_at AS "postedAt",j.withdrawn_by AS "withdrawnBy",j.withdrawn_at AS "withdrawnAt",j.evidence_reference AS "evidenceReference",j.decision_reference AS "decisionReference",
 sums.n AS "lineCount",sums.debit AS "totalDebit",sums.credit AS "totalCredit",
 (j.status='draft' AND j.prepared_by<>nullif(current_setting('app.actor_id',true),'')::uuid AND finance_can(j.entity_id,'journal.post')) AS "canPost",
 (j.status='draft' AND j.prepared_by=nullif(current_setting('app.actor_id',true),'')::uuid AND finance_can(j.entity_id,'journal.prepare')) AS "canWithdraw",
 (j.status='posted' AND NOT j.zero_opening AND finance_can(j.entity_id,'journal.prepare') AND NOT EXISTS(SELECT 1 FROM finance_journal r WHERE r.tenant_id=j.tenant_id AND r.entity_id=j.entity_id AND r.reversal_of=j.id AND r.status<>'withdrawn')) AS "canReverse"`;
const journalFrom = `FROM finance_journal j JOIN finance_period p ON p.tenant_id=j.tenant_id AND p.entity_id=j.entity_id AND p.id=j.period_id
 CROSS JOIN LATERAL(SELECT count(*)::int AS n,coalesce(sum(debit),0)::text AS debit,coalesce(sum(credit),0)::text AS credit FROM finance_journal_line l WHERE l.tenant_id=j.tenant_id AND l.entity_id=j.entity_id AND l.journal_id=j.id) sums`;
const stamp = (row: Record<string, unknown>) => ({
  ...row,
  preparedAt: (row.preparedAt as Date).toISOString(),
  postedAt: (row.postedAt as Date | null)?.toISOString() ?? null,
  withdrawnAt: (row.withdrawnAt as Date | null)?.toISOString() ?? null,
});
const ruleMessages = new Set([
  "Reversal cannot predate the original posting",
  "Close earlier adopted periods first",
  "Cannot adopt a calendar before an already closed period",
  "Journal must balance exactly",
  "One positive side within currency precision required",
  "Adopted open fiscal period required",
  "Journal needs an adopted open period",
  "Reviewed opening balances required before posting",
  "Active posting account required",
  "Posting evidence required",
  "Withdrawal evidence required",
  "Monetary posted journal required for reversal",
  "Zero-opening attestation has no monetary reversal",
  "Adopted calendar and reviewed opening balances required",
  "Close evidence required",
  "Withdrawn intent needs a newer source version",
  "Journal account snapshot changed",
  "Post or withdraw pending drafts before closing",
  "Source identity already has a different journal",
]);

export class FinanceLedgerStore {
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
      return await scoped(this.platform.pool, actor, async (c) => {
        if (
          !(
            await c.query("SELECT finance_can($1,$2) AS allowed", [
              entityId,
              action,
            ])
          ).rows[0]?.allowed
        )
          throw new ForbiddenException(
            "Finance access is not available for this action.",
          );
        if (requestId)
          await c.query("SELECT set_config('app.request_id',$1,true)", [
            requestId,
          ]);
        return work(c);
      });
    } catch (cause) {
      const error = cause as { code?: string; message?: string };
      const message =
        error.message && ruleMessages.has(error.message) ? error.message : null;
      if (error.code === "42501")
        throw new ForbiddenException(
          "An active authorised Finance role and independent reviewer are required.",
        );
      if (
        ["40001", "40P01", "55P03", "23505", "23P01"].includes(error.code ?? "")
      )
        throw new ConflictException(
          message ??
            "The journal, source or period changed. Refresh before continuing.",
        );
      if (
        ["22023", "22P02", "22003", "23514", "23503", "23502"].includes(
          error.code ?? "",
        )
      )
        throw new BadRequestException(
          message ??
            "Check journal amounts, precision, evidence and adopted open periods.",
        );
      throw cause;
    }
  }
  private async journalScope(
    c: PoolClient,
    actor: Principal,
    entityId: string,
    id: string,
  ) {
    if (
      !(
        await c.query(
          "SELECT id FROM finance_journal WHERE tenant_id=$1 AND entity_id=$2 AND id=$3",
          [actor.tenantId, entityId, id],
        )
      ).rows.length
    )
      throw new ForbiddenException("Journal unavailable in this entity.");
  }
  prepare(
    actor: Principal,
    entityId: string,
    input: z.infer<typeof financeJournalPrepareSchema>,
    requestId: string,
  ) {
    if (input.entityId !== entityId)
      throw new BadRequestException(
        "Journal entity does not match the selected workspace.",
      );
    return this.scope(
      actor,
      entityId,
      "journal.prepare",
      async (c) =>
        financeJournalResultSchema.parse(
          (
            await c.query(
              "SELECT finance_prepare_journal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result",
              [
                entityId,
                input.periodId,
                input.currency,
                input.postingDate,
                input.source.type,
                input.source.id,
                input.source.version,
                input.evidenceReference,
                JSON.stringify(input.lines),
                input.zeroOpening,
                null,
              ],
            )
          ).rows[0].result,
        ),
      requestId,
    );
  }
  post(
    actor: Principal,
    entityId: string,
    id: string,
    input: z.infer<typeof financeJournalDecisionSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "journal.post",
      async (c) => {
        await this.journalScope(c, actor, entityId, id);
        return financeJournalResultSchema.parse(
          (
            await c.query("SELECT finance_post_journal($1,$2,$3) AS result", [
              id,
              input.expectedVersion,
              input.evidenceReference,
            ])
          ).rows[0].result,
        );
      },
      requestId,
    );
  }
  withdraw(
    actor: Principal,
    entityId: string,
    id: string,
    input: z.infer<typeof financeJournalDecisionSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "journal.prepare",
      async (c) => {
        await this.journalScope(c, actor, entityId, id);
        return financeJournalResultSchema.parse(
          (
            await c.query(
              "SELECT finance_withdraw_journal($1,$2,$3) AS result",
              [id, input.expectedVersion, input.evidenceReference],
            )
          ).rows[0].result,
        );
      },
      requestId,
    );
  }
  reverse(
    actor: Principal,
    entityId: string,
    id: string,
    input: z.infer<typeof financeJournalReverseSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "journal.prepare",
      async (c) => {
        await this.journalScope(c, actor, entityId, id);
        return financeJournalResultSchema.parse(
          (
            await c.query(
              "SELECT finance_reverse_journal($1,$2,$3,$4) AS result",
              [id, input.periodId, input.postingDate, input.evidenceReference],
            )
          ).rows[0].result,
        );
      },
      requestId,
    );
  }
  close(
    actor: Principal,
    entityId: string,
    id: string,
    input: z.infer<typeof financeJournalDecisionSchema>,
    requestId: string,
  ) {
    return this.scope(
      actor,
      entityId,
      "period.close",
      async (c) => {
        if (
          !(
            await c.query(
              "SELECT id FROM finance_period WHERE tenant_id=$1 AND entity_id=$2 AND id=$3",
              [actor.tenantId, entityId, id],
            )
          ).rows.length
        )
          throw new ForbiddenException("Period unavailable in this entity.");
        return financePeriodResultSchema.parse(
          (
            await c.query("SELECT finance_close_period($1,$2,$3) AS result", [
              id,
              input.expectedVersion,
              input.evidenceReference,
            ])
          ).rows[0].result,
        );
      },
      requestId,
    );
  }
  list(
    actor: Principal,
    entityId: string,
    query: z.infer<typeof financeJournalQuerySchema>,
  ) {
    return this.scope(actor, entityId, "accounting.read", async (c) => {
      const args = [actor.tenantId, entityId, query.status];
      const total = (
        await c.query(
          "SELECT count(*)::int AS n FROM finance_journal WHERE tenant_id=$1 AND entity_id=$2 AND ($3='all' OR status=$3)",
          args,
        )
      ).rows[0].n;
      const { rows } = await c.query(
        `SELECT ${journalColumns} ${journalFrom} WHERE j.tenant_id=$1 AND j.entity_id=$2 AND ($3='all' OR j.status=$3) ORDER BY j.prepared_at DESC,j.id LIMIT $4 OFFSET $5`,
        [...args, query.limit, (query.page - 1) * query.limit],
      );
      return financeJournalListSchema.parse({
        items: rows.map(stamp),
        total,
        page: query.page,
        limit: query.limit,
      });
    });
  }
  detail(actor: Principal, entityId: string, id: string) {
    return this.scope(actor, entityId, "accounting.read", async (c) => {
      const header = await c.query(
        `SELECT ${journalColumns} ${journalFrom} WHERE j.tenant_id=$1 AND j.entity_id=$2 AND j.id=$3`,
        [actor.tenantId, entityId, id],
      );
      if (!header.rows[0])
        throw new ForbiddenException("Journal unavailable in this entity.");
      const lines = await c.query(
        `SELECT l.position,l.account_id AS "accountId",a.code AS "accountCode",r.name AS "accountName",l.account_version AS "accountVersion",l.debit::text,l.credit::text
        FROM finance_journal_line l JOIN finance_account a ON a.tenant_id=l.tenant_id AND a.entity_id=l.entity_id AND a.id=l.account_id
        JOIN finance_account_revision r ON r.tenant_id=l.tenant_id AND r.entity_id=l.entity_id AND r.account_id=l.account_id AND r.version=l.account_version
        WHERE l.tenant_id=$1 AND l.entity_id=$2 AND l.journal_id=$3 ORDER BY l.position LIMIT 1000`,
        [actor.tenantId, entityId, id],
      );
      return financeJournalSchema.parse({
        ...stamp(header.rows[0]),
        lines: lines.rows,
      });
    });
  }
  trialBalance(
    actor: Principal,
    entityId: string,
    query: z.infer<typeof financeTrialBalanceQuerySchema>,
  ) {
    return this.scope(actor, entityId, "accounting.read", async (c) => {
      const cfg = (
        await c.query(
          "SELECT currency,precision FROM finance_accounting_config WHERE tenant_id=$1 AND entity_id=$2",
          [actor.tenantId, entityId],
        )
      ).rows[0];
      if (!cfg)
        throw new ConflictException(
          "Configure accounting before requesting ledger reports.",
        );
      const base = [actor.tenantId, entityId, query.asOf];
      const cte = `WITH posted AS(SELECT l.account_id,sum(l.debit) AS debit,sum(l.credit) AS credit FROM finance_journal_line l JOIN finance_journal j ON j.tenant_id=l.tenant_id AND j.entity_id=l.entity_id AND j.id=l.journal_id
        WHERE j.tenant_id=$1 AND j.entity_id=$2 AND j.status='posted' AND j.posting_date<=$3::date GROUP BY l.account_id),
        balances AS(SELECT a.id AS account_id,a.code,a.name,a.type,coalesce(p.debit,0) AS debit,coalesce(p.credit,0) AS credit,
        greatest(coalesce(p.debit,0)-coalesce(p.credit,0),0) AS debit_balance,greatest(coalesce(p.credit,0)-coalesce(p.debit,0),0) AS credit_balance
        FROM finance_account a LEFT JOIN posted p ON p.account_id=a.id WHERE a.tenant_id=$1 AND a.entity_id=$2)`;
      // One statement gives totals, rows and opening completeness one MVCC
      // snapshot even when another reviewer posts while this report is delivered.
      const report = (
        await c.query(
          `${cte},totals AS(SELECT count(*)::int AS total,coalesce(sum(debit),0)::text AS "totalDebit",coalesce(sum(credit),0)::text AS "totalCredit",coalesce(sum(debit_balance),0)::text AS "debitBalance",coalesce(sum(credit_balance),0)::text AS "creditBalance",coalesce(sum(debit_balance),0)=coalesce(sum(credit_balance),0) AS balanced FROM balances)
          SELECT totals.*,coalesce((SELECT jsonb_agg(to_jsonb(paged) ORDER BY paged.code,paged."accountId") FROM
          (SELECT account_id AS "accountId",code,name,type,debit::text,credit::text,debit_balance::text AS "debitBalance",credit_balance::text AS "creditBalance" FROM balances ORDER BY code,account_id LIMIT $4 OFFSET $5) paged),'[]'::jsonb) AS items,
          (SELECT to_char(posting_date,'YYYY-MM-DD') FROM finance_journal WHERE tenant_id=$1 AND entity_id=$2 AND source_type='opening_balance' AND status='posted' AND posting_date<=$3::date) AS "openingDate" FROM totals`,
          [...base, query.limit, (query.page - 1) * query.limit],
        )
      ).rows[0];
      return financeTrialBalanceSchema.parse({
        entityId,
        currency: cfg.currency,
        precision: cfg.precision,
        asOf: query.asOf,
        openingBalances: report.openingDate ? "reviewed" : "pending_review",
        ...report,
        page: query.page,
        limit: query.limit,
      });
    });
  }
}
