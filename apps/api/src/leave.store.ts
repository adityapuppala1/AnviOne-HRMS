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
  leaveRequestSchema,
  type LeaveApprovals,
  type LeaveApprovalsQuery,
  type LeaveOverview,
  type LeaveRequest,
  type leaveCancelSchema,
  type leaveDecisionSchema,
  type leaveRequestCreateSchema,
} from "@anvi/contracts";
import type { z } from "zod";
import type { PlatformStore } from "./platform.store";
import { readRuntimeSettings } from "./settings.store";
import { personalCalendar } from "./calendar.store";
import { MailService } from "./mail.service";
import {
  buildLeaveDecidedEmail,
  buildLeaveRequestedEmail,
} from "./mail.workflow.templates";
import {
  dispatchWorkflowMail,
  isEmailNotificationsEnabled,
  lookupNotificationEmployees,
  lookupRoleNotificationRecipients,
  portalLink,
} from "./mail.notifier";

const requestColumns = `r.id, r.employee_id AS "employeeId", d.name AS "employeeName",
  d.initials, d.department, d.location, d.manager_id AS "managerId", mgr.name AS "managerName",
  t.code AS "typeCode", t.name AS "typeName",
  to_char(r.start_date,'YYYY-MM-DD') AS "startDate", to_char(r.end_date,'YYYY-MM-DD') AS "endDate",
  r.days::float8 AS days, r.reason, r.state, r.approver, r.manager_id AS "routedManagerId", r.version,
  to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt",
  to_char(r.decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "decidedAt",
  r.decided_by_label AS "decidedBy", r.decision_note AS "decisionNote",
  EXISTS(SELECT 1 FROM employee m WHERE m.id=r.employee_id AND m.manager_id=r.manager_id) AS "stillManaged"`;
const requestFrom = `FROM leave_request r
  JOIN employee_directory d ON d.id=r.employee_id
  LEFT JOIN employee_directory mgr ON mgr.id=d.manager_id
  JOIN leave_type t ON t.tenant_id=r.tenant_id AND t.entity_id=r.entity_id AND t.id=r.leave_type_id`;

type RequestRow = Omit<
  LeaveRequest,
  "leaveType" | "canDecide" | "canCancel"
> & {
  typeCode: string;
  typeName: string;
  routedManagerId: string | null;
  managerId: string | null;
  managerName: string | null;
  stillManaged: boolean;
};

// Database guards own the leave rules (self-only requests, routing, overlap,
// balance, transitions, ledger). This store maps their outcomes to HTTP and
// commits audit and outbox records in the same transaction.
const ruleErrors: Record<string, (message: string) => Error> = {
  LV001: (m) => new ConflictException(m),
  LV002: (m) => new ConflictException(m),
  LV003: (m) => new BadRequestException(m),
  LV004: (m) => new ConflictException(m),
  LV005: (m) => new ForbiddenException(m),
  LV006: (m) => new ForbiddenException(m),
  LV007: (m) => new ConflictException(m),
};

export class LeaveStore {
  private readonly mail: MailService;
  constructor(
    private readonly platform: PlatformStore,
    mail?: MailService,
  ) {
    this.mail = mail ?? new MailService(platform.config);
  }

  async overview(actor: Principal): Promise<LeaveOverview> {
    this.platform.require(actor, "leave.request");
    return scoped(this.platform.pool, actor, (client) =>
      this.buildOverview(client, actor, actor.employeeId, undefined, undefined),
    );
  }

  async employeeOverview(
    actor: Principal,
    employeeId: string,
    requestedYear?: number,
  ): Promise<LeaveOverview> {
    this.platform.require(actor, "leave.approve");
    if (
      requestedYear !== undefined &&
      (!Number.isInteger(requestedYear) ||
        requestedYear < 2000 ||
        requestedYear > 2100)
    ) {
      throw new BadRequestException("Year must be between 2000 and 2100.");
    }
    return scoped(this.platform.pool, actor, async (client) => {
      const target = (
        await client.query<{
          id: string;
          locationId: string | null;
          managerId: string | null;
        }>(
          `SELECT e.id, e.location_id AS "locationId", e.manager_id AS "managerId"
           FROM employee e
           WHERE e.id=$1 AND e.status IN ('active','notice')`,
          [employeeId],
        )
      ).rows[0];
      if (!target) {
        throw new NotFoundException(
          "This employee's leave information is unavailable.",
        );
      }
      const approveScope = scopeFor(actor, "leave.approve");
      if (
        approveScope === "team" &&
        target.id !== actor.employeeId &&
        target.managerId !== actor.employeeId
      ) {
        throw new ForbiddenException(
          "You can only inspect leave for your direct reports.",
        );
      }
      return this.buildOverview(
        client,
        actor,
        target.id,
        target.locationId,
        requestedYear,
      );
    });
  }

  private async buildOverview(
    client: PoolClient,
    actor: Principal,
    targetEmployeeId: string,
    targetLocationId: string | null | undefined,
    requestedYear?: number,
  ): Promise<LeaveOverview> {
    const [today, runtime] = await Promise.all([
      this.today(client),
      readRuntimeSettings(client, actor.tenantId, actor.entityId),
    ]);
    const year = requestedYear ?? Number(today.slice(0, 4));
    const balances = await client.query<{
      id: string;
      code: string;
      name: string;
      paid: boolean;
      active: boolean;
      annualDays: number | null;
      used: number;
      pending: number;
    }>(
      `SELECT t.id, t.code, t.name, t.paid, t.active, t.annual_days::float8 AS "annualDays",
        coalesce((SELECT sum(CASE WHEN l.kind='debit' THEN l.days ELSE -l.days END)
          FROM leave_ledger l WHERE l.employee_id=$1 AND l.leave_type_id=t.id
            AND l.leave_year=$2),0)::float8 AS used,
        coalesce((SELECT sum(r.days) FROM leave_request r
          WHERE r.employee_id=$1 AND r.leave_type_id=t.id AND r.state='pending'
            AND date_part('year',r.start_date)=$2),0)::float8 AS pending
      FROM leave_type t
      WHERE t.active
         OR EXISTS(SELECT 1 FROM leave_ledger l WHERE l.employee_id=$1 AND l.leave_type_id=t.id AND l.leave_year=$2)
         OR EXISTS(SELECT 1 FROM leave_request r WHERE r.employee_id=$1 AND r.leave_type_id=t.id AND date_part('year',r.start_date)=$2)
      ORDER BY t.annual_days IS NULL, t.annual_days DESC, t.code`,
      [targetEmployeeId, year],
    );
    const filterByYear = requestedYear !== undefined;
    const requests = await client.query<RequestRow>(
      filterByYear
        ? `SELECT ${requestColumns} ${requestFrom}
           WHERE r.employee_id=$1 AND (date_part('year',r.start_date)=$2 OR date_part('year',r.end_date)=$2)
           ORDER BY r.start_date DESC, r.created_at DESC LIMIT 100`
        : `SELECT ${requestColumns} ${requestFrom}
           WHERE r.employee_id=$1 ORDER BY r.start_date DESC, r.created_at DESC LIMIT 50`,
      filterByYear ? [targetEmployeeId, year] : [targetEmployeeId],
    );
    const total = (
      await client.query<{ n: number }>(
        filterByYear
          ? "SELECT count(*)::int AS n FROM leave_request r WHERE r.employee_id=$1 AND (date_part('year',r.start_date)=$2 OR date_part('year',r.end_date)=$2)"
          : "SELECT count(*)::int AS n FROM leave_request r WHERE r.employee_id=$1",
        filterByYear ? [targetEmployeeId, year] : [targetEmployeeId],
      )
    ).rows[0]!.n;
    const calendar = await personalCalendar(
      client,
      `${year}-01-01`,
      `${year + 1}-12-31`,
      targetLocationId,
    );
    return {
      year,
      today,
      calendar,
      balances: balances.rows.map((b) => ({
        ...b,
        available:
          b.annualDays === null ? null : b.annualDays - b.used - b.pending,
      })),
      requests: requests.rows.map((row) =>
        this.present(actor, row, today, runtime.leaveCancellationEnabled),
      ),
      total,
    };
  }

  async approvals(
    actor: Principal,
    query: LeaveApprovalsQuery = {},
  ): Promise<LeaveApprovals> {
    this.platform.require(actor, "leave.approve");
    const approveScope = scopeFor(actor, "leave.approve");
    return scoped(this.platform.pool, actor, async (client) => {
      const [today, runtime] = await Promise.all([
        this.today(client),
        readRuntimeSettings(client, actor.tenantId, actor.entityId),
      ]);
      const limit = query.limit ?? 100;
      const offset = query.offset ?? 0;

      const scopeParams: unknown[] = [actor.employeeId];
      const scopeDirClauses = ["d.id<>$1", "d.status IN ('active','notice')"];
      if (approveScope === "team") {
        scopeDirClauses.push("d.manager_id=$1");
      }
      const facetRows = await client.query<{
        departments: string[] | null;
        locations: string[] | null;
        managers: Array<{ id: string; name: string }> | null;
      }>(
        `SELECT
           array_remove(array_agg(DISTINCT d.department ORDER BY d.department), NULL) AS departments,
           array_remove(array_agg(DISTINCT d.location ORDER BY d.location), NULL) AS locations,
           coalesce(
             jsonb_agg(DISTINCT jsonb_build_object('id', mgr.id, 'name', mgr.name))
             FILTER (WHERE mgr.id IS NOT NULL),
             '[]'::jsonb
           ) AS managers
         FROM employee_directory d
         LEFT JOIN employee_directory mgr ON mgr.id = d.manager_id
         WHERE ${scopeDirClauses.join(" AND ")}`,
        scopeParams,
      );

      const filterClauses = ["r.employee_id<>$1"];
      if (approveScope === "team") {
        filterClauses.push("d.manager_id=$1");
      }
      const filterParams: unknown[] = [actor.employeeId];
      const pushParam = (value: unknown) => {
        filterParams.push(value);
        return `$${filterParams.length}`;
      };
      if (query.q) {
        const p = pushParam(`%${query.q}%`);
        filterClauses.push(
          `(d.name ILIKE ${p} OR coalesce(d.code,'') ILIKE ${p} OR d.department ILIKE ${p} OR coalesce(d.location,'') ILIKE ${p} OR t.name ILIKE ${p} OR t.code ILIKE ${p})`,
        );
      }
      if (query.department) {
        const p = pushParam(query.department);
        filterClauses.push(`d.department=${p}`);
      }
      if (query.managerId) {
        const p = pushParam(query.managerId);
        filterClauses.push(`d.manager_id=${p}`);
      }
      if (query.location) {
        const p = pushParam(query.location);
        filterClauses.push(`d.location=${p}`);
      }
      if (query.from) {
        const p = pushParam(query.from);
        filterClauses.push(`r.end_date >= ${p}::date`);
      }
      if (query.to) {
        const p = pushParam(query.to);
        filterClauses.push(`r.start_date <= ${p}::date`);
      }

      const baseWhere = filterClauses.join(" AND ");
      const wantPending = !query.state || query.state === "pending";
      const wantDecided = !query.state || query.state !== "pending";

      const limitParam = `$${filterParams.length + 1}`;
      const offsetParam = `$${filterParams.length + 2}`;

      const pending = wantPending
        ? await client.query<RequestRow>(
            `SELECT ${requestColumns} ${requestFrom}
             WHERE ${baseWhere} AND r.state='pending'
             ORDER BY r.start_date, r.created_at
             LIMIT ${limitParam} OFFSET ${offsetParam}`,
            [...filterParams, limit, offset],
          )
        : { rows: [] as RequestRow[] };

      const decidedStateClause =
        query.state && query.state !== "pending"
          ? `r.state = $${filterParams.length + 1}`
          : "r.state <> 'pending'";
      const decidedBaseParams =
        query.state && query.state !== "pending"
          ? [...filterParams, query.state]
          : filterParams;

      const decided = wantDecided
        ? await client.query<RequestRow>(
            `SELECT ${requestColumns} ${requestFrom}
             WHERE ${baseWhere} AND ${decidedStateClause}
             ORDER BY r.decided_at DESC NULLS LAST, r.created_at DESC
             LIMIT $${decidedBaseParams.length + 1} OFFSET $${decidedBaseParams.length + 2}`,
            [...decidedBaseParams, limit, offset],
          )
        : { rows: [] as RequestRow[] };

      const pendingCount = wantPending
        ? (
            await client.query<{ n: number }>(
              `SELECT count(*)::int AS n ${requestFrom} WHERE ${baseWhere} AND r.state='pending'`,
              filterParams,
            )
          ).rows[0]!.n
        : 0;
      const decidedCount = wantDecided
        ? (
            await client.query<{ n: number }>(
              `SELECT count(*)::int AS n ${requestFrom} WHERE ${baseWhere} AND ${decidedStateClause}`,
              decidedBaseParams,
            )
          ).rows[0]!.n
        : 0;

      const managers = (facetRows.rows[0]?.managers ?? []).sort((a, b) =>
        a.name.localeCompare(b.name),
      );

      return {
        pending: pending.rows.map((row) =>
          this.present(actor, row, today, runtime.leaveCancellationEnabled),
        ),
        decided: decided.rows.map((row) =>
          this.present(actor, row, today, runtime.leaveCancellationEnabled),
        ),
        pendingTotal: pendingCount,
        decidedTotal: decidedCount,
        limit,
        offset,
        facets: {
          departments: facetRows.rows[0]?.departments ?? [],
          locations: facetRows.rows[0]?.locations ?? [],
          managers,
        },
      };
    });
  }

  async create(
    actor: Principal,
    input: z.infer<typeof leaveRequestCreateSchema>,
    requestId: string,
  ): Promise<LeaveRequest> {
    this.platform.require(actor, "leave.request");
    const outcome = await this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const id = randomUUID();
        // The guard derives days, routing, state and version; placeholders are overwritten.
        await client.query(
          `INSERT INTO leave_request(id,tenant_id,entity_id,employee_id,leave_type_id,
            start_date,end_date,reason,days,state,approver,version,requested_by_actor)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,'pending','hr',1,$9)`,
          [
            id,
            actor.tenantId,
            actor.entityId,
            actor.employeeId,
            input.leaveTypeId,
            input.startDate,
            input.endDate,
            input.reason,
            actor.actorId,
          ],
        );
        const item = await this.read(client, actor, id);
        await audit(
          client,
          actor,
          "leave.requested",
          `leave:${id}:v1`,
          requestId,
          { details: { after: this.snapshot(item) } },
        );
        await this.event(client, actor, item, "leave.requested.v1");
        let recipients: Awaited<
          ReturnType<typeof lookupNotificationEmployees>
        > = [];
        if (
          item.state === "pending" &&
          (await isEmailNotificationsEnabled(client, actor))
        ) {
          const routedRes = await client.query<{ managerId: string | null }>(
            'SELECT manager_id AS "managerId" FROM leave_request WHERE id=$1',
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
        category: "leave_requested",
        rendered: buildLeaveRequestedEmail({
          employeeName: outcome.item.employeeName,
          leaveType: outcome.item.leaveType.name,
          startDate: outcome.item.startDate,
          endDate: outcome.item.endDate,
          days: outcome.item.days,
          portalUrl: portalLink(this.platform.config.APP_ORIGIN, "/leave"),
        }),
        correlationId: requestId,
      });
    }

    return outcome.item;
  }

  async cancel(
    actor: Principal,
    id: string,
    input: z.infer<typeof leaveCancelSchema>,
    requestId: string,
  ): Promise<LeaveRequest> {
    this.platform.require(actor, "leave.request");
    return this.transition(actor, id, input.version, requestId, {
      state: "cancelled",
      note: null,
      action: "leave.cancelled",
      event: "leave.cancelled.v1",
    });
  }

  async decide(
    actor: Principal,
    id: string,
    input: z.infer<typeof leaveDecisionSchema>,
    requestId: string,
  ): Promise<LeaveRequest> {
    this.platform.require(actor, "leave.approve");
    const approved = input.decision === "approve";
    return this.transition(actor, id, input.version, requestId, {
      state: approved ? "approved" : "rejected",
      note: input.note,
      action: approved ? "leave.approved" : "leave.rejected",
      event: approved ? "leave.approved.v1" : "leave.rejected.v1",
    });
  }

  private async transition(
    actor: Principal,
    id: string,
    version: number,
    requestId: string,
    change: {
      state: string;
      note: string | null;
      action: string;
      event: string;
    },
  ) {
    const outcome = await this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const locked = await client.query(
          "SELECT id FROM leave_request WHERE id=$1 FOR UPDATE",
          [id],
        );
        if (!locked.rows[0])
          throw new NotFoundException("This leave request is unavailable.");
        const previous = await this.read(client, actor, id);
        if (previous.version !== version)
          throw new ConflictException(
            "This request changed. Reload it before trying again.",
          );
        await client.query(
          "UPDATE leave_request SET state=$2, version=version+1, decision_note=$3 WHERE id=$1",
          [id, change.state, change.note],
        );
        const item = await this.read(client, actor, id);
        await audit(
          client,
          actor,
          change.action,
          `leave:${id}:v${item.version}`,
          requestId,
          {
            reason: change.note ?? undefined,
            details: {
              before: this.snapshot(previous),
              after: this.snapshot(item),
            },
          },
        );
        await this.event(client, actor, item, change.event);
        const recipients =
          (change.state === "approved" || change.state === "rejected") &&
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
      (change.state === "approved" || change.state === "rejected")
    ) {
      await dispatchWorkflowMail(this.mail, {
        recipients: outcome.recipients,
        excludeEmployeeId: actor.employeeId,
        category: "leave_decided",
        rendered: buildLeaveDecidedEmail({
          employeeName: outcome.item.employeeName,
          status: change.state,
          leaveType: outcome.item.leaveType.name,
          startDate: outcome.item.startDate,
          endDate: outcome.item.endDate,
          days: outcome.item.days,
          reason: change.note,
          portalUrl: portalLink(this.platform.config.APP_ORIGIN, "/leave"),
        }),
        correlationId: requestId,
      });
    }

    return outcome.item;
  }

  private async today(client: PoolClient) {
    const { rows } = await client.query<{ today: string }>(
      "SELECT to_char(leave_entity_today(),'YYYY-MM-DD') AS today",
    );
    return rows[0]!.today;
  }

  private async read(client: PoolClient, actor: Principal, id: string) {
    const { rows } = await client.query<RequestRow>(
      `SELECT ${requestColumns} ${requestFrom} WHERE r.id=$1`,
      [id],
    );
    if (!rows[0])
      throw new NotFoundException("This leave request is unavailable.");
    const [today, runtime] = await Promise.all([
      this.today(client),
      readRuntimeSettings(client, actor.tenantId, actor.entityId),
    ]);
    return this.present(
      actor,
      rows[0],
      today,
      runtime.leaveCancellationEnabled,
    );
  }

  private present(
    actor: Principal,
    row: RequestRow,
    today: string,
    cancellationEnabled = true,
  ): LeaveRequest {
    const { typeCode, typeName, routedManagerId, stillManaged, ...rest } = row;
    const mine = row.employeeId === actor.employeeId;
    const approve = scopeFor(actor, "leave.approve");
    return leaveRequestSchema.parse({
      ...rest,
      reason: mine || Boolean(approve) ? row.reason : "",
      leaveType: { code: typeCode, name: typeName },
      canCancel:
        cancellationEnabled &&
        mine &&
        Boolean(scopeFor(actor, "leave.request")) &&
        (row.state === "pending" ||
          (row.state === "approved" && row.startDate > today)),
      canDecide:
        !mine &&
        row.state === "pending" &&
        ((row.approver === "manager" &&
          approve === "team" &&
          routedManagerId === actor.employeeId) ||
          (row.approver === "hr" && approve === "entity") ||
          // HR decides manager-routed work whose manager has moved on.
          (row.approver === "manager" &&
            approve === "entity" &&
            !stillManaged)),
    });
  }

  private snapshot(item: LeaveRequest) {
    const { id, employeeId, leaveType, startDate, endDate, days, state } = item;
    return {
      id,
      employeeId,
      type: leaveType.code,
      startDate,
      endDate,
      days,
      state,
      version: item.version,
    };
  }

  private async event(
    client: PoolClient,
    actor: Principal,
    item: LeaveRequest,
    event: string,
  ) {
    await client.query(
      `INSERT INTO outbox_event(id,tenant_id,entity_id,event_type,aggregate_id,aggregate_version)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        randomUUID(),
        actor.tenantId,
        actor.entityId,
        event,
        item.id,
        item.version,
      ],
    );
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
