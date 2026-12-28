import { useState } from "react";
import { ArrowRight } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { CalendarBlank } from "@phosphor-icons/react/dist/csr/CalendarBlank";
import { CalendarCheck } from "@phosphor-icons/react/dist/csr/CalendarCheck";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { Clock } from "@phosphor-icons/react/dist/csr/Clock";
import { AirplaneTilt } from "@phosphor-icons/react/dist/csr/AirplaneTilt";
import { Moon } from "@phosphor-icons/react/dist/csr/Moon";
import { Sun } from "@phosphor-icons/react/dist/csr/Sun";
import { X } from "@phosphor-icons/react/dist/csr/X";
import {
  BadgeWithDot,
  Button,
  EmptyBlock,
  ErrorState,
  LoadingState,
  StatCard,
  StatusBadge,
} from "@anvi/ui";
import type {
  AttendanceCorrection,
  AttendanceDayStatus,
  AttendancePunchLocation,
  LeaveRequest,
  LeaveState,
} from "@anvi/contracts";
import { useEmployeeAttendance, useEmployeeLeave } from "../lib/api";
import { formatPunchCoordinates, googleMapsUrl } from "../lib/geolocation";
import { attendanceCopy } from "../lib/copy/attendance";
import { leaveCopy } from "../lib/copy/leave";
import { usePreferences } from "../lib/preferences";
import "../routes/leave.css";
import "../routes/attendance.css";

const dayLabels: Record<AttendanceDayStatus, string> = attendanceCopy.dayLabels;
const correctionLabels: Record<AttendanceCorrection["state"], string> =
  attendanceCopy.correctionLabels;

const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
const longDate = (iso: string) =>
  at(iso).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
const shortDate = (iso: string) =>
  at(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
const cardDate = (iso: string) =>
  at(iso).toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const formatClock12h = (clock: string | null) => {
  if (!clock) return "—";
  const [hRaw, mRaw] = clock.split(":").map(Number);
  if (hRaw === undefined || mRaw === undefined || Number.isNaN(hRaw))
    return clock;
  const period = hRaw >= 12 ? "PM" : "AM";
  const h12 = hRaw % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${String(mRaw).padStart(2, "0")} ${period}`;
};
const range = (start: string, end: string) =>
  start === end ? shortDate(start) : `${shortDate(start)} – ${shortDate(end)}`;
const duration = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;

function dayStatusBadgeColor(
  status: AttendanceDayStatus,
): "success" | "warning" | "error" | "brand" | "gray" {
  switch (status) {
    case "present":
      return "success";
    case "half_day":
    case "in_progress":
    case "incomplete":
      return "warning";
    case "absent":
    case "unaccounted":
      return "error";
    case "leave":
      return "brand";
    default:
      return "gray";
  }
}

function PunchLocationBadge({
  loc,
}: {
  loc: AttendancePunchLocation | null | undefined;
}) {
  if (!loc) return <span>Not captured</span>;
  const label = formatPunchCoordinates(loc);
  const flagged =
    loc.permissionStatus === "denied" ||
    loc.permissionStatus === "timeout" ||
    loc.permissionStatus === "unavailable";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "6px",
        color: flagged ? "#b45309" : undefined,
      }}
    >
      <span>{label}</span>
      {loc.latitude !== null && loc.longitude !== null && (
        <a
          href={googleMapsUrl(loc.latitude, loc.longitude)}
          target="_blank"
          rel="noreferrer"
          className="text-link"
          style={{ fontSize: "12px" }}
        >
          Open in Google Maps
        </a>
      )}
    </span>
  );
}

function stateColor(state: LeaveState) {
  return state === "approved"
    ? "success"
    : state === "pending"
      ? "warning"
      : state === "rejected"
        ? "error"
        : "gray";
}

export function EmployeeAttendanceLeavePanel({
  employeeId,
  canViewAttendance,
  canViewLeave,
}: {
  employeeId: string;
  canViewAttendance: boolean;
  canViewLeave: boolean;
}) {
  const { reduceMotion } = usePreferences();
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    new Date().toISOString().slice(0, 7),
  );
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [showFullDetails, setShowFullDetails] = useState(false);
  const [selectedYear, setSelectedYear] = useState<number | undefined>(
    undefined,
  );

  const attendanceQuery = useEmployeeAttendance(
    employeeId,
    selectedMonth,
    canViewAttendance,
  );
  const leaveQuery = useEmployeeLeave(employeeId, selectedYear, canViewLeave);

  function stepMonth(delta: number) {
    const [y, m] = selectedMonth.split("-").map(Number);
    const target = new Date(Date.UTC(y!, m! - 1 + delta, 1));
    const nextMonth = `${target.getUTCFullYear()}-${String(
      target.getUTCMonth() + 1,
    ).padStart(2, "0")}`;
    setSelectedMonth(nextMonth);
    setSelectedDate("");
    setShowFullDetails(false);
  }

  const activeMonthTitle = at(`${selectedMonth}-01`).toLocaleDateString(
    "en-IN",
    {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    },
  );

  return (
    <div style={{ display: "grid", gap: "22px" }}>
      {canViewAttendance && (
        <section
          aria-labelledby="profile-attendance-heading"
          style={{ display: "grid", gap: "18px" }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <div>
              <h2 id="profile-attendance-heading">Monthly Attendance</h2>
              <p className="section-description" style={{ margin: "4px 0 0" }}>
                Daily attendance, punch sessions, assigned shift and correction
                history (read-only).
              </p>
              {attendanceQuery.data?.assignedShift && (
                <p
                  style={{
                    margin: "6px 0 0",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "var(--brand-ink)",
                  }}
                >
                  Assigned Shift: {attendanceQuery.data.assignedShift.name} (
                  {attendanceQuery.data.assignedShift.startTime} –{" "}
                  {attendanceQuery.data.assignedShift.endTime}
                  {attendanceQuery.data.assignedShift.breakMinutes
                    ? ` · ${attendanceQuery.data.assignedShift.breakMinutes}m break`
                    : ""}
                  )
                </p>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <Button
                variant="secondary"
                onPress={() => stepMonth(-1)}
                aria-label="Previous month"
              >
                &larr; Prev
              </Button>
              <strong
                style={{
                  fontSize: "14px",
                  minWidth: "130px",
                  textAlign: "center",
                }}
              >
                {activeMonthTitle}
              </strong>
              <Button
                variant="secondary"
                onPress={() => stepMonth(1)}
                aria-label="Next month"
              >
                Next &rarr;
              </Button>
            </div>
          </div>

          {attendanceQuery.error ? (
            <ErrorState
              message={attendanceQuery.error.message}
              onRetry={() => void attendanceQuery.refetch()}
            />
          ) : !attendanceQuery.data ? (
            <LoadingState />
          ) : (
            (() => {
              const att = attendanceQuery.data;
              const summary = att.summary;
              const day =
                att.days.find((d) => d.date === selectedDate) ??
                att.days.find((d) => d.date === att.today) ??
                att.days[0];
              const dayShift = day?.shift ?? att.assignedShift;

              return (
                <>
                  {summary && (
                    <div className="attendance-kpi-grid">
                      <StatCard
                        label="Present"
                        value={summary.presentDays}
                        hint="Full working days"
                        icon={Check}
                        animate={!reduceMotion}
                      />
                      <StatCard
                        label="Half-day"
                        value={summary.halfDays}
                        hint="Under 8 hours"
                        icon={Clock}
                        animate={!reduceMotion}
                      />
                      <StatCard
                        label="Absent"
                        value={summary.absentDays}
                        hint="Unrecorded workdays"
                        icon={X}
                        animate={!reduceMotion}
                      />
                      <StatCard
                        label="On leave"
                        value={summary.leaveDays}
                        hint="Approved leave days"
                        icon={AirplaneTilt}
                        animate={!reduceMotion}
                      />
                      <StatCard
                        label="Holidays"
                        value={summary.holidayDays}
                        hint="Applicable holidays"
                        icon={Sun}
                        animate={!reduceMotion}
                      />
                      <StatCard
                        label="Late arrivals"
                        value={summary.lateDays}
                        hint="> 30m after shift start"
                        icon={Clock}
                        animate={!reduceMotion}
                      />
                      <StatCard
                        label="Working hours"
                        value={
                          Math.round((summary.totalWorkedMinutes / 60) * 10) /
                          10
                        }
                        hint={
                          summary.totalWorkedMinutes > 0
                            ? `${duration(summary.totalWorkedMinutes)} · Avg ${duration(summary.averageDailyMinutes)}/day`
                            : "No hours recorded"
                        }
                        icon={CalendarBlank}
                        animate={!reduceMotion}
                      />
                    </div>
                  )}

                  {att.days.length > 0 &&
                    day &&
                    (() => {
                      const daysAsc = [...att.days].reverse();
                      const firstDate = at(daysAsc[0]!.date);
                      const startPad = firstDate.getUTCDay();
                      const leadingDays: Array<{ date: string; num: number }> =
                        [];
                      for (let i = startPad; i > 0; i--) {
                        const d = new Date(firstDate);
                        d.setUTCDate(firstDate.getUTCDate() - i);
                        leadingDays.push({
                          date: d.toISOString().slice(0, 10),
                          num: d.getUTCDate(),
                        });
                      }
                      const totalCells = leadingDays.length + daysAsc.length;
                      const trailingCount = (7 - (totalCells % 7)) % 7;
                      const lastDate = at(daysAsc[daysAsc.length - 1]!.date);
                      const trailingDays: Array<{ date: string; num: number }> =
                        [];
                      for (let i = 1; i <= trailingCount; i++) {
                        const d = new Date(lastDate);
                        d.setUTCDate(lastDate.getUTCDate() + i);
                        trailingDays.push({
                          date: d.toISOString().slice(0, 10),
                          num: d.getUTCDate(),
                        });
                      }

                      return (
                        <>
                          <div className="monitoring-calendar-split">
                            <div className="monitoring-calendar-card">
                              <div
                                className="monitoring-weekdays"
                                aria-hidden="true"
                              >
                                {[
                                  "Sun",
                                  "Mon",
                                  "Tue",
                                  "Wed",
                                  "Thu",
                                  "Fri",
                                  "Sat",
                                ].map((wd) => (
                                  <span key={wd}>{wd}</span>
                                ))}
                              </div>
                              <div className="monitoring-cal-grid">
                                {leadingDays.map((ld) => (
                                  <button
                                    key={ld.date}
                                    type="button"
                                    disabled
                                    className="monitoring-cal-cell is-outside"
                                    tabIndex={-1}
                                    aria-hidden="true"
                                  >
                                    <span>{ld.num}</span>
                                    <span className="monitoring-cal-dot" />
                                  </button>
                                ))}
                                {daysAsc.map((d) => (
                                  <button
                                    key={d.date}
                                    type="button"
                                    className={`monitoring-cal-cell status-${d.status} ${
                                      d.date === day.date ? "is-selected" : ""
                                    }`}
                                    aria-pressed={d.date === day.date}
                                    aria-label={attendanceCopy.month.cellLabel(
                                      longDate(d.date),
                                      dayLabels[d.status],
                                      d.correctionPending,
                                    )}
                                    onClick={() => {
                                      setSelectedDate(d.date);
                                    }}
                                  >
                                    <span>{at(d.date).getUTCDate()}</span>
                                    <span
                                      className={`monitoring-cal-dot status-${d.status}`}
                                      aria-hidden="true"
                                    />
                                    {d.correctionPending && (
                                      <i
                                        className="monitoring-cal-pending"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                ))}
                                {trailingDays.map((td) => (
                                  <button
                                    key={td.date}
                                    type="button"
                                    disabled
                                    className="monitoring-cal-cell is-outside"
                                    tabIndex={-1}
                                    aria-hidden="true"
                                  >
                                    <span>{td.num}</span>
                                    <span className="monitoring-cal-dot" />
                                  </button>
                                ))}
                              </div>
                              <ul
                                className="monitoring-cal-legend"
                                aria-label={attendanceCopy.month.legend}
                              >
                                {(
                                  [
                                    "present",
                                    "half_day",
                                    "absent",
                                    "leave",
                                    "holiday",
                                    "incomplete",
                                    "weekend",
                                  ] as const
                                ).map((status) => (
                                  <li key={status}>
                                    <span
                                      className={`monitoring-cal-dot status-${status}`}
                                    />
                                    {dayLabels[status]}
                                  </li>
                                ))}
                              </ul>
                            </div>

                            <aside
                              className="monitoring-selected-card"
                              aria-label="Selected date attendance summary"
                            >
                              <div className="monitoring-selected-head">
                                <span
                                  className="monitoring-selected-icon"
                                  aria-hidden="true"
                                >
                                  <CalendarBlank size={18} weight="bold" />
                                </span>
                                <div>
                                  <h3 className="monitoring-selected-date">
                                    {cardDate(day.date)}
                                  </h3>
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "6px",
                                      flexWrap: "wrap",
                                    }}
                                  >
                                    <BadgeWithDot
                                      color={dayStatusBadgeColor(day.status)}
                                      size="sm"
                                    >
                                      {dayLabels[day.status]}
                                    </BadgeWithDot>
                                    {day.isWfh && (
                                      <StatusBadge color="brand" size="sm">
                                        WFH
                                      </StatusBadge>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <dl className="monitoring-selected-rows">
                                <div className="monitoring-selected-row">
                                  <dt>
                                    <Clock size={15} />
                                    Check In
                                  </dt>
                                  <dd>
                                    {formatClock12h(day.checkIn)}
                                    {day.isLate && (
                                      <span className="attendance-late-badge">
                                        Late
                                        {day.lateMinutes
                                          ? ` (+${day.lateMinutes}m)`
                                          : ""}
                                      </span>
                                    )}
                                  </dd>
                                </div>
                                <div className="monitoring-selected-row">
                                  <dt>
                                    <Moon size={15} />
                                    Check Out
                                  </dt>
                                  <dd>
                                    {day.checkOut
                                      ? formatClock12h(day.checkOut)
                                      : day.checkIn
                                        ? "Missing"
                                        : "—"}
                                  </dd>
                                </div>
                                <div className="monitoring-selected-row">
                                  <dt>
                                    <CalendarBlank size={15} />
                                    Shift
                                  </dt>
                                  <dd>{dayShift ? dayShift.name : "—"}</dd>
                                </div>
                                <div className="monitoring-selected-row">
                                  <dt>
                                    <Clock size={15} />
                                    Hours
                                  </dt>
                                  <dd>
                                    {day.minutes !== null
                                      ? duration(day.minutes)
                                      : "—"}
                                  </dd>
                                </div>
                                <div className="monitoring-selected-row">
                                  <dt>Check-in loc</dt>
                                  <dd>
                                    <PunchLocationBadge
                                      loc={day.checkInLocation}
                                    />
                                  </dd>
                                </div>
                                <div className="monitoring-selected-row">
                                  <dt>Check-out loc</dt>
                                  <dd>
                                    <PunchLocationBadge
                                      loc={day.checkOutLocation}
                                    />
                                  </dd>
                                </div>
                              </dl>

                              <button
                                type="button"
                                className="monitoring-details-toggle"
                                aria-expanded={showFullDetails}
                                onClick={() => setShowFullDetails((v) => !v)}
                              >
                                {showFullDetails
                                  ? "Hide full details"
                                  : "View full details"}
                                <ArrowRight size={15} weight="bold" />
                              </button>
                            </aside>
                          </div>

                          {showFullDetails && (
                            <div className="monitoring-full-details">
                              <div
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  flexWrap: "wrap",
                                  gap: "8px",
                                }}
                              >
                                <strong>{longDate(day.date)}</strong>
                                <span
                                  style={{
                                    fontSize: "12.5px",
                                    color: "var(--muted)",
                                  }}
                                >
                                  {attendanceCopy.detail.summary({
                                    label: dayLabels[day.status],
                                    leaveType: day.leaveType,
                                    holiday: day.holiday,
                                    checkIn: day.checkIn,
                                    checkOut: day.checkOut,
                                    duration:
                                      day.minutes !== null
                                        ? duration(day.minutes)
                                        : null,
                                    corrected: day.source === "correction",
                                  })}
                                </span>
                              </div>
                              {dayShift && (
                                <p
                                  style={{
                                    margin: 0,
                                    fontSize: "13px",
                                    color: "var(--brand-ink)",
                                    fontWeight: 500,
                                  }}
                                >
                                  Scheduled Shift: {dayShift.name} (
                                  {dayShift.startTime} – {dayShift.endTime}
                                  {dayShift.breakMinutes
                                    ? ` · ${dayShift.breakMinutes}m break`
                                    : ""}
                                  )
                                </p>
                              )}
                              {day.sessions && day.sessions.length > 0 ? (
                                <div>
                                  <p
                                    style={{
                                      margin: "4px 0 0",
                                      fontSize: "12px",
                                      fontWeight: 600,
                                      color: "var(--muted)",
                                    }}
                                  >
                                    Punch sessions ({day.sessions.length})
                                  </p>
                                  <ul className="monitoring-sessions-list">
                                    {day.sessions.map((s, idx) => (
                                      <li
                                        key={s.id}
                                        className="monitoring-session-row"
                                        style={{ flexWrap: "wrap", gap: "8px" }}
                                      >
                                        <div
                                          style={{
                                            display: "grid",
                                            gap: "4px",
                                          }}
                                        >
                                          <span>
                                            <strong>Session {idx + 1}:</strong>{" "}
                                            {formatClock12h(s.checkIn)} –{" "}
                                            {s.checkOut
                                              ? formatClock12h(s.checkOut)
                                              : "Not checked out"}
                                          </span>
                                          {(s.checkInLocation ||
                                            s.checkOutLocation) && (
                                            <div
                                              style={{
                                                fontSize: "12px",
                                                color: "var(--muted)",
                                                display: "grid",
                                                gap: "2px",
                                              }}
                                            >
                                              <div>
                                                In:{" "}
                                                <PunchLocationBadge
                                                  loc={s.checkInLocation}
                                                />
                                              </div>
                                              {s.checkOut && (
                                                <div>
                                                  Out:{" "}
                                                  <PunchLocationBadge
                                                    loc={s.checkOutLocation}
                                                  />
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                        <span
                                          style={{
                                            display: "flex",
                                            alignItems: "center",
                                            gap: "8px",
                                          }}
                                        >
                                          <span>
                                            {s.minutes !== null
                                              ? duration(s.minutes)
                                              : "Open"}
                                          </span>
                                          <StatusBadge color="gray" size="sm">
                                            {s.source === "correction"
                                              ? "Correction"
                                              : "Web"}
                                          </StatusBadge>
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              ) : (
                                <p
                                  style={{
                                    margin: 0,
                                    fontSize: "13px",
                                    color: "var(--muted)",
                                  }}
                                >
                                  No punch sessions recorded for this date.
                                </p>
                              )}
                            </div>
                          )}
                        </>
                      );
                    })()}

                  <div className="panel leave-requests">
                    <div className="panel-heading">
                      <div>
                        <h3>Attendance Correction History</h3>
                        <p>Past and pending attendance correction requests.</p>
                      </div>
                    </div>
                    {att.corrections.length === 0 ? (
                      <EmptyBlock
                        icon={Check}
                        title="No attendance corrections"
                        description="This employee has not submitted any attendance corrections."
                      />
                    ) : (
                      <ol className="leave-list attendance-corrections">
                        {att.corrections.map((c) => (
                          <li key={c.id} className="leave-item">
                            <div className="leave-item-body">
                              <div className="leave-item-head">
                                <strong>
                                  {shortDate(c.workDate)} · {c.checkIn} to{" "}
                                  {c.checkOut}
                                </strong>
                                <BadgeWithDot
                                  color={stateColor(c.state)}
                                  size="sm"
                                >
                                  {correctionLabels[c.state]}
                                </BadgeWithDot>
                              </div>
                              <p className="leave-reason">{c.reason}</p>
                              {c.decidedBy && c.state !== "cancelled" && (
                                <p className="leave-decision">
                                  {attendanceCopy.item.decidedBy(
                                    correctionLabels[c.state],
                                    c.decidedBy,
                                    c.decisionNote,
                                  )}
                                </p>
                              )}
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </>
              );
            })()
          )}
        </section>
      )}

      {canViewLeave && (
        <section
          aria-labelledby="profile-leave-heading"
          style={{ display: "grid", gap: "18px" }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <div>
              <h2 id="profile-leave-heading">
                Leave Balances & History{" "}
                {leaveQuery.data ? `(${leaveQuery.data.year})` : ""}
              </h2>
              <p className="section-description" style={{ margin: "4px 0 0" }}>
                Annual allocations, used and pending leave, upcoming approved
                leave, and request history.
              </p>
            </div>
            {leaveQuery.data && (
              <div
                style={{ display: "flex", alignItems: "center", gap: "8px" }}
              >
                <Button
                  variant="secondary"
                  onPress={() =>
                    setSelectedYear((y) => (y ?? leaveQuery.data!.year) - 1)
                  }
                  aria-label="Previous year"
                >
                  &larr; {leaveQuery.data.year - 1}
                </Button>
                <strong style={{ fontSize: "14px", padding: "0 6px" }}>
                  {leaveQuery.data.year}
                </strong>
                <Button
                  variant="secondary"
                  onPress={() =>
                    setSelectedYear((y) => (y ?? leaveQuery.data!.year) + 1)
                  }
                  aria-label="Next year"
                >
                  {leaveQuery.data.year + 1} &rarr;
                </Button>
              </div>
            )}
          </div>

          {leaveQuery.error ? (
            <ErrorState
              message={leaveQuery.error.message}
              onRetry={() => void leaveQuery.refetch()}
            />
          ) : !leaveQuery.data ? (
            <LoadingState />
          ) : (
            (() => {
              const lv = leaveQuery.data;
              const upcomingApproved = lv.requests.filter(
                (r) => r.state === "approved" && r.endDate >= lv.today,
              );
              return (
                <div className="monitoring-leave-grid">
                  <article className="monitoring-leave-card">
                    <div className="monitoring-leave-card-head">
                      <h3>Balanced Leaves</h3>
                      <p>
                        Annual, used, pending &amp; available for {lv.year}.
                      </p>
                    </div>
                    <div className="monitoring-leave-card-body">
                      <ul className="monitoring-balance-list">
                        {lv.balances.map((b) => (
                          <li key={b.id} className="monitoring-balance-item">
                            <div className="monitoring-balance-item-top">
                              <span>
                                <strong>{b.code}</strong> · {b.name}
                              </span>
                              <strong>
                                {b.available === null
                                  ? b.paid
                                    ? "Unlimited"
                                    : "Unpaid"
                                  : `${b.available} left`}
                              </strong>
                            </div>
                            <div className="monitoring-balance-item-meta">
                              <span>
                                Annual:{" "}
                                {b.annualDays === null
                                  ? "No cap"
                                  : `${b.annualDays}d`}
                              </span>
                              <span>Used: {b.used}d</span>
                              <span>Pending: {b.pending}d</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </article>

                  <article className="monitoring-leave-card">
                    <div className="monitoring-leave-card-head">
                      <h3>Approved Upcoming Leaves</h3>
                      <p>
                        Approved time off from {shortDate(lv.today)} onward.
                      </p>
                    </div>
                    <div className="monitoring-leave-card-body">
                      {upcomingApproved.length === 0 ? (
                        <EmptyBlock
                          icon={CalendarCheck}
                          title="No upcoming approved leaves"
                          description="No approved leave is currently scheduled ahead."
                        />
                      ) : (
                        <ol className="leave-list">
                          {upcomingApproved.map((r) => (
                            <LeaveHistoryRow key={r.id} request={r} />
                          ))}
                        </ol>
                      )}
                    </div>
                  </article>

                  <article className="monitoring-leave-card">
                    <div className="monitoring-leave-card-head">
                      <h3>Leave History ({lv.year})</h3>
                      <p>
                        Showing {lv.requests.length} of {lv.total} requests.
                      </p>
                    </div>
                    <div className="monitoring-leave-card-body">
                      {lv.requests.length === 0 ? (
                        <EmptyBlock
                          icon={AirplaneTilt}
                          title="No leave applications"
                          description={`No leave requests found for ${lv.year}.`}
                        />
                      ) : (
                        <ol className="leave-list">
                          {lv.requests.map((r) => (
                            <LeaveHistoryRow key={r.id} request={r} />
                          ))}
                        </ol>
                      )}
                    </div>
                  </article>
                </div>
              );
            })()
          )}
        </section>
      )}
    </div>
  );
}

function LeaveHistoryRow({ request }: { request: LeaveRequest }) {
  return (
    <li className={`leave-item leave-${request.state}`}>
      <div className="leave-item-body">
        <div className="leave-item-head">
          <strong>
            {request.leaveType.code} · {request.leaveType.name} —{" "}
            {range(request.startDate, request.endDate)} (
            {leaveCopy.days(request.days)})
          </strong>
          <BadgeWithDot color={stateColor(request.state)} size="sm">
            {leaveCopy.states[request.state]}
          </BadgeWithDot>
        </div>
        {request.reason && <p className="leave-reason">{request.reason}</p>}
        {request.decidedBy && (
          <p className="leave-decision">
            {leaveCopy.list.decision(
              leaveCopy.states[request.state],
              request.decidedBy,
              request.decisionNote,
            )}
          </p>
        )}
      </div>
    </li>
  );
}
