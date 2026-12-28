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
  attendanceCheckInAttemptSchema,
  attendanceCorrectionSchema,
  attendanceRecordSchema,
  type AttendanceCheckInAttempt,
  type AttendanceCorrection,
  type AttendanceDay,
  type AttendanceGeoInput,
  type AttendanceOverview,
  type AttendancePunchLocation,
  type AttendanceRecord,
  type AttendanceTeam,
  type AttendanceTeamQuery,
  type attendanceCorrectionCreateSchema,
} from "@anvi/contracts";
import type { z } from "zod";
import {
  evaluateCheckInGeolocation,
  normalizeGeoInput,
  type GeoPolicySettings,
} from "./geo";
import type { PlatformStore } from "./platform.store";
import { readRuntimeSettings, type FullGeoSettingsRow } from "./settings.store";
import { personalCalendar } from "./calendar.store";
import { MailService } from "./mail.service";
import {
  buildAttendanceCorrectionDecidedEmail,
  buildAttendanceCorrectionRequestedEmail,
} from "./mail.workflow.templates";
import {
  dispatchWorkflowMail,
  isEmailNotificationsEnabled,
  lookupNotificationEmployees,
  lookupRoleNotificationRecipients,
  portalLink,
} from "./mail.notifier";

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
  to_char(r.check_in,'HH24:MI') AS "checkIn", to_char(r.check_out,'HH24:MI') AS "checkOut", r.version,
  r.check_in_lat, r.check_in_lng, r.check_in_accuracy, r.check_in_loc_status,
  to_char(r.check_in_captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS check_in_captured_at,
  r.check_out_lat, r.check_out_lng, r.check_out_accuracy, r.check_out_loc_status,
  to_char(r.check_out_captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS check_out_captured_at`;

interface LocationColumns {
  check_in_lat: number | null;
  check_in_lng: number | null;
  check_in_accuracy: number | null;
  check_in_loc_status: AttendancePunchLocation["permissionStatus"];
  check_in_captured_at: string | null;
  check_out_lat: number | null;
  check_out_lng: number | null;
  check_out_accuracy: number | null;
  check_out_loc_status: AttendancePunchLocation["permissionStatus"];
  check_out_captured_at: string | null;
}

function buildPunchLocation(
  lat: number | null | undefined,
  lng: number | null | undefined,
  acc: number | null | undefined,
  status: AttendancePunchLocation["permissionStatus"] | null | undefined,
  capturedAt: string | null | undefined,
): AttendancePunchLocation | null {
  const effectiveStatus = status ?? "not_requested";
  if (
    effectiveStatus === "not_requested" &&
    (lat === null || lat === undefined) &&
    (lng === null || lng === undefined)
  ) {
    return null;
  }
  return {
    latitude: lat ?? null,
    longitude: lng ?? null,
    accuracyMeters: acc ?? null,
    permissionStatus: effectiveStatus,
    capturedAt: capturedAt ?? null,
  };
}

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
  private readonly mail: MailService;
  constructor(
    private readonly platform: PlatformStore,
    mail?: MailService,
  ) {
    this.mail = mail ?? new MailService(platform.config);
  }

  async overview(
    actor: Principal,
    month?: string,
  ): Promise<AttendanceOverview> {
    this.platform.require(actor, "attendance.self");
    return scoped(this.platform.pool, actor, (client) =>
      this.buildEmployeeOverview(
        client,
        actor,
        actor.employeeId,
        undefined,
        month,
        true,
      ),
    );
  }

  async employeeOverview(
    actor: Principal,
    employeeId: string,
    month?: string,
  ): Promise<AttendanceOverview> {
    this.platform.require(actor, "attendance.review");
    if (month && !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) {
      throw new BadRequestException("Month must use YYYY-MM format.");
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
          "This employee's attendance is unavailable.",
        );
      }
      const reviewScope = scopeFor(actor, "attendance.review");
      if (
        reviewScope === "team" &&
        target.id !== actor.employeeId &&
        target.managerId !== actor.employeeId
      ) {
        throw new ForbiddenException(
          "You can only inspect attendance for your direct reports.",
        );
      }
      return this.buildEmployeeOverview(
        client,
        actor,
        target.id,
        target.locationId,
        month,
        false,
      );
    });
  }

  private async buildEmployeeOverview(
    client: PoolClient,
    actor: Principal,
    targetEmployeeId: string,
    targetLocationId: string | null | undefined,
    month?: string,
    includeTodayRecord = false,
  ): Promise<AttendanceOverview> {
    const { today, now } = await this.clock(client);
    const runtime = await readRuntimeSettings(
      client,
      actor.tenantId,
      actor.entityId,
    );
    const record = includeTodayRecord
      ? await this.todayRecord(client, actor, today)
      : null;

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

    const calendar = await personalCalendar(
      client,
      startDate,
      endDate,
      targetLocationId,
    );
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
      isWfh: boolean;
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
         EXISTS(SELECT 1 FROM wfh_request w WHERE w.employee_id=$1
           AND w.work_date=days.day AND w.state='approved') AS "isWfh",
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
      [targetEmployeeId, startDate, endDate],
    );

    const sessionsRes = await client.query<
      {
        id: string;
        workDate: string;
        checkIn: string;
        checkOut: string | null;
        minutes: number | null;
        source: "web" | "correction";
      } & LocationColumns
    >(
      `SELECT r.id,
         to_char(r.work_date,'YYYY-MM-DD') AS "workDate",
         to_char(r.check_in,'HH24:MI') AS "checkIn",
         to_char(r.check_out,'HH24:MI') AS "checkOut",
         CASE WHEN r.check_out IS NOT NULL THEN (extract(epoch FROM r.check_out - r.check_in)/60)::int ELSE NULL END AS minutes,
         r.source,
         r.check_in_lat, r.check_in_lng, r.check_in_accuracy, r.check_in_loc_status,
         to_char(r.check_in_captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS check_in_captured_at,
         r.check_out_lat, r.check_out_lng, r.check_out_accuracy, r.check_out_loc_status,
         to_char(r.check_out_captured_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS check_out_captured_at
       FROM attendance_record r
       WHERE r.employee_id=$1 AND r.work_date BETWEEN $2::date AND $3::date
       ORDER BY r.work_date DESC, r.check_in ASC`,
      [targetEmployeeId, startDate, endDate],
    );
    const sessionsByDate = new Map<
      string,
      Array<{
        id: string;
        checkIn: string;
        checkOut: string | null;
        minutes: number | null;
        source: "web" | "correction";
        checkInLocation: AttendancePunchLocation | null;
        checkOutLocation: AttendancePunchLocation | null;
      }>
    >();
    for (const session of sessionsRes.rows) {
      const list = sessionsByDate.get(session.workDate) ?? [];
      list.push({
        id: session.id,
        checkIn: session.checkIn,
        checkOut: session.checkOut,
        minutes: session.minutes,
        source: session.source,
        checkInLocation: buildPunchLocation(
          session.check_in_lat,
          session.check_in_lng,
          session.check_in_accuracy,
          session.check_in_loc_status,
          session.check_in_captured_at,
        ),
        checkOutLocation: buildPunchLocation(
          session.check_out_lat,
          session.check_out_lng,
          session.check_out_accuracy,
          session.check_out_loc_status,
          session.check_out_captured_at,
        ),
      });
      sessionsByDate.set(session.workDate, list);
    }

    const assignedShiftRes = await client.query<{
      code: string;
      name: string;
      startTime: string;
      endTime: string;
      breakMinutes: number;
    }>(
      `SELECT st.code, st.name,
         to_char(st.start_time,'HH24:MI') AS "startTime",
         to_char(st.end_time,'HH24:MI') AS "endTime",
         st.break_minutes AS "breakMinutes"
       FROM shf_assignment sa
       JOIN shf_template st ON st.id=sa.template_id
       WHERE sa.employee_id=$1 AND sa.status='active'
       ORDER BY (sa.work_date=$2::date) DESC, sa.work_date DESC
       LIMIT 1`,
      [targetEmployeeId, today],
    );

    const corrections = await client.query<CorrectionRow>(
      `SELECT ${correctionColumns} ${correctionFrom}
       WHERE c.employee_id=$1 ORDER BY c.created_at DESC LIMIT 50`,
      [targetEmployeeId],
    );
    const correctionsTotal = (
      await client.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM attendance_correction c WHERE c.employee_id=$1",
        [targetEmployeeId],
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
          runtime.fullDayMinutes,
          runtime.halfDayMinutes,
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

        const effectiveStart = shiftStart ?? runtime.workStartTime;
        const isLate =
          Boolean(day.checkIn && effectiveStart) &&
          clockToMinutes(day.checkIn!) >
            clockToMinutes(effectiveStart) + runtime.lateGraceMinutes;
        const lateMinutes = isLate
          ? clockToMinutes(day.checkIn!) - clockToMinutes(effectiveStart)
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

        const daySessions = sessionsByDate.get(day.date)?.map((s, idx) => ({
          ...s,
          isLate: idx === 0 ? isLate : false,
          lateMinutes: idx === 0 && isLate ? lateMinutes : null,
        }));
        const firstLocation = daySessions?.[0]?.checkInLocation ?? null;
        const closedSessions = daySessions?.filter((s) => s.checkOut !== null);
        const lastCheckOutLocation =
          !hasOpen && closedSessions && closedSessions.length > 0
            ? (closedSessions[closedSessions.length - 1]?.checkOutLocation ??
              null)
            : null;

        return {
          ...day,
          holiday,
          status,
          isLate,
          lateMinutes: isLate ? lateMinutes : null,
          sessionsCount: sessionsCount ?? undefined,
          sessions: daySessions,
          checkInLocation: firstLocation,
          checkOutLocation: lastCheckOutLocation,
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
      assignedShift: assignedShiftRes.rows[0] ?? null,
    };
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

  async team(
    actor: Principal,
    query: AttendanceTeamQuery = {},
  ): Promise<AttendanceTeam> {
    this.platform.require(actor, "attendance.review");
    const reviewScope = scopeFor(actor, "attendance.review");
    return scoped(this.platform.pool, actor, async (client) => {
      const { today } = await this.clock(client);
      const datePattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
      const queryDate =
        query.date && datePattern.test(query.date) ? query.date : today;
      const isToday = queryDate === today;

      const week = await client.query<{ days: number[] }>(
        "SELECT days FROM work_week",
      );
      const isoDay = new Date(`${queryDate}T00:00:00Z`).getUTCDay() || 7;
      const weekend = !(week.rows[0]?.days ?? [1, 2, 3, 4, 5]).includes(isoDay);

      // Build parameterized org-scope filters for employees and corrections.
      // Managers in "team" scope only see their direct reports in SQL regardless of directory visibility.
      const orgParams: unknown[] = [actor.employeeId];
      const orgClauses: string[] = [
        "d.id<>$1",
        "d.status IN ('active','notice')",
      ];
      if (reviewScope === "team") {
        orgClauses.push("d.manager_id=$1");
      }

      const scopeFacetWhere = orgClauses.join(" AND ");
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
         WHERE ${scopeFacetWhere}`,
        orgParams,
      );

      const filterClauses = [...orgClauses];
      const filterParams = [...orgParams];
      const pushParam = (value: unknown) => {
        filterParams.push(value);
        return `$${filterParams.length}`;
      };
      if (query.q) {
        const p = pushParam(`%${query.q}%`);
        filterClauses.push(
          `(d.name ILIKE ${p} OR coalesce(d.code,'') ILIKE ${p} OR coalesce(d.title,'') ILIKE ${p} OR d.department ILIKE ${p} OR coalesce(d.location,'') ILIKE ${p})`,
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
      const orgWhere = filterClauses.join(" AND ");
      const dateParam = pushParam(queryDate);

      const runtime = await readRuntimeSettings(
        client,
        actor.tenantId,
        actor.entityId,
      );
      const people = await client.query<
        {
          employeeId: string;
          employeeCode: string | null;
          name: string;
          initials: string;
          department: string;
          designation: string | null;
          location: string | null;
          managerId: string | null;
          managerName: string | null;
          checkIn: string | null;
          checkOut: string | null;
          minutes: number | null;
          hasOpen: boolean;
          sessionsCount: number | null;
          shiftName: string | null;
          shiftStart: string | null;
          leaveType: string | null;
          onHoliday: boolean;
          isWfh: boolean;
        } & LocationColumns
      >(
        `WITH day_records AS (
           SELECT
             r.employee_id,
             to_char(min(r.check_in), 'HH24:MI') AS first_check_in,
             to_char(CASE WHEN bool_or(r.check_out IS NULL) THEN NULL ELSE max(r.check_out) END, 'HH24:MI') AS last_check_out,
             sum(CASE WHEN r.check_out IS NOT NULL THEN (extract(epoch FROM r.check_out - r.check_in)/60)::int ELSE 0 END)::int AS total_minutes,
             bool_or(r.check_out IS NULL) AS has_open,
             count(*)::int AS sessions_count,
             (ARRAY_AGG(r.check_in_lat ORDER BY r.check_in ASC))[1] AS check_in_lat,
             (ARRAY_AGG(r.check_in_lng ORDER BY r.check_in ASC))[1] AS check_in_lng,
             (ARRAY_AGG(r.check_in_accuracy ORDER BY r.check_in ASC))[1] AS check_in_accuracy,
             (ARRAY_AGG(r.check_in_loc_status ORDER BY r.check_in ASC))[1] AS check_in_loc_status,
             to_char((ARRAY_AGG(r.check_in_captured_at ORDER BY r.check_in ASC))[1] AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS check_in_captured_at,
             (ARRAY_AGG(r.check_out_lat ORDER BY r.check_in DESC))[1] AS check_out_lat,
             (ARRAY_AGG(r.check_out_lng ORDER BY r.check_in DESC))[1] AS check_out_lng,
             (ARRAY_AGG(r.check_out_accuracy ORDER BY r.check_in DESC))[1] AS check_out_accuracy,
             (ARRAY_AGG(r.check_out_loc_status ORDER BY r.check_in DESC))[1] AS check_out_loc_status,
             to_char((ARRAY_AGG(r.check_out_captured_at ORDER BY r.check_in DESC))[1] AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS check_out_captured_at
           FROM attendance_record r
           WHERE r.work_date = ${dateParam}
           GROUP BY r.employee_id
         )
         SELECT d.id AS "employeeId", d.code AS "employeeCode", d.name, d.initials,
           d.department, d.title AS designation, d.location,
           d.manager_id AS "managerId", mgr.name AS "managerName",
           dr.first_check_in AS "checkIn", dr.last_check_out AS "checkOut",
           dr.total_minutes AS minutes,
           coalesce(dr.has_open, false) AS "hasOpen",
           dr.sessions_count AS "sessionsCount",
           dr.check_in_lat, dr.check_in_lng, dr.check_in_accuracy, dr.check_in_loc_status, dr.check_in_captured_at,
           dr.check_out_lat, dr.check_out_lng, dr.check_out_accuracy, dr.check_out_loc_status, dr.check_out_captured_at,
           st.name AS "shiftName",
           to_char(st.start_time, 'HH24:MI') AS "shiftStart",
           (SELECT t.name FROM leave_request l JOIN leave_type t ON t.id=l.leave_type_id
             WHERE l.employee_id=d.id AND l.state='approved'
               AND ${dateParam}::date BETWEEN l.start_date AND l.end_date LIMIT 1) AS "leaveType",
           EXISTS(SELECT 1 FROM holiday h WHERE h.active AND h.holiday_date=${dateParam}
             AND (h.location_id IS NULL OR h.location_id=d.location_id)) AS "onHoliday",
           EXISTS(SELECT 1 FROM wfh_request w WHERE w.employee_id=d.id
             AND w.work_date=${dateParam}::date AND w.state='approved') AS "isWfh"
         FROM employee_directory d
         LEFT JOIN employee_directory mgr ON mgr.id = d.manager_id
         LEFT JOIN day_records dr ON dr.employee_id = d.id
         LEFT JOIN shf_assignment sa ON sa.employee_id = d.id AND sa.work_date = ${dateParam} AND sa.status = 'active'
         LEFT JOIN shf_template st ON st.id = sa.template_id
         WHERE ${orgWhere}
         ORDER BY d.name, d.id`,
        filterParams,
      );

      const correctionParams = filterParams.slice(0, filterParams.length - 1);
      const pending = await client.query<CorrectionRow>(
        `SELECT ${correctionColumns} ${correctionFrom}
         WHERE c.state='pending' AND ${orgWhere}
         ORDER BY c.work_date, c.created_at LIMIT 100`,
        correctionParams,
      );
      const decided = await client.query<CorrectionRow>(
        `SELECT ${correctionColumns} ${correctionFrom}
         WHERE c.state<>'pending' AND ${orgWhere}
         ORDER BY c.decided_at DESC LIMIT 50`,
        correctionParams,
      );
      const totals = (
        await client.query<{ pending: number; decided: number }>(
          `SELECT count(*) FILTER (WHERE c.state='pending')::int AS pending,
             count(*) FILTER (WHERE c.state<>'pending')::int AS decided
           FROM attendance_correction c
           JOIN employee_directory d ON d.id=c.employee_id
           WHERE ${orgWhere}`,
          correctionParams,
        )
      ).rows[0]!;

      const mappedPeople = people.rows.map(
        ({
          leaveType,
          onHoliday,
          hasOpen,
          sessionsCount,
          shiftName,
          shiftStart,
          isWfh,
          check_in_lat,
          check_in_lng,
          check_in_accuracy,
          check_in_loc_status,
          check_in_captured_at,
          check_out_lat,
          check_out_lng,
          check_out_accuracy,
          check_out_loc_status,
          check_out_captured_at,
          ...person
        }) => {
          const effectiveStart = shiftStart ?? runtime.workStartTime;
          const isLate =
            Boolean(person.checkIn && effectiveStart) &&
            clockToMinutes(person.checkIn!) >
              clockToMinutes(effectiveStart) + runtime.lateGraceMinutes;
          const lateMinutes = isLate
            ? clockToMinutes(person.checkIn!) - clockToMinutes(effectiveStart)
            : null;
          const missingCheckout = Boolean(!isToday && hasOpen);
          return {
            ...person,
            shiftName: shiftName ?? null,
            leaveType: leaveType ?? null,
            isWfh,
            isLate,
            lateMinutes,
            sessionsCount: sessionsCount ?? 0,
            missingCheckout,
            checkInLocation: buildPunchLocation(
              check_in_lat,
              check_in_lng,
              check_in_accuracy,
              check_in_loc_status,
              check_in_captured_at,
            ),
            checkOutLocation: hasOpen
              ? null
              : buildPunchLocation(
                  check_out_lat,
                  check_out_lng,
                  check_out_accuracy,
                  check_out_loc_status,
                  check_out_captured_at,
                ),
            status: this.presence(
              person,
              hasOpen,
              Boolean(leaveType),
              onHoliday,
              weekend,
              isToday,
              runtime.fullDayMinutes,
              runtime.halfDayMinutes,
            ),
          };
        },
      );

      const summary = {
        total: mappedPeople.length,
        present: mappedPeople.filter(
          (p) => p.status === "in" || p.status === "done",
        ).length,
        halfDay: mappedPeople.filter((p) => p.status === "half_day").length,
        absent: mappedPeople.filter((p) => p.status === "absent").length,
        notIn: mappedPeople.filter((p) => p.status === "not_in").length,
        onLeave: mappedPeople.filter((p) => p.status === "leave").length,
        late: mappedPeople.filter((p) => p.isLate).length,
        missingCheckout: mappedPeople.filter((p) => p.missingCheckout).length,
        pendingCorrections: totals.pending,
      };

      const filteredPeople = query.status
        ? mappedPeople.filter((p) => {
            switch (query.status) {
              case "present":
                return p.status === "in" || p.status === "done";
              case "absent_or_not_in":
                return p.status === "absent" || p.status === "not_in";
              case "late":
                return p.isLate;
              case "missing_checkout":
                return p.missingCheckout;
              default:
                return p.status === query.status;
            }
          })
        : mappedPeople;

      const managers = (facetRows.rows[0]?.managers ?? []).sort((a, b) =>
        a.name.localeCompare(b.name),
      );

      return {
        date: queryDate,
        today,
        people: filteredPeople,
        pending: pending.rows.map((row) => this.present(actor, row)),
        decided: decided.rows.map((row) => this.present(actor, row)),
        pendingTotal: totals.pending,
        decidedTotal: totals.decided,
        summary,
        facets: {
          departments: facetRows.rows[0]?.departments ?? [],
          locations: facetRows.rows[0]?.locations ?? [],
          managers,
        },
      };
    });
  }

  async attempts(actor: Principal): Promise<AttendanceCheckInAttempt[]> {
    this.platform.require(actor, "attendance.review");
    return scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query(
        `SELECT a.id, a.employee_id AS "employeeId", d.name AS "employeeName",
           d.code AS "employeeCode", d.department,
           to_char(a.attempted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "attemptedAt",
           a.latitude, a.longitude, a.accuracy_meters AS "accuracyMeters",
           a.loc_status AS "locStatus", a.distance_meters AS "distanceMeters",
           a.allowed_radius_meters AS "allowedRadiusMeters",
           a.reason_code AS "reasonCode", a.reason_message AS "reasonMessage"
         FROM attendance_checkin_attempt a
         JOIN employee_directory d ON d.id = a.employee_id
         ORDER BY a.attempted_at DESC, a.id
         LIMIT 100`,
      );
      return rows.map((r) => attendanceCheckInAttemptSchema.parse(r));
    });
  }

  async checkIn(
    actor: Principal,
    input: { location?: AttendanceGeoInput },
    requestId: string,
  ): Promise<AttendanceRecord> {
    this.platform.require(actor, "attendance.self");
    const precheck = await scoped(this.platform.pool, actor, async (client) => {
      const runtime = await readRuntimeSettings(
        client,
        actor.tenantId,
        actor.entityId,
      );
      const { today } = await this.clock(client);
      if (!runtime.attendanceEnabled || !runtime.checkInOutEnabled) {
        const loc = normalizeGeoInput(input.location);
        const message =
          "Attendance check-in/check-out is currently disabled by HR settings.";
        await client.query(
          `INSERT INTO attendance_checkin_attempt(
             id, tenant_id, entity_id, employee_id, latitude, longitude,
             accuracy_meters, loc_status, distance_meters, allowed_radius_meters,
             reason_code, reason_message
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL,NULL,'disabled',$9)`,
          [
            randomUUID(),
            actor.tenantId,
            actor.entityId,
            actor.employeeId,
            loc.latitude,
            loc.longitude,
            loc.accuracyMeters,
            loc.permissionStatus,
            message,
          ],
        );
        return { blocked: message };
      }

      const [policyRes, wfhRes] = await Promise.all([
        client.query<{ policy: FullGeoSettingsRow | null }>(
          `SELECT get_checkin_geo_policy($1, $2) AS policy`,
          [actor.tenantId, actor.entityId],
        ),
        client.query<{ hasWfh: boolean }>(
          `SELECT EXISTS(
             SELECT 1 FROM wfh_request w
             WHERE w.employee_id = $1 AND w.work_date = $2::date AND w.state = 'approved'
           ) AS "hasWfh"`,
          [actor.employeeId, today],
        ),
      ]);

      const policy: GeoPolicySettings = policyRes.rows[0]?.policy ?? {
        officeLatitude: null,
        officeLongitude: null,
        allowedRadiusMeters: 200,
        maxGpsAccuracyMeters: 250,
        geofencingEnabled: false,
        geolocationRequired: false,
      };
      const hasApprovedWfh = Boolean(wfhRes.rows[0]?.hasWfh);
      const geoEval = evaluateCheckInGeolocation(
        input.location,
        policy,
        hasApprovedWfh,
      );

      if (!geoEval.allowed) {
        await client.query(
          `INSERT INTO attendance_checkin_attempt(
             id, tenant_id, entity_id, employee_id, latitude, longitude,
             accuracy_meters, loc_status, distance_meters, allowed_radius_meters,
             reason_code, reason_message
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            randomUUID(),
            actor.tenantId,
            actor.entityId,
            actor.employeeId,
            geoEval.location.latitude,
            geoEval.location.longitude,
            geoEval.location.accuracyMeters,
            geoEval.location.permissionStatus,
            geoEval.distanceMeters,
            geoEval.allowedRadiusMeters,
            geoEval.reasonCode!,
            geoEval.reasonMessage!,
          ],
        );
        return { blocked: geoEval.reasonMessage! };
      }

      return { blocked: null, location: geoEval.location };
    });

    if (precheck.blocked) {
      throw new ForbiddenException(precheck.blocked);
    }

    const loc = precheck.location!;
    return this.rules(() =>
      scoped(this.platform.pool, actor, async (client) => {
        const id = randomUUID();
        // The guard stamps date, time and captured timestamp from the server clock.
        await client.query(
          `INSERT INTO attendance_record(
             id, tenant_id, entity_id, employee_id, work_date, check_in, source, version,
             check_in_lat, check_in_lng, check_in_accuracy, check_in_loc_status
           ) VALUES ($1,$2,$3,$4,CURRENT_DATE,'00:00','web',1,$5,$6,$7,$8)`,
          [
            id,
            actor.tenantId,
            actor.entityId,
            actor.employeeId,
            loc.latitude,
            loc.longitude,
            loc.accuracyMeters,
            loc.permissionStatus,
          ],
        );
        const record = await this.readRecord(client, id);
        await audit(
          client,
          actor,
          "attendance.checked_in",
          `attendance:${id}:v1`,
          requestId,
          {
            details: {
              after: {
                id: record.id,
                workDate: record.workDate,
                checkIn: record.checkIn,
                version: record.version,
                locStatus: loc.permissionStatus,
              },
            },
          },
        );
        await this.event(client, actor, id, 1, "attendance.checked_in.v1");
        return record;
      }),
    );
  }

  async checkOut(
    actor: Principal,
    input: { version: number; location?: AttendanceGeoInput },
    requestId: string,
  ): Promise<AttendanceRecord> {
    this.platform.require(actor, "attendance.self");
    const loc = normalizeGeoInput(input.location);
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
        if (row.version !== input.version)
          throw new ConflictException(
            "Your attendance changed. Reload before trying again.",
          );
        const previous = await this.readRecord(client, row.id);
        await client.query(
          `UPDATE attendance_record
           SET check_out = check_in,
               version = version + 1,
               check_out_lat = $2,
               check_out_lng = $3,
               check_out_accuracy = $4,
               check_out_loc_status = $5
           WHERE id = $1`,
          [
            row.id,
            loc.latitude,
            loc.longitude,
            loc.accuracyMeters,
            loc.permissionStatus,
          ],
        );
        const record = await this.readRecord(client, row.id);
        await audit(
          client,
          actor,
          "attendance.checked_out",
          `attendance:${row.id}:v${record.version}`,
          requestId,
          {
            details: {
              before: {
                id: previous.id,
                checkIn: previous.checkIn,
                checkOut: previous.checkOut,
                version: previous.version,
              },
              after: {
                id: record.id,
                checkIn: record.checkIn,
                checkOut: record.checkOut,
                version: record.version,
                locStatus: loc.permissionStatus,
              },
            },
          },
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
    const outcome = await this.rules(() =>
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
        let recipients: Awaited<
          ReturnType<typeof lookupNotificationEmployees>
        > = [];
        if (
          item.state === "pending" &&
          (await isEmailNotificationsEnabled(client, actor))
        ) {
          const routedRes = await client.query<{ managerId: string | null }>(
            'SELECT manager_id AS "managerId" FROM attendance_correction WHERE id=$1',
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
        category: "attendance_correction_requested",
        rendered: buildAttendanceCorrectionRequestedEmail({
          employeeName: outcome.item.employeeName,
          workDate: outcome.item.workDate,
          requestedAction: `${outcome.item.checkIn ?? "—"} → ${outcome.item.checkOut ?? "—"}`,
          portalUrl: portalLink(this.platform.config.APP_ORIGIN, "/attendance"),
        }),
        correlationId: requestId,
      });
    }

    return outcome.item;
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

  private async transition(
    actor: Principal,
    id: string,
    version: number,
    requestId: string,
    state: CorrectionState,
    note: string | null,
  ): Promise<AttendanceCorrection> {
    const outcome = await this.rules(() =>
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
        category: "attendance_correction_decided",
        rendered: buildAttendanceCorrectionDecidedEmail({
          employeeName: outcome.item.employeeName,
          workDate: outcome.item.workDate,
          status: state,
          reason: note,
          portalUrl: portalLink(this.platform.config.APP_ORIGIN, "/attendance"),
        }),
        correlationId: requestId,
      });
    }

    return outcome.item;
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
    fullDayMinutes = 480,
    halfDayMinutes = 240,
  ): AttendanceDay["status"] {
    if (day.hasOpen || (day.checkIn && !day.checkOut)) {
      return day.date === today ? "in_progress" : "incomplete";
    }
    if (day.checkIn && day.checkOut) {
      const mins = day.minutes ?? 0;
      if (mins >= fullDayMinutes) return "present";
      if (mins >= halfDayMinutes) return "half_day";
      return "absent";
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
    fullDayMinutes = 480,
    halfDayMinutes = 240,
  ): AttendanceTeam["people"][number]["status"] {
    if (isToday) {
      if (hasOpen) return "in";
      if (person.checkOut) {
        const mins = person.minutes ?? 0;
        if (mins >= fullDayMinutes) return "done";
        if (mins >= halfDayMinutes) return "half_day";
        return "absent";
      }
      if (onLeave) return "leave";
      if (onHoliday) return "holiday";
      return weekend ? "weekend" : "not_in";
    } else {
      if (person.checkOut) {
        const mins = person.minutes ?? 0;
        if (mins >= fullDayMinutes) return "done";
        if (mins >= halfDayMinutes) return "half_day";
        return "absent";
      }
      if (onLeave) return "leave";
      if (onHoliday) return "holiday";
      if (weekend) return "weekend";
      return "absent";
    }
  }

  private parseRecordRow(
    row: {
      id: string;
      workDate: string;
      checkIn: string;
      checkOut: string | null;
      version: number;
    } & LocationColumns,
  ): AttendanceRecord {
    return attendanceRecordSchema.parse({
      id: row.id,
      workDate: row.workDate,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      version: row.version,
      checkInLocation: buildPunchLocation(
        row.check_in_lat,
        row.check_in_lng,
        row.check_in_accuracy,
        row.check_in_loc_status,
        row.check_in_captured_at,
      ),
      checkOutLocation: buildPunchLocation(
        row.check_out_lat,
        row.check_out_lng,
        row.check_out_accuracy,
        row.check_out_loc_status,
        row.check_out_captured_at,
      ),
    });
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
    const { rows } = await client.query<
      {
        id: string;
        workDate: string;
        checkIn: string;
        checkOut: string | null;
        version: number;
      } & LocationColumns
    >(
      `SELECT ${recordColumns} FROM attendance_record r
       WHERE r.employee_id=$1 AND r.work_date=$2
       ORDER BY (r.check_out IS NULL) DESC, r.check_in DESC LIMIT 1`,
      [actor.employeeId, today],
    );
    return rows[0] ? this.parseRecordRow(rows[0]) : null;
  }

  private async readRecord(client: PoolClient, id: string) {
    const { rows } = await client.query<
      {
        id: string;
        workDate: string;
        checkIn: string;
        checkOut: string | null;
        version: number;
      } & LocationColumns
    >(`SELECT ${recordColumns} FROM attendance_record r WHERE r.id=$1`, [id]);
    if (!rows[0])
      throw new NotFoundException("This attendance record is unavailable.");
    return this.parseRecordRow(rows[0]);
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
