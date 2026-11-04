import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from "@nestjs/common";
import { scoped, type PoolClient } from "@anvi/database";
import type { z } from "zod";
import type { Principal } from "@anvi/authz";
import { randomUUID } from "node:crypto";
import {
  financeWorkspaceSchema,
  financeReadinessSchema,
  financeAccountingSchema,
  financeConfigInputSchema,
  financeAccountInputSchema,
  financePeriodInputSchema,
} from "@anvi/contracts";
import type { PlatformStore } from "./platform.store";

export class FinanceStore {
  constructor(private readonly platform: PlatformStore) {}
  private async accountingRows(client: PoolClient, entityId: string) {
    const config = await client.query(
      "SELECT currency,precision FROM finance_accounting_config WHERE entity_id=$1",
      [entityId],
    );
    const accounts = await client.query(
      "SELECT id,code,name,type,postable,active,version FROM finance_account WHERE tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND entity_id=$1 ORDER BY code,id LIMIT 1001",
      [entityId],
    );
    const periods = await client.query(
      `SELECT id,name,to_char(starts_on,'YYYY-MM-DD') AS "startsOn",to_char(ends_on,'YYYY-MM-DD') AS "endsOn",state,version FROM finance_period WHERE tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND entity_id=$1 ORDER BY starts_on,id LIMIT 601`,
      [entityId],
    );
    if (accounts.rows.length > 1000 || periods.rows.length > 600)
      throw new ConflictException(
        "This setup catalog exceeds the supported 1000 accounts or 600 periods. A paginated catalog upgrade is required.",
      );
    const opening = await client.query(
      "SELECT EXISTS(SELECT 1 FROM finance_journal WHERE tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid AND entity_id=$1 AND source_type='opening_balance' AND status='posted') AS reviewed",
      [entityId],
    );
    return financeAccountingSchema.parse({
      entityId,
      config: config.rows[0] ?? null,
      accounts: accounts.rows,
      periods: periods.rows,
      openingBalances: opening.rows[0]?.reviewed
        ? "reviewed"
        : "pending_review",
    });
  }
  private async allowed(client: PoolClient, entityId: string, action: string) {
    const result = await client.query("SELECT finance_can($1,$2) AS allowed", [
      entityId,
      action,
    ]);
    if (!result.rows[0]?.allowed)
      throw new ForbiddenException(
        "Finance access is not available for this action.",
      );
  }
  accounting(actor: Principal, entityId: string) {
    this.platform.require(actor, "finance.enter");
    return scoped(this.platform.pool, actor, async (client) => {
      await this.allowed(client, entityId, "accounting.read");
      return this.accountingRows(client, entityId);
    });
  }
  private async setup(
    actor: Principal,
    entityId: string,
    write: (client: PoolClient) => Promise<unknown>,
    requestId: string,
  ) {
    this.platform.require(actor, "finance.enter");
    try {
      return await scoped(this.platform.pool, actor, async (client) => {
        await this.allowed(client, entityId, "accounting.manage");
        await client.query("SELECT set_config('app.request_id',$1,true)", [
          requestId,
        ]);
        await write(client);
        return this.accountingRows(client, entityId);
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "23505")
        throw new ConflictException(
          "This accounting configuration, code or period name already exists. Refresh before continuing.",
        );
      if (code === "23P01")
        throw new ConflictException("Accounting periods cannot overlap.");
      if (code === "23514" || code === "23503")
        throw new BadRequestException(
          "Configure the currency first, then use valid accounts and non-overlapping accounting periods.",
        );
      if (code === "42501")
        throw new ForbiddenException(
          "Finance access is not available for this action.",
        );
      if (["40P01", "40001", "55P03"].includes(code ?? ""))
        throw new ConflictException(
          "Accounting setup changed concurrently. Refresh and try again.",
        );
      throw error;
    }
  }
  configure(
    actor: Principal,
    entityId: string,
    input: z.infer<typeof financeConfigInputSchema>,
    requestId: string = randomUUID(),
  ) {
    return this.setup(
      actor,
      entityId,
      (client) =>
        client.query(
          "INSERT INTO finance_accounting_config(tenant_id,entity_id,currency,precision,created_by) VALUES($1,$2,$3,$4,$5)",
          [
            actor.tenantId,
            entityId,
            input.currency,
            input.precision,
            actor.actorId,
          ],
        ),
      requestId,
    );
  }
  addAccount(
    actor: Principal,
    entityId: string,
    input: z.infer<typeof financeAccountInputSchema>,
    requestId: string = randomUUID(),
  ) {
    return this.setup(
      actor,
      entityId,
      (client) =>
        client.query(
          "INSERT INTO finance_account(tenant_id,entity_id,code,name,type,postable,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            actor.tenantId,
            entityId,
            input.code,
            input.name,
            input.type,
            input.postable,
            actor.actorId,
          ],
        ),
      requestId,
    );
  }
  addPeriod(
    actor: Principal,
    entityId: string,
    input: z.infer<typeof financePeriodInputSchema>,
    requestId: string = randomUUID(),
  ) {
    return this.setup(
      actor,
      entityId,
      (client) =>
        client.query(
          "INSERT INTO finance_period(tenant_id,entity_id,name,starts_on,ends_on,created_by) VALUES($1,$2,$3,$4,$5,$6)",
          [
            actor.tenantId,
            entityId,
            input.name,
            input.startsOn,
            input.endsOn,
            actor.actorId,
          ],
        ),
      requestId,
    );
  }
  workspace(actor: Principal) {
    this.platform.require(actor, "finance.enter");
    return scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query(
        `SELECT id,name,actions,version,expires_at AS "expiresAt" FROM finance_workspace_entities()`,
      );
      if (!rows.length)
        throw new ForbiddenException(
          "Finance access is not available in this workspace.",
        );
      return financeWorkspaceSchema.parse({
        cutoverApproach: "reviewed_opening_balances",
        entities: rows.map((r) => ({
          ...r,
          expiresAt: r.expiresAt?.toISOString() ?? null,
        })),
      });
    });
  }
  readiness(actor: Principal, entityId: string) {
    this.platform.require(actor, "finance.enter");
    return scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query(
        "SELECT finance_can($1,'workspace.read') AS allowed",
        [entityId],
      );
      if (!rows[0]?.allowed)
        throw new ForbiddenException(
          "Finance access is not available for this entity.",
        );
      const masters = await client.query(
        `SELECT EXISTS(SELECT 1 FROM finance_accounting_config WHERE entity_id=$1)
        AND EXISTS(SELECT 1 FROM finance_account WHERE entity_id=$1)
        AND EXISTS(SELECT 1 FROM finance_period WHERE entity_id=$1) AS configured`,
        [entityId],
      );
      return financeReadinessSchema.parse({
        entityId,
        access: "verified",
        cutoverApproach: "reviewed_opening_balances",
        accounting: !(
          await client.query(
            "SELECT finance_can($1,'accounting.read') AS allowed",
            [entityId],
          )
        ).rows[0]?.allowed
          ? "not_permitted"
          : masters.rows[0]?.configured
            ? "masters_configured"
            : "not_configured",
      });
    });
  }
}
