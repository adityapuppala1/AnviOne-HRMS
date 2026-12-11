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
  attendanceCorrectionSchema,
  attendanceRecordSchema,
  type AttendanceCorrection,
  type AttendanceDay,
  type AttendanceOverview,
  type AttendanceRecord,
  type AttendanceTeam,
  type attendanceCorrectionCreateSchema,
} from "@anvi/contracts";
import type { z } from "zod";
import type { PlatformStore } from "./platform.store";
import { personalCalendar } from "./calendar.store";

const correctionColumns = `c.id, c.employee_id AS "employeeId", d.name AS "employeeName",
  d.initials, d.department, d.manager_id AS "managerId", mgr.name AS "managerName",
  to_char(c.work_date,'YYYY-MM-DD') AS "workDate",
  to_char(c.check_in,'HH24:MI') AS "checkIn", to_char(c.check_out,'HH24:MI') AS "checkOut",
  c.reason, c.state, c.approver, c.manager_id AS "routedManagerId", c.version,
  to_char(c.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt",
  to_char(c.decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "decidedAt",
  c.decided_by_label AS "decidedBy", c.decision_note AS "decisionNote",
  EXISTS(SELECT 1 FROM employee m WHERE m.id=c.employee_id AND m.manager_id=c.manager_id) AS "stillManaged"`;
const correctionFrom = `FROM attendance_correction c
  JOIN employee_directory d ON d.id=c.employee_id
  LEFT JOIN employee_directory mgr ON mgr.id=d.manager_id`;
const recordColumns = `r.id, to_char(r.work_date,'YYYY-MM-DD') AS "workDate",
  to_char(r.check_in,'HH24:MI') AS "checkIn", to_char(r.check_out,'HH24:MI') AS "checkOut", r.version`;

type CorrectionRow = Omit<AttendanceCorrection, "canDecide" | "canCancel"> & {
  routedManagerId: string | null;
  managerId: string | null;
  managerName: string | null;
  stillManaged: boolean;
};
type CorrectionState = "approved" | "rejected" | "cancelled";
function shift(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function clockToMinutes(clock: string): number {
  const [h, m] = clock.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

// Database guards own punch stamping, correction routing and application.
// This store derives day status on read and commits audit and outbox records.
const ruleErrors: Record<string, (message: string) => Error> = {
  AT001: (m) => new ConflictException(m),
  AT003: (m) => new BadRequestException(m),
  AT004: (m) => new ConflictException(m),
  AT005: (m) => new ForbiddenException(m),
  AT006: (m) => new ForbiddenException(m),
  AT007: (m) => new ConflictException(m),
};

export class AttendanceStore {
  constructor(private readonly platform: PlatformStore) {}

  async overview(
    actor: Principal,
    month?: string,
  ): Promise<AttendanceOverview> {
    this.platform.require(actor, "attendance.self");
    return scoped(this.platform.pool, actor, async (client) => {
      const { today, now } = await this.clock(client);
      const record = await this.todayRecord(client, actor, today);

      let startDate: string;
      let endDate: string;
      const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
      if (month && monthPattern.test(month)) {
        startDate = `${month}-01`;
        const [y, m] = month.split("-").map(Number);
        const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
        endDate = `${month}-${String(lastDay).padStart(2, "0")}`;
      } else {
        startDate = shift(today, -29);
        endDate = today;
      }

      const calendar = await personalCalendar(client, startDate, endDate);
      const holidays = new Map(calendar.holidays.map((h) => [h.date, h.name]));
      const days = await client.query<{
        date: string;
        dow: number;
        checkIn: string | null;
        checkOut: string | null;
        minutes: number | null;
        hasOpen: boolean;
        sessionsCount: number | null;
        source: "web" | "correction" | null;
        leaveType: string | null;
        correctionPending: boolean;
        shiftCode: string | null;
        shiftName: string | null;
        shiftStart: string | null;
        shiftEnd: string | null;
        shiftBreak: number | null;
      }>(
        `WITH days AS (
           SELECT d::date AS day FROM generate_series($2::date,$3::date,interval '1 day') d),
         day_records AS (
           SELECT
             r.work_date,
             to_char(min(r.check_in), 'HH24:MI') AS first_check_in,
             to_char(CASE WHEN bool_or(r.check_out IS NULL) THEN NULL ELSE max(r.check_out) END, 'HH24:MI') AS last_check_out,
             sum(CASE WHEN r.check_out IS NOT NULL THEN (extract(epoch FROM r.check_out - r.check_in)/60)::int ELSE 0 END)::int AS total_minutes,
             bool_or(r.check_out IS NULL) AS has_open,
             count(*)::int AS sessions_count,
             CASE WHEN bool_or(r.source = 'correction') THEN 'correction' ELSE max(r.source) END AS source
           FROM attendance_record r
           WHERE r.employee_id = $1 AND r.work_date BETWEEN $2::date AND $3::date
           GROUP BY r.work_date
         )
         SELECT to_char(days.day,'YYYY-MM-DD') AS date, extract(isodow FROM days.day)::int AS dow,
           dr.first_check_in AS "checkIn", dr.last_check_out AS "checkOut",
           dr.total_minutes AS minutes,
           coalesce(dr.has_open, false) AS "hasOpen",
           dr.sessions_count AS "sessionsCount",
           dr.source,
           (SELECT t.name FROM leave_request l JOIN leave_type t ON t.id=l.leave_type_id
             WHERE l.employee_id=$1 AND l.state='approved'
               AND days.day BETWEEN l.start_date AND l.end_date LIMIT 1) AS "leaveType",
           EXISTS(SELECT 1 FROM attendance_correction c WHERE c.employee_id=$1
             AND c.work_date=days.day AND c.state='pending') AS "correctionPending",
           st.code AS "shiftCode",
           st.name AS "shiftName",
           to_char(st.start_time, 'HH24:MI') AS "shiftStart",
           to_char(st.end_time, 'HH24:MI') AS "shiftEnd",
           st.break_minutes AS "shiftBreak"
         FROM days
         LEFT JOIN day_records dr ON dr.work_date = days.day
         LEFT JOIN shf_assignment sa ON sa.employee_id=$1 AND sa.work_date=days.day AND sa.status='active'
         LEFT JOIN shf_template st ON st.id=sa.template_id
         ORDER BY days.day DESC`,
        [actor.employeeId, startDate, endDate],
      );
      const corrections = await client.query<CorrectionRow>(
        `SELECT ${correctionColumns} ${correctionFrom}
         WHERE c.employee_id=$1 ORDER BY c.created_at DESC LIMIT 30`,
        [actor.employeeId],
      );
      const correctionsTotal = (
        await client.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM attendance_correction c WHERE c.employee_id=$1",
          [actor.employeeId],
        )
      ).rows[0]!.n;

      let totalWorkedMinutes = 0;
      let presentDays = 0;
      let halfDays = 0;
      let absentDays = 0;
      let missingDays = 0;
      let leaveDays = 0;
      let holidayDays = 0;
      let weekendDays = 0;
      let lateDays = 0;

      const calculatedDays = days.rows.map(
        ({
          dow,
          shiftCode,
          shiftName,
          shiftStart,
          shiftEnd,
          shiftBreak,
          hasOpen,
          sessionsCount,
          ...day
        }) => {
          const holiday = holidays.get(day.date) ?? null;
          const status = this.status(
            { ...day, hasOpen: Boolean(hasOpen) },
            holiday,
            !calendar.workDays.includes(dow),
            today,
          );
          if (day.minutes) totalWorkedMinutes += day.minutes;
          if (status === "present") presentDays++;
          else if (status === "half_day") halfDays++;
          else if (status === "absent") absentDays++;
          else if (status === "incomplete" || status === "unaccounted")
            missingDays++;
          else if (status === "leave") leaveDays++;
          else if (status === "holiday") holidayDays++;
          else if (status === "weekend") weekendDays++;

          const isLate =
            Boolean(day.checkIn && shiftStart) &&
            clockToMinutes(day.checkIn!) > clockToMinutes(shiftStart!) + 30;
          const lateMinutes = isLate
            ? clockToMinutes(day.checkIn!) - clockToMinutes(shiftStart!)
            : 0;
          if (isLate) lateDays++;

          const shift =
            shiftCode && shiftName && shiftStart && shiftEnd
              ? {
                  code: shiftCode,
                  name: shiftName,
                  startTime: shiftStart,
                  endTime: shiftEnd,
                  breakMinutes: shiftBreak ?? 0,
                }
              : null;

          return {
            ...day,
            holiday,
            status,
            isLate,
            lateMinutes: isLate ? lateMinutes : null,
            sessionsCount: sessionsCount ?? undefined,
            shift,
          };
        },
      );

      const lateDeductionDays = Math.floor(lateDays / 3) * 0.5;
      const workedDays = presentDays + halfDays;
      const averageDailyMinutes =
        workedDays > 0 ? Math.round(totalWorkedMinutes / workedDays) : 0;

      return {
        today,
        now,
        record,
        days: calculatedDays,
        corrections: corrections.rows.map((row) => this.present(actor, row)),
        correctionsTotal,
        summary: {
          totalWorkedMinutes,
          averageDailyMinutes,
          presentDays,
          halfDays,
          absentDays,
          missingDays,
          leaveDays,
          holidayDays,
          weekendDays,
          lateDays,
          lateDeductionDays,
        },
        selectedMonth: month && monthPattern.test(month) ? month : undefined,
      };
    });
  }

  // Pending corrections visible to a reviewer, excluding their own.
  async pendingCorrections(actor: Principal): Promise<AttendanceCorrection[]> {
    this.platform.require(actor, "attendance.review");
    return scoped(this.platform.pool, actor, async (client) =>
      (await this.pendingRows(client, actor)).map((row) =>
        this.present(actor, row),
      ),
    );
  }

  private async pendingRows(client: PoolClient, actor: Principal) {
    const { rows } = await client.query<CorrectionRow>(
      `SELECT ${correctionColumns} ${correctionFrom}
       WHERE c.state='pending' AND c.employee_id<>$1
       ORDER BY c.work_date, c.created_at LIMIT 100`,
      [actor.employeeId],
    );
    return rows;
  }

  async team(actor: Principal, targetDate?: string): Promise<AttendanceTeam> {
    this.platform.require(actor, "attendance.review");
    return scoped(this.platform.pool, actor, async (client) => {
      const { today } = await this.clock(client);
      const datePattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
      const queryDate =
        targetDate && datePattern.test(targetDate) ? targetDate : today;
      const isToday = queryDate === today;

      const week = await client.query<{ days: number[] }>(
        "SELECT days FROM work_week",
      );
      const isoDay = new Date(`${queryDate}T00:00:00Z`).getUTCDay() || 7;
      const weekend = !(week.rows[0]?.days ?? [1, 2, 3, 4, 5]).includes(isoDay);
      const people = await client.query<{
        employeeId: string;
        name: string;
        initials: string;
        department: string;
        managerId: string | null;
        managerName: string | null;
        checkIn: string | null;
        checkOut: string | null;
        minutes: number | null;
        hasOpen: boolean;
        shiftName: string | null;
        shiftStart: string | null;
        onLeave: boolean;
        onHoliday: boolean;
      }>(
        `WITH day_records AS (
           SELECT
             r.employee_id,
             to_char(min(r.check_in), 'HH24:MI') AS first_check_in,
             to_char(CASE WHEN bool_or(r.check_out IS NULL) THEN NULL ELSE max(r.check_out) END, 'HH24:MI') AS last_check_out,
             sum(CASE WHEN r.check_out IS NOT NULL THEN (extract(epoch FROM r.check_out - r.check_in)/60)::int ELSE 0 END)::int AS total_minutes,
             bool_or(r.check_out IS NULL) AS has_open
           FROM attendance_record r
           WHERE r.work_date = $2
           GROUP BY r.employee_id
         )
         SELECT d.id AS "employeeId", d.name, d.initials, d.department,
           d.manager_id AS "managerId", mgr.name AS "managerName",
           dr.first_check_in AS "checkIn", dr.last_check_out AS "checkOut",
           dr.total_minutes AS minutes,
           coalesce(dr.has_open, false) AS "hasOpen",
           st.name AS "shiftName",
           to_char(st.start_time, 'HH24:MI') AS "shiftStart",
           EXISTS(SELECT 1 FROM leave_request l WHERE l.employee_id=d.id AND l.state='approved'
             AND $2::date BETWEEN l.start_date AND l.end_date) AS "onLeave",
           EXISTS(SELECT 1 FROM holiday h WHERE h.active AND h.holiday_date=$2
             AND (h.location_id IS NULL OR h.location_id=d.location_id)) AS "onHoliday"
         FROM employee_directory d
         LEFT JOIN employee_directory mgr ON mgr.id = d.manager_id
         LEFT JOIN day_records dr ON dr.employee_id = d.id
         LEFT JOIN shf_assignment sa ON sa.employee_id = d.id AND sa.work_date = $2 AND sa.status = 'active'
         LEFT JOIN shf_template st ON st.id = sa.template_id
         WHERE d.id<>$1 AND d.status IN ('active','notice')
         ORDER BY d.name, d.id`,
        [actor.employeeId, queryDate],
      );
      const pending = await this.pendingRows(client, actor);
      const decided = await client.query<CorrectionRow>(
        `SELECT ${correctionColumns} ${correctionFrom}
         WHERE c.state<>'pending' AND c.employee_id<>$1
         ORDER BY c.decided_at DESC LIMIT 20`,
        [actor.employeeId],
      );
      const totals = (
        await client.query<{ pending: number; decided: number }>(
          `SELECT count(*) FILTER (WHERE c.state='pending')::int AS pending,
             count(*) FILTER (WHERE c.state<>'pending')::int AS decided
           FROM attendance_correction c WHERE c.employee_id<>$1`,
          [actor.employeeId],
        )
      ).rows[0]!;
      return {
        date: queryDate,
        today,
        people: people.rows.map(
          ({
            onLeave,
            onHoliday,
            hasOpen,
            shiftName,
            shiftStart,
            ...person
          }) => {
            const isLate =
              Boolean(person.checkIn && shiftStart) &&
              clockToMinutes(person.checkIn!) >
                clockToMinutes(shiftStart!) + 30;
            return {
              ...person,
              shiftName: shiftName ?? null,
              isLate,
              status: this.presence(
                person,
                hasOpen,
                onLeave,
                onHoliday,
                weekend,
                isToday,
              ),
            };
          },
        ),
        pending: pending.map((row) => this.present(actor, row)),
        decided: decided.rows.map((row) => this.present(actor, row)),
        pendingTotal: totals.pending,
        decidedTotal: totals.decided,
      };
    });
  }

  async checkIn(
    actor: Principal,
    requestId: string,
  ): Promise<AttendanceRecord> {
    this.platform.require(actor, "attendance.self");
    return this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const id = randomUUID();
        // The guard stamps date and time from the server clock; placeholders are overwritten.
        await client.query(
          `INSERT INTO attendance_record(id,tenant_id,entity_id,employee_id,work_date,check_in,source,version)
           VALUES ($1,$2,$3,$4,CURRENT_DATE,'00:00','web',1)`,
          [id, actor.tenantId, actor.entityId, actor.employeeId],
        );
        const record = await this.readRecord(client, id);
        await audit(
          client,
          actor,
          "attendance.checked_in",
          `attendance:${id}:v1`,
          requestId,
          { details: { after: record } },
        );
        await this.event(client, actor, id, 1, "attendance.checked_in.v1");
        return record;
      }),
    );
  }

  async checkOut(
    actor: Principal,
    version: number,
    requestId: string,
  ): Promise<AttendanceRecord> {
    this.platform.require(actor, "attendance.self");
    return this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const { today } = await this.clock(client);
        const locked = await client.query<{
          id: string;
          version: number;
          check_out: string | null;
        }>(
          `SELECT id, version, to_char(check_out, 'HH24:MI') AS check_out FROM attendance_record
           WHERE employee_id=$1 AND work_date=$2
           ORDER BY (check_out IS NULL) DESC, check_in DESC LIMIT 1 FOR UPDATE`,
          [actor.employeeId, today],
        );
        const row = locked.rows[0];
        if (!row) throw new NotFoundException("Check in before checking out.");
        if (row.check_out !== null) {
          throw new ConflictException(
            "You have already checked out of this session. Clock in to begin a new session.",
          );
        }
        if (row.version !== version)
          throw new ConflictException(
            "Your attendance changed. Reload before trying again.",
          );
        const previous = await this.readRecord(client, row.id);
        await client.query(
          "UPDATE attendance_record SET check_out=check_in, version=version+1 WHERE id=$1",
          [row.id],
        );
        const record = await this.readRecord(client, row.id);
        await audit(
          client,
          actor,
          "attendance.checked_out",
          `attendance:${row.id}:v${record.version}`,
          requestId,
          { details: { before: previous, after: record } },
        );
        await this.event(
          client,
          actor,
          row.id,
          record.version,
          "attendance.checked_out.v1",
        );
        return record;
      }),
    );
  }

  async requestCorrection(
    actor: Principal,
    input: z.infer<typeof attendanceCorrectionCreateSchema>,
    requestId: string,
  ): Promise<AttendanceCorrection> {
    this.platform.require(actor, "attendance.self");
    return this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const id = randomUUID();
        await client.query(
          `INSERT INTO attendance_correction(id,tenant_id,entity_id,employee_id,work_date,
             check_in,check_out,reason,state,approver,version,requested_by_actor)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending','hr',1,$9)`,
          [
            id,
            actor.tenantId,
            actor.entityId,
            actor.employeeId,
            input.workDate,
            input.checkIn,
            input.checkOut,
            input.reason,
            actor.actorId,
          ],
        );
        const item = await this.readCorrection(client, actor, id);
        await audit(
          client,
          actor,
          "attendance.correction_requested",
          `attendance-correction:${id}:v1`,
          requestId,
          { details: { after: this.snapshot(item) } },
        );
        await this.event(
          client,
          actor,
          id,
          1,
          "attendance.correction_requested.v1",
        );
        return item;
      }),
    );
  }

  cancelCorrection(
    actor: Principal,
    id: string,
    version: number,
    requestId: string,
  ) {
    this.platform.require(actor, "attendance.self");
    return this.transition(actor, id, version, requestId, "cancelled", null);
  }

  decideCorrection(
    actor: Principal,
    id: string,
    input: {
      version: number;
      decision: "approve" | "reject";
      note: string | null;
    },
    requestId: string,
  ) {
    this.platform.require(actor, "attendance.review");
    return this.transition(
      actor,
      id,
      input.version,
      requestId,
      input.decision === "approve" ? "approved" : "rejected",
      input.note,
    );
  }

  private transition(
    actor: Principal,
    id: string,
    version: number,
    requestId: string,
    state: CorrectionState,
    note: string | null,
  ): Promise<AttendanceCorrection> {
    return this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const locked = await client.query(
          "SELECT id FROM attendance_correction WHERE id=$1 FOR UPDATE",
          [id],
        );
        if (!locked.rows[0])
          throw new NotFoundException("This correction is unavailable.");
        const previous = await this.readCorrection(client, actor, id);
        if (previous.version !== version)
          throw new ConflictException(
            "This correction changed. Reload it before trying again.",
          );
        await client.query(
          "UPDATE attendance_correction SET state=$2, version=version+1, decision_note=$3 WHERE id=$1",
          [id, state, note],
        );
        const item = await this.readCorrection(client, actor, id);
        await audit(
          client,
          actor,
          `attendance.correction_${state}`,
          `attendance-correction:${id}:v${item.version}`,
          requestId,
          {
            reason: note ?? undefined,
            details: {
              before: this.snapshot(previous),
              after: this.snapshot(item),
            },
          },
        );
        await this.event(
          client,
          actor,
          id,
          item.version,
          `attendance.correction_${state}.v1`,
        );
        return item;
      }),
    );
  }

  private status(
    day: {
      date: string;
      checkIn: string | null;
      checkOut: string | null;
      minutes: number | null;
      hasOpen?: boolean;
      leaveType: string | null;
    },
    holiday: string | null,
    weekend: boolean,
    today: string,
  ): AttendanceDay["status"] {
    if (day.hasOpen || (day.checkIn && !day.checkOut)) {
      return day.date === today ? "in_progress" : "incomplete";
    }
    if (day.checkIn && day.checkOut) {
      const mins = day.minutes ?? 0;
      if (mins >= 480) return "present";
      return "half_day";
    }
    if (day.leaveType) return "leave";
    if (holiday) return "holiday";
    if (weekend) return "weekend";
    return day.date === today ? "not_started" : "absent";
  }

  private presence(
    person: {
      checkIn: string | null;
      checkOut: string | null;
      minutes: number | null;
    },
    hasOpen: boolean,
    onLeave: boolean,
    onHoliday: boolean,
    weekend: boolean,
    isToday: boolean,
  ): AttendanceTeam["people"][number]["status"] {
    if (isToday) {
      if (hasOpen) return "in";
      if (person.checkOut) {
        return (person.minutes ?? 0) >= 480 ? "done" : "half_day";
      }
      if (onLeave) return "leave";
      if (onHoliday) return "holiday";
      return weekend ? "weekend" : "not_in";
    } else {
      if (person.checkOut) {
        return (person.minutes ?? 0) >= 480 ? "done" : "half_day";
      }
      if (onLeave) return "leave";
      if (onHoliday) return "holiday";
      if (weekend) return "weekend";
      return "absent";
    }
  }

  private async clock(client: PoolClient) {
    const { rows } = await client.query<{ today: string; now: string }>(
      `SELECT to_char(attendance_entity_now(),'YYYY-MM-DD') AS today,
         to_char(attendance_entity_now(),'HH24:MI') AS now`,
    );
    return rows[0]!;
  }

  private async todayRecord(
    client: PoolClient,
    actor: Principal,
    today: string,
  ) {
    const { rows } = await client.query(
      `SELECT ${recordColumns} FROM attendance_record r
       WHERE r.employee_id=$1 AND r.work_date=$2
       ORDER BY (r.check_out IS NULL) DESC, r.check_in DESC LIMIT 1`,
      [actor.employeeId, today],
    );
    return rows[0] ? attendanceRecordSchema.parse(rows[0]) : null;
  }

  private async readRecord(client: PoolClient, id: string) {
    const { rows } = await client.query(
      `SELECT ${recordColumns} FROM attendance_record r WHERE r.id=$1`,
      [id],
    );
    if (!rows[0])
      throw new NotFoundException("This attendance record is unavailable.");
    return attendanceRecordSchema.parse(rows[0]);
  }

  private async readCorrection(
    client: PoolClient,
    actor: Principal,
    id: string,
  ) {
    const { rows } = await client.query<CorrectionRow>(
      `SELECT ${correctionColumns} ${correctionFrom} WHERE c.id=$1`,
      [id],
    );
    if (!rows[0])
      throw new NotFoundException("This correction is unavailable.");
    return this.present(actor, rows[0]);
  }

  private present(actor: Principal, row: CorrectionRow): AttendanceCorrection {
    const { routedManagerId, stillManaged, ...rest } = row;
    const mine = row.employeeId === actor.employeeId;
    const review = scopeFor(actor, "attendance.review");
    return attendanceCorrectionSchema.parse({
      ...rest,
      canCancel:
        mine &&
        row.state === "pending" &&
        Boolean(scopeFor(actor, "attendance.self")),
      canDecide:
        !mine &&
        row.state === "pending" &&
        ((row.approver === "manager" &&
          review === "team" &&
          routedManagerId === actor.employeeId) ||
          (row.approver === "hr" && review === "entity") ||
          // HR decides manager-routed work whose manager has moved on.
          (row.approver === "manager" && review === "entity" && !stillManaged)),
    });
  }

  private snapshot(item: AttendanceCorrection) {
    const { id, employeeId, workDate, checkIn, checkOut, state, version } =
      item;
    return { id, employeeId, workDate, checkIn, checkOut, state, version };
  }

  private async event(
    client: PoolClient,
    actor: Principal,
    aggregateId: string,
    version: number,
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
        aggregateId,
        version,
      ],
    );
  }

  private async rules<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error && typeof error === "object" && "code" in error) {
        if (error.code === "23505")
          throw new ConflictException(
            "constraint" in error &&
              error.constraint === "attendance_correction_pending_key"
              ? "A correction for this day is already awaiting a decision."
              : "You have already checked in today.",
          );
        if (
          typeof error.code === "string" &&
          error.code in ruleErrors &&
          "message" in error &&
          typeof error.message === "string"
        )
          throw ruleErrors[error.code]!(`${error.message}.`);
      }
      throw error;
    }
  }
}
