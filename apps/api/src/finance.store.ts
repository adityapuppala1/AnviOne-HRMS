import { ForbiddenException } from "@nestjs/common";
import { scoped } from "@anvi/database";
import type { Principal } from "@anvi/authz";
import {
  financeWorkspaceSchema,
  financeReadinessSchema,
} from "@anvi/contracts";
import type { PlatformStore } from "./platform.store";

export class FinanceStore {
  constructor(private readonly platform: PlatformStore) {}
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
      return financeReadinessSchema.parse({
        entityId,
        access: "verified",
        cutoverApproach: "reviewed_opening_balances",
        accounting: "not_configured",
      });
    });
  }
}
