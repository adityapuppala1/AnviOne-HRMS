import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { audit, scoped, type PoolClient } from "@anvi/database";
import { scopeFor, type Principal } from "@anvi/authz";
import {
  wfhListSchema,
  wfhRequestSchema,
  type WfhList,
  type WfhRequest,
  type wfhDecisionSchema,
  type wfhRequestCreateSchema,
} from "@anvi/contracts";
import type { z } from "zod";
import type { PlatformStore } from "./platform.store";
import { readRuntimeSettings } from "./settings.store";
import { MailService } from "./mail.service";
import {
  buildWfhDecidedEmail,
  buildWfhRequestedEmail,
} from "./mail.workflow.templates";
import {
  dispatchWorkflowMail,
  isEmailNotificationsEnabled,
  lookupNotificationEmployees,
  lookupRoleNotificationRecipients,
  portalLink,
} from "./mail.notifier";

const wfhColumns = `w.id, w.employee_id AS "employeeId", d.name AS "employeeName",
  d.initials, d.department, d.location, d.manager_id AS "managerId", mgr.name AS "managerName",
  to_char(w.work_date, 'YYYY-MM-DD') AS "workDate",
  w.reason, w.state, w.approver, w.manager_id AS "routedManagerId", w.version,
  to_char(w.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt",
  to_char(w.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "decidedAt",
  w.decided_by_label AS "decidedBy", w.decision_note AS "decisionNote",
  EXISTS(SELECT 1 FROM employee m WHERE m.id = w.employee_id AND m.manager_id = w.manager_id) AS "stillManaged"`;

const wfhFrom = `FROM wfh_request w
  JOIN employee_directory d ON d.id = w.employee_id
  LEFT JOIN employee_directory mgr ON mgr.id = d.manager_id`;

type WfhRow = Omit<WfhRequest, "canDecide" | "canCancel"> & {
  routedManagerId: string | null;
  stillManaged: boolean;
};

const ruleErrors: Record<string, (message: string) => Error> = {
  AT001: (m) => new ConflictException(m),
  AT003: (m) => new BadRequestException(m),
  AT004: (m) => new ConflictException(m),
  AT005: (m) => new ForbiddenException(m),
  AT006: (m) => new ForbiddenException(m),
  AT007: (m) => new ConflictException(m),
};

export class WfhStore {
  private readonly mail: MailService;
  constructor(
    private readonly platform: PlatformStore,
    mail?: MailService,
  ) {
    this.mail = mail ?? new MailService(platform.config);
  }

  async list(actor: Principal): Promise<WfhList> {
    if (
      !scopeFor(actor, "attendance.self") &&
      !scopeFor(actor, "attendance.review")
    ) {
      throw new ForbiddenException(
        "Your current workspace does not have access.",
      );
    }
    return scoped(this.platform.pool, actor, async (client) => {
      const [{ today }, settings, mineRes, pendingRes, decidedRes] =
        await Promise.all([
          client
            .query<{ today: string }>(
              `SELECT to_char(attendance_entity_now(), 'YYYY-MM-DD') AS today`,
            )
            .then((r) => r.rows[0]!),
          readRuntimeSettings(client, actor.tenantId, actor.entityId),
          client.query<WfhRow>(
            `SELECT ${wfhColumns} ${wfhFrom}
             WHERE w.employee_id = $1
             ORDER BY w.work_date DESC, w.created_at DESC
             LIMIT 50`,
            [actor.employeeId],
          ),
          scopeFor(actor, "attendance.review")
            ? client.query<WfhRow>(
                `SELECT ${wfhColumns} ${wfhFrom}
                 WHERE w.employee_id <> $1 AND w.state = 'pending'
                 ORDER BY w.work_date ASC, w.created_at ASC
                 LIMIT 100`,
                [actor.employeeId],
              )
            : Promise.resolve({ rows: [] as WfhRow[] }),
          scopeFor(actor, "attendance.review")
            ? client.query<WfhRow>(
                `SELECT ${wfhColumns} ${wfhFrom}
                 WHERE w.employee_id <> $1 AND w.state <> 'pending'
                 ORDER BY w.decided_at DESC NULLS LAST, w.created_at DESC
                 LIMIT 50`,
                [actor.employeeId],
              )
            : Promise.resolve({ rows: [] as WfhRow[] }),
        ]);

      return wfhListSchema.parse({
        wfhEnabled: settings.wfhEnabled,
        wfhApprovalRequired: settings.wfhApprovalRequired,
        mine: mineRes.rows.map((r) => this.present(actor, r, today)),
        teamPending: pendingRes.rows.map((r) => this.present(actor, r, today)),
        teamDecided: decidedRes.rows.map((r) => this.present(actor, r, today)),
      });
    });
  }

  async create(
    actor: Principal,
    input: z.infer<typeof wfhRequestCreateSchema>,
    requestId: string,
  ): Promise<WfhRequest> {
    this.platform.require(actor, "attendance.self");
    const outcome = await this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const id = randomUUID();
        await client.query(
          `INSERT INTO wfh_request(
             id, tenant_id, entity_id, employee_id, work_date, reason,
             state, approver, version, requested_by_actor
           ) VALUES ($1, $2, $3, $4, $5, $6, 'pending', 'manager', 1, $7)`,
          [
            id,
            actor.tenantId,
            actor.entityId,
            actor.employeeId,
            input.workDate,
            input.reason,
            actor.actorId,
          ],
        );
        const item = await this.read(client, actor, id);
        await audit(client, actor, "wfh.requested", `wfh:${id}:v1`, requestId, {
          details: { after: this.snapshot(item) },
        });
        await client.query(
          `INSERT INTO outbox_event(id, tenant_id, entity_id, event_type, aggregate_id, aggregate_version)
           VALUES ($1, $2, $3, 'wfh.requested.v1', $4, 1)`,
          [randomUUID(), actor.tenantId, actor.entityId, id],
        );
        let recipients: Awaited<
          ReturnType<typeof lookupNotificationEmployees>
        > = [];
        if (
          item.state === "pending" &&
          (await isEmailNotificationsEnabled(client, actor))
        ) {
          const routedRes = await client.query<{ managerId: string | null }>(
            'SELECT manager_id AS "managerId" FROM wfh_request WHERE id=$1',
            [id],
          );
          const managerId = routedRes.rows[0]?.managerId ?? null;
          recipients =
            item.approver === "manager" && managerId
              ? await lookupNotificationEmployees(client, actor, [managerId])
              : await lookupRoleNotificationRecipients(client, actor, [
                  "hr_admin",
                ]);
        }
        return { item, recipients };
      }),
    );

    if (outcome.recipients.length > 0) {
      await dispatchWorkflowMail(this.mail, {
        recipients: outcome.recipients,
        excludeEmployeeId: actor.employeeId,
        category: "wfh_requested",
        rendered: buildWfhRequestedEmail({
          employeeName: outcome.item.employeeName,
          startDate: outcome.item.workDate,
          endDate: outcome.item.workDate,
          days: 1,
          portalUrl: portalLink(this.platform.config.APP_ORIGIN, "/attendance"),
        }),
        correlationId: requestId,
      });
    }

    return outcome.item;
  }

  async cancel(
    actor: Principal,
    id: string,
    version: number,
    requestId: string,
  ): Promise<WfhRequest> {
    this.platform.require(actor, "attendance.self");
    return this.transition(actor, id, version, requestId, "cancelled", null);
  }

  async decide(
    actor: Principal,
    id: string,
    input: z.infer<typeof wfhDecisionSchema>,
    requestId: string,
  ): Promise<WfhRequest> {
    this.platform.require(actor, "attendance.review");
    return this.transition(
      actor,
      id,
      input.version,
      requestId,
      input.decision === "approve" ? "approved" : "rejected",
      input.note ?? null,
    );
  }

  private async transition(
    actor: Principal,
    id: string,
    version: number,
    requestId: string,
    state: "approved" | "rejected" | "cancelled",
    note: string | null,
  ): Promise<WfhRequest> {
    const outcome = await this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const locked = await client.query(
          "SELECT id FROM wfh_request WHERE id = $1 FOR UPDATE",
          [id],
        );
        if (!locked.rows[0]) {
          throw new NotFoundException(
            "This Work From Home request is unavailable.",
          );
        }
        const previous = await this.read(client, actor, id);
        if (previous.version !== version) {
          throw new ConflictException(
            "This Work From Home request changed. Reload before trying again.",
          );
        }
        await client.query(
          "UPDATE wfh_request SET state = $2, version = version + 1, decision_note = $3 WHERE id = $1",
          [id, state, note],
        );
        const item = await this.read(client, actor, id);
        await audit(
          client,
          actor,
          `wfh.${state}`,
          `wfh:${id}:v${item.version}`,
          requestId,
          {
            reason: note ?? undefined,
            details: {
              before: this.snapshot(previous),
              after: this.snapshot(item),
            },
          },
        );
        await client.query(
          `INSERT INTO outbox_event(id, tenant_id, entity_id, event_type, aggregate_id, aggregate_version)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            randomUUID(),
            actor.tenantId,
            actor.entityId,
            `wfh.${state}.v1`,
            id,
            item.version,
          ],
        );
        const recipients =
          (state === "approved" || state === "rejected") &&
          item.employeeId !== actor.employeeId &&
          (await isEmailNotificationsEnabled(client, actor))
            ? await lookupNotificationEmployees(client, actor, [
                item.employeeId,
              ])
            : [];
        return { item, recipients };
      }),
    );

    if (
      outcome.recipients.length > 0 &&
      (state === "approved" || state === "rejected")
    ) {
      await dispatchWorkflowMail(this.mail, {
        recipients: outcome.recipients,
        excludeEmployeeId: actor.employeeId,
        category: "wfh_decided",
        rendered: buildWfhDecidedEmail({
          employeeName: outcome.item.employeeName,
          status: state,
          startDate: outcome.item.workDate,
          endDate: outcome.item.workDate,
          reason: note,
          portalUrl: portalLink(this.platform.config.APP_ORIGIN, "/attendance"),
        }),
        correlationId: requestId,
      });
    }

    return outcome.item;
  }

  private async read(
    client: PoolClient,
    actor: Principal,
    id: string,
  ): Promise<WfhRequest> {
    const [{ rows }, todayRow] = await Promise.all([
      client.query<WfhRow>(`SELECT ${wfhColumns} ${wfhFrom} WHERE w.id = $1`, [
        id,
      ]),
      client.query<{ today: string }>(
        `SELECT to_char(attendance_entity_now(), 'YYYY-MM-DD') AS today`,
      ),
    ]);
    if (!rows[0]) {
      throw new NotFoundException(
        "This Work From Home request is unavailable.",
      );
    }
    return this.present(actor, rows[0], todayRow.rows[0]!.today);
  }

  private present(actor: Principal, row: WfhRow, today: string): WfhRequest {
    const { routedManagerId, stillManaged, ...rest } = row;
    const mine = row.employeeId === actor.employeeId;
    const review = scopeFor(actor, "attendance.review");
    return wfhRequestSchema.parse({
      ...rest,
      canCancel:
        mine &&
        Boolean(scopeFor(actor, "attendance.self")) &&
        (row.state === "pending" ||
          (row.state === "approved" && row.workDate > today)),
      canDecide:
        !mine &&
        row.state === "pending" &&
        ((row.approver === "manager" &&
          review === "team" &&
          routedManagerId === actor.employeeId) ||
          (row.approver === "hr" && review === "entity") ||
          (row.approver === "manager" && review === "entity" && !stillManaged)),
    });
  }

  private snapshot(item: WfhRequest) {
    return {
      id: item.id,
      employeeId: item.employeeId,
      workDate: item.workDate,
      state: item.state,
      version: item.version,
    };
  }

  private async rules<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        typeof error.code === "string" &&
        error.code in ruleErrors &&
        "message" in error &&
        typeof error.message === "string"
      ) {
        throw ruleErrors[error.code]!(`${error.message}.`);
      }
      throw error;
    }
  }
}
