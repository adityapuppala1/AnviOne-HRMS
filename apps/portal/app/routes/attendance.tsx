import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { AirplaneTilt } from "@phosphor-icons/react/dist/csr/AirplaneTilt";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { Clock } from "@phosphor-icons/react/dist/csr/Clock";
import { House } from "@phosphor-icons/react/dist/csr/House";
import { MapPin } from "@phosphor-icons/react/dist/csr/MapPin";
import { SignIn } from "@phosphor-icons/react/dist/csr/SignIn";
import { SignOut } from "@phosphor-icons/react/dist/csr/SignOut";
import { UsersThree } from "@phosphor-icons/react/dist/csr/UsersThree";
import { WarningCircle } from "@phosphor-icons/react/dist/csr/WarningCircle";
import { X } from "@phosphor-icons/react/dist/csr/X";
import {
  Avatar,
  BadgeWithDot,
  Button,
  CollectionView,
  DetailFields,
  DialogPanel,
  EmptyBlock,
  ErrorState,
  LoadingState,
  PageHeader,
  Select,
  StatCard,
  Input,
  TextArea,
  UTabs,
} from "@anvi/ui";
import type {
  AttendanceCorrection,
  AttendanceDay,
  AttendanceDayStatus,
  AttendanceOverview,
  AttendancePunchLocation,
  AttendanceTeam,
  AttendanceTeamStatusFilter,
  WfhRequest,
} from "@anvi/contracts";
import {
  api,
  useAttendance,
  useAttendanceAttempts,
  useAttendanceTeam,
  useRuntimeSettings,
  useWfh,
} from "../lib/api";
import {
  captureCurrentLocation,
  formatPunchCoordinates,
  googleMapsUrl,
} from "../lib/geolocation";
import {
  ORG_ALL,
  OrgFilterBar,
  collectOrgOptions,
} from "../components/org-filter-bar";
import { attendanceCopy as text } from "../lib/copy/attendance";
import { usePreferences } from "../lib/preferences";
import { useWorkspace } from "./workspace";
// Shared form, card and list styles come from the leave screen.
import "./leave.css";
import "./attendance.css";

const dayLabels: Record<AttendanceDayStatus, string> = text.dayLabels;
const presenceLabels: Record<
  AttendanceTeam["people"][number]["status"],
  string
> = text.presenceLabels;
const correctionLabels: Record<AttendanceCorrection["state"], string> =
  text.correctionLabels;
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
const toMinutes = (clock: string) => {
  const [h, m] = clock.split(":").map(Number);
  return h! * 60 + m!;
};
const duration = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;

type Send = (path: string, body: unknown) => Promise<unknown>;

export default function Attendance() {
  const { me } = useWorkspace();
  const canSelf = me.permissions.includes("attendance.self");
  const canReview = me.permissions.includes("attendance.review");
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [teamDate, setTeamDate] = useState<string>("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [managerFilter, setManagerFilter] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    AttendanceTeamStatusFilter | ""
  >("");
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQ(searchInput.trim()), 200);
    return () => clearTimeout(id);
  }, [searchInput]);
  const effectiveQ = searchInput.trim() === "" ? "" : debouncedQ;
  const mine = useAttendance(canSelf, selectedMonth || undefined);
  const team = useAttendanceTeam(canReview, {
    date: teamDate || undefined,
    q: effectiveQ || undefined,
    department: deptFilter || undefined,
    managerId: managerFilter || undefined,
    location: locationFilter || undefined,
    status: statusFilter || undefined,
  });
  const client = useQueryClient();
  const { reduceMotion } = usePreferences();
  if (!canSelf && !canReview) return <ErrorState message={text.noAccess} />;
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["attendance"] }),
      client.invalidateQueries({ queryKey: ["wfh"] }),
    ]);
  };
  const send: Send = (path, body) =>
    api(path, z.unknown(), {
      method: "POST",
      headers: { "X-CSRF-Token": me.csrfToken },
      body: JSON.stringify(body),
    });
  const waiting = team.data?.pending.filter((c) => c.canDecide).length;

  function stepMonth(delta: number) {
    const today = mine.data?.today ?? new Date().toISOString().slice(0, 10);
    const base = selectedMonth || today.slice(0, 7);
    const [y, m] = base.split("-").map(Number);
    const target = new Date(Date.UTC(y!, m! - 1 + delta, 1));
    const newMonth = `${target.getUTCFullYear()}-${String(
      target.getUTCMonth() + 1,
    ).padStart(2, "0")}`;
    setSelectedMonth(newMonth);
  }

  const stats =
    canSelf && mine.data
      ? {
          present: mine.data.days.filter((d) => d.status === "present").length,
          halfDays: mine.data.days.filter((d) => d.status === "half_day")
            .length,
          absent: mine.data.days.filter((d) => d.status === "absent").length,
          lateDays:
            mine.data.summary?.lateDays ??
            mine.data.days.filter((d) => d.isLate).length,
          lateDeductions: mine.data.summary?.lateDeductionDays ?? 0,
          missing: mine.data.days.filter(
            (d) => d.status === "incomplete" || d.status === "unaccounted",
          ).length,
          pending: mine.data.corrections.filter((c) => c.state === "pending")
            .length,
          totalHours: mine.data.summary?.totalWorkedMinutes ?? 0,
          avgHours: mine.data.summary?.averageDailyMinutes ?? 0,
        }
      : null;
  return (
    <div className="page-enter attendance-page">
      <PageHeader
        title={text.hero.title}
        description={canSelf ? text.hero.selfIntro : text.hero.reviewerIntro}
      />
      {(stats || waiting !== undefined) && (
        <div className="leave-stats">
          {stats ? (
            <>
              <StatCard
                label={text.stats.present}
                value={stats.present}
                hint={text.stats.presentHint}
                icon={Check}
                animate={!reduceMotion}
              />
              <StatCard
                label={text.stats.halfDays}
                value={stats.halfDays}
                hint={text.stats.halfDaysHint}
                icon={Clock}
                animate={!reduceMotion}
              />
              <StatCard
                label={text.stats.absentDays}
                value={stats.absent}
                hint={text.stats.absentDaysHint}
                icon={X}
                animate={!reduceMotion}
              />
              <StatCard
                label={text.stats.lateDays}
                value={stats.lateDays}
                hint={
                  stats.lateDeductions > 0
                    ? `${stats.lateDeductions} day penalty applied`
                    : text.stats.lateDaysHint
                }
                icon={Clock}
                animate={!reduceMotion}
              />
              <StatCard
                label="Hours Worked"
                value={Math.round((stats.totalHours / 60) * 10) / 10}
                hint={
                  stats.totalHours > 0
                    ? `${duration(stats.totalHours)} · Avg ${duration(stats.avgHours)}/day`
                    : "No recorded hours"
                }
                icon={Clock}
                animate={!reduceMotion}
              />
            </>
          ) : (
            <StatCard
              label={text.stats.waiting}
              value={waiting ?? 0}
              hint={text.stats.waitingHint}
              icon={UsersThree}
              animate={!reduceMotion}
            />
          )}
        </div>
      )}
      {canSelf && canReview ? (
        <UTabs className="leave-tabs" keyboardActivation="automatic">
          <UTabs.List type="underline" aria-label={text.tabs.label}>
            <UTabs.Item id="mine">
              <Clock size={18} weight="bold" />
              {text.tabs.mine}
            </UTabs.Item>
            <UTabs.Item id="team">
              <UsersThree size={18} weight="bold" />
              {text.tabs.team}
              {Boolean(waiting) && <span className="tab-count">{waiting}</span>}
            </UTabs.Item>
          </UTabs.List>
          <UTabs.Panel id="mine" className="tab-panel">
            <MyAttendance
              query={mine}
              send={send}
              refresh={refresh}
              selectedMonth={selectedMonth}
              onStepMonth={stepMonth}
              onSelectMonth={setSelectedMonth}
            />
          </UTabs.Panel>
          <UTabs.Panel id="team" className="tab-panel">
            <TeamToday
              query={team}
              send={send}
              refresh={refresh}
              teamDate={teamDate}
              onSelectDate={setTeamDate}
              searchQuery={searchInput}
              onSearch={setSearchInput}
              deptFilter={deptFilter}
              onDeptFilter={setDeptFilter}
              managerFilter={managerFilter}
              onManagerFilter={setManagerFilter}
              locationFilter={locationFilter}
              onLocationFilter={setLocationFilter}
              statusFilter={statusFilter}
              onStatusFilter={setStatusFilter}
            />
          </UTabs.Panel>
        </UTabs>
      ) : canSelf ? (
        <MyAttendance
          query={mine}
          send={send}
          refresh={refresh}
          selectedMonth={selectedMonth}
          onStepMonth={stepMonth}
          onSelectMonth={setSelectedMonth}
        />
      ) : (
        <TeamToday
          query={team}
          send={send}
          refresh={refresh}
          teamDate={teamDate}
          onSelectDate={setTeamDate}
          searchQuery={searchInput}
          onSearch={setSearchInput}
          deptFilter={deptFilter}
          onDeptFilter={setDeptFilter}
          managerFilter={managerFilter}
          onManagerFilter={setManagerFilter}
          locationFilter={locationFilter}
          onLocationFilter={setLocationFilter}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
        />
      )}
    </div>
  );
}

function MyAttendance({
  query,
  send,
  refresh,
  selectedMonth,
  onStepMonth,
  onSelectMonth,
}: {
  query: ReturnType<typeof useAttendance>;
  send: Send;
  refresh: () => Promise<void>;
  selectedMonth: string;
  onStepMonth: (delta: number) => void;
  onSelectMonth: (month: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<AttendanceDay | null>(null);
  const [wfhModalOpen, setWfhModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const runtime = useRuntimeSettings(true).data;
  const wfh = useWfh(true);
  if (query.error)
    return (
      <ErrorState
        message={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data) return <LoadingState />;
  const data = query.data;
  const day = data.days.find((d) => d.date === (selected ?? data.today)) ??
    data.days[0] ?? {
      date: data.today,
      status: "unaccounted" as AttendanceDayStatus,
      checkIn: null,
      checkOut: null,
      minutes: null,
      source: null,
      leaveType: null,
      holiday: null,
      correctionPending: false,
    };

  const selectedMonthTitle = selectedMonth
    ? new Intl.DateTimeFormat("en-IN", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${selectedMonth}-01T00:00:00Z`))
    : "Last 30 Days";

  async function punch() {
    setBusy(true);
    setError("");
    try {
      const location = await captureCurrentLocation();
      if (data.record && !data.record.checkOut)
        await send("/attendance/check-out", {
          version: data.record.version,
          location,
        });
      else await send("/attendance/check-in", { location });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.errors.save);
    } finally {
      setBusy(false);
    }
  }
  async function cancelWfh(item: WfhRequest) {
    setError("");
    try {
      await send(`/wfh/requests/${item.id}/cancel`, {
        version: item.version,
      });
      await refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not cancel WFH request.",
      );
    }
  }
  async function cancel(correction: AttendanceCorrection) {
    setError("");
    try {
      await send(`/attendance/corrections/${correction.id}/cancel`, {
        version: correction.version,
      });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.errors.cancel);
    }
  }
  return (
    <div className="attendance-layout">
      <DayThread
        data={data}
        busy={busy}
        punchDisabled={
          runtime?.attendanceEnabled === false ||
          runtime?.checkInOutEnabled === false
        }
        onPunch={() => void punch()}
      />
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <section className="panel attendance-month" aria-labelledby="month">
        <div
          className="panel-heading"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
          }}
        >
          <div>
            <h2 id="month">
              {selectedMonth
                ? `Attendance for ${selectedMonthTitle}`
                : text.month.title}
            </h2>
            <p>
              {selectedMonth
                ? `Daily attendance logs for ${selectedMonthTitle}`
                : text.month.hint}
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <Button
              variant="secondary"
              onPress={() => onStepMonth(-1)}
              aria-label="Previous month"
            >
              &larr; Prev
            </Button>
            <strong
              style={{
                fontSize: "14px",
                minWidth: "110px",
                textAlign: "center",
              }}
            >
              {selectedMonthTitle}
            </strong>
            <Button
              variant="secondary"
              onPress={() => onStepMonth(1)}
              aria-label="Next month"
            >
              Next &rarr;
            </Button>
            {selectedMonth && (
              <Button variant="ghost" onPress={() => onSelectMonth("")}>
                Reset to 30 Days
              </Button>
            )}
          </div>
        </div>
        <ol className="attendance-grid">
          {[...data.days].reverse().map((d) => (
            <li key={d.date}>
              <button
                type="button"
                className={`attendance-cell attendance-${d.status} ${
                  d.date === day.date ? "is-selected" : ""
                }`}
                aria-pressed={d.date === day.date}
                aria-label={text.month.cellLabel(
                  longDate(d.date),
                  dayLabels[d.status],
                  d.correctionPending,
                )}
                onClick={() => setSelected(d.date)}
              >
                <span>{at(d.date).getUTCDate()}</span>
                {d.correctionPending && <i aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ol>
        <ul className="attendance-legend" aria-label={text.month.legend}>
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
              <span className={`attendance-swatch attendance-${status}`} />
              {dayLabels[status]}
            </li>
          ))}
        </ul>
        <DayDetail
          day={day}
          today={data.today}
          canRequestCorrection={runtime?.regularizationEnabled !== false}
          onCorrect={() => setCorrecting(day)}
        />
      </section>
      <section className="panel leave-requests" aria-labelledby="corrections">
        <div className="panel-heading">
          <div>
            <h2 id="corrections">{text.corrections.title}</h2>
            <p>{text.corrections.hint}</p>
          </div>
        </div>
        {data.corrections.length === 0 ? (
          <EmptyBlock
            icon={Check}
            title={text.corrections.emptyTitle}
            description={text.corrections.emptyHint}
          />
        ) : (
          <ol className="leave-list attendance-corrections">
            {data.corrections.map((c) => (
              <CorrectionItem
                key={c.id}
                correction={c}
                onCancel={() => void cancel(c)}
              />
            ))}
          </ol>
        )}
      </section>
      <section className="panel leave-requests" aria-labelledby="wfh-mine">
        <div className="panel-heading">
          <div>
            <h2 id="wfh-mine">Work From Home</h2>
            <p>
              {wfh.data?.wfhEnabled
                ? "Submit and track your Work From Home requests. Approved WFH days do not enforce office radius checks."
                : "New Work From Home requests are currently disabled by HR. Historical WFH records remain visible."}
            </p>
          </div>
          {wfh.data?.wfhEnabled && (
            <Button onPress={() => setWfhModalOpen(true)}>
              <House size={17} weight="bold" />
              Request WFH
            </Button>
          )}
        </div>
        {!wfh.data ? (
          <LoadingState />
        ) : wfh.data.mine.length === 0 ? (
          <EmptyBlock
            icon={House}
            title="No Work From Home requests"
            description={
              wfh.data.wfhEnabled
                ? "Request Work From Home for today or an upcoming working day."
                : "No historical Work From Home requests were found."
            }
          />
        ) : (
          <ol className="leave-list attendance-corrections">
            {wfh.data.mine.map((item) => (
              <li key={item.id} className={`leave-item leave-${item.state}`}>
                <div className="leave-date" aria-hidden="true">
                  <strong>{at(item.workDate).getUTCDate()}</strong>
                  <span>
                    {at(item.workDate).toLocaleDateString("en-IN", {
                      month: "short",
                      timeZone: "UTC",
                    })}
                  </span>
                </div>
                <div className="leave-item-body">
                  <strong>{longDate(item.workDate)}</strong>
                  <span>{item.reason}</span>
                </div>
                <div className="leave-item-end">
                  <BadgeWithDot
                    color={
                      item.state === "approved"
                        ? "success"
                        : item.state === "pending"
                          ? "warning"
                          : item.state === "rejected"
                            ? "error"
                            : "gray"
                    }
                    size="sm"
                  >
                    {item.state}
                  </BadgeWithDot>
                  {item.canCancel && (
                    <Button
                      variant="secondary"
                      onPress={() => void cancelWfh(item)}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      <CorrectionDialog
        day={correcting}
        onClose={() => setCorrecting(null)}
        send={send}
        refresh={refresh}
      />
      <WfhRequestDialog
        open={wfhModalOpen}
        today={data.today}
        onClose={() => setWfhModalOpen(false)}
        send={send}
        refresh={refresh}
      />
    </div>
  );
}

// The day thread runs 06:00–22:00; the marigold span is the time worked.
function DayThread({
  data,
  busy,
  punchDisabled = false,
  onPunch,
}: {
  data: AttendanceOverview;
  busy: boolean;
  punchDisabled?: boolean;
  onPunch: () => void;
}) {
  const startOfThread = 6 * 60;
  const span = 16 * 60;
  const place = (clock: string) =>
    `${Math.max(0, Math.min(100, ((toMinutes(clock) - startOfThread) / span) * 100))}%`;
  const record = data.record;
  const end = record?.checkOut ?? data.now;
  const worked = record ? toMinutes(end) - toMinutes(record.checkIn) : 0;
  const today = data.days[0]!;
  return (
    <section className="attendance-thread" aria-labelledby="today">
      <div className="attendance-thread-copy">
        <p className="loom-date">{longDate(data.today)}</p>
        <h2 id="today">
          {record?.checkOut
            ? text.thread.dayComplete(duration(worked))
            : record
              ? text.thread.checkedInAt(record.checkIn)
              : today.status === "leave"
                ? text.thread.onLeave
                : today.status === "holiday"
                  ? text.thread.holiday(today.holiday)
                  : text.thread.ready}
        </h2>
        <p>
          {record && !record.checkOut
            ? text.thread.soFar(duration(worked))
            : record
              ? text.thread.range(record.checkIn, record.checkOut)
              : text.thread.serverClock}
        </p>
        {today?.shift && (
          <p
            style={{
              margin: "4px 0 0",
              fontSize: "12px",
              color: "var(--brand-ink)",
              fontWeight: 500,
            }}
          >
            Shift: {today.shift.name} ({today.shift.startTime} –{" "}
            {today.shift.endTime})
          </p>
        )}
      </div>
      <div className="attendance-track" aria-hidden="true">
        {[6, 9, 12, 15, 18, 21].map((h) => (
          <span
            key={h}
            className="attendance-hour"
            style={{ left: `${((h * 60 - startOfThread) / span) * 100}%` }}
          >
            {String(h).padStart(2, "0")}:00
          </span>
        ))}
        {record && (
          <span
            className={`attendance-span ${record.checkOut ? "" : "is-live"}`}
            style={{
              left: place(record.checkIn),
              width: `calc(${place(end)} - ${place(record.checkIn)})`,
            }}
          />
        )}
        <span className="attendance-now" style={{ left: place(data.now) }} />
      </div>
      <Button
        className="attendance-punch"
        isDisabled={busy || punchDisabled}
        onPress={onPunch}
      >
        {record && !record.checkOut ? (
          <SignOut size={19} />
        ) : (
          <SignIn size={19} />
        )}
        {busy
          ? text.thread.saving
          : record && !record.checkOut
            ? text.thread.checkOut
            : record
              ? "Clock in again"
              : text.thread.checkIn}
      </Button>
    </section>
  );
}

function DayDetail({
  day,
  today,
  canRequestCorrection = true,
  onCorrect,
}: {
  day: AttendanceDay;
  today: string;
  canRequestCorrection?: boolean;
  onCorrect: () => void;
}) {
  const thirtyDaysAgo = useMemo(() => {
    const base = today ? new Date(`${today}T00:00:00Z`) : new Date();
    base.setUTCDate(base.getUTCDate() - 30);
    return base.toISOString().slice(0, 10);
  }, [today]);

  const correctable =
    canRequestCorrection &&
    day.date < today &&
    day.date >= thirtyDaysAgo &&
    !day.correctionPending &&
    day.status !== "leave" &&
    day.status !== "holiday" &&
    day.status !== "weekend";
  return (
    <div className={`attendance-detail attendance-detail-${day.status}`}>
      <div>
        <h3>
          {longDate(day.date)}
          {day.isLate && (
            <span className="attendance-late-badge">
              Late {day.lateMinutes ? `(+${day.lateMinutes}m)` : ""}
            </span>
          )}
          {day.sessionsCount && day.sessionsCount > 1 ? (
            <span
              style={{
                marginLeft: "8px",
                fontSize: "12px",
                color: "var(--muted)",
                fontWeight: 400,
              }}
            >
              ({day.sessionsCount} sessions)
            </span>
          ) : null}
        </h3>
        <p>
          {text.detail.summary({
            label: dayLabels[day.status],
            leaveType: day.leaveType,
            holiday: day.holiday,
            checkIn: day.checkIn,
            checkOut: day.checkOut,
            duration: day.minutes !== null ? duration(day.minutes) : null,
            corrected: day.source === "correction",
          })}
        </p>
        {day.shift && (
          <p
            style={{
              margin: "6px 0 0",
              fontSize: "13px",
              color: "var(--brand-ink)",
              fontWeight: 500,
            }}
          >
            Scheduled Shift: {day.shift.name} ({day.shift.startTime} –{" "}
            {day.shift.endTime}
            {day.shift.breakMinutes
              ? ` · ${day.shift.breakMinutes}m break`
              : ""}
            )
          </p>
        )}
        {day.status === "half_day" && (
          <p className="attendance-flag">
            Half-day attendance recorded (under 8 hours full day requirement).
          </p>
        )}
        {day.status === "absent" && (
          <p className="attendance-flag" style={{ color: "#9a3221" }}>
            Absent: Unrecorded working day.
          </p>
        )}
        {day.status === "unaccounted" && (
          <p className="attendance-flag">{text.detail.flagged}</p>
        )}
        {day.correctionPending && (
          <p className="attendance-flag">{text.detail.pending}</p>
        )}
      </div>
      {correctable && (
        <Button variant="secondary" onPress={onCorrect}>
          {text.detail.request}
        </Button>
      )}
    </div>
  );
}

function CorrectionItem({
  correction: c,
  onCancel,
  showPerson = false,
}: {
  correction: AttendanceCorrection;
  onCancel?: () => void;
  showPerson?: boolean;
}) {
  return (
    <li className={`leave-item leave-${c.state}`}>
      <div className="leave-date" aria-hidden="true">
        <strong>{at(c.workDate).getUTCDate()}</strong>
        <span>
          {at(c.workDate).toLocaleDateString("en-IN", {
            month: "short",
            timeZone: "UTC",
          })}
        </span>
      </div>
      <div className="leave-item-body">
        <div className="leave-item-head">
          <strong>
            {showPerson
              ? c.employeeName
              : text.item.range(c.checkIn, c.checkOut)}
          </strong>
          <BadgeWithDot
            size="sm"
            color={
              c.state === "approved"
                ? "success"
                : c.state === "pending"
                  ? "warning"
                  : c.state === "rejected"
                    ? "error"
                    : "gray"
            }
          >
            {correctionLabels[c.state]}
          </BadgeWithDot>
        </div>
        <p>
          {text.item.meta(
            showPerson
              ? text.item.personWhen(
                  shortDate(c.workDate),
                  c.checkIn,
                  c.checkOut,
                )
              : shortDate(c.workDate),
            c.approver,
          )}
        </p>
        <p className="leave-reason">{c.reason}</p>
        {c.decidedBy && c.state !== "cancelled" && (
          <p className="leave-decision">
            {text.item.decidedBy(
              correctionLabels[c.state],
              c.decidedBy,
              c.decisionNote,
            )}
          </p>
        )}
      </div>
      {c.canCancel && onCancel && (
        <Button
          variant="secondary"
          onPress={onCancel}
          aria-label={text.item.cancelLabel(shortDate(c.workDate))}
        >
          {text.item.cancel}
        </Button>
      )}
    </li>
  );
}

function CorrectionDialog({
  day,
  onClose,
  send,
  refresh,
}: {
  day: AttendanceDay | null;
  onClose: () => void;
  send: Send;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function close() {
    if (busy) return;
    setError("");
    onClose();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!day) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await send("/attendance/corrections", {
        workDate: day.date,
        checkIn: String(form.get("checkIn")),
        checkOut: String(form.get("checkOut")),
        reason: String(form.get("reason")),
      });
      await refresh();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.errors.send);
    } finally {
      setBusy(false);
    }
  }
  return (
    <DialogPanel
      open={Boolean(day)}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={text.dialog.title}
      className="leave-modal"
    >
      {day && (
        <form className="leave-form" onSubmit={(event) => void submit(event)}>
          <p>{text.dialog.intro(longDate(day.date))}</p>
          <div className="leave-dates">
            <Input
              type="time"
              name="checkIn"
              label={text.dialog.checkedIn}
              isRequired
              hideRequiredIndicator
              defaultValue={day.checkIn ?? "09:30"}
              autoFocus
            />
            <Input
              type="time"
              name="checkOut"
              label={text.dialog.checkedOut}
              isRequired
              hideRequiredIndicator
              defaultValue={day.checkOut ?? "18:00"}
            />
          </div>
          <TextArea
            label={text.dialog.reason}
            name="reason"
            isRequired
            hideRequiredIndicator
            minLength={3}
            maxLength={300}
          />
          {error && (
            <p role="alert" className="inline-error">
              {error}
            </p>
          )}
          <div className="leave-actions">
            <Button variant="secondary" isDisabled={busy} onPress={close}>
              {text.dialog.cancel}
            </Button>
            <Button type="submit" isDisabled={busy}>
              {busy ? text.dialog.sending : text.dialog.send}
            </Button>
          </div>
        </form>
      )}
    </DialogPanel>
  );
}

function TeamToday({
  query,
  send,
  refresh,
  teamDate,
  onSelectDate,
  searchQuery,
  onSearch,
  deptFilter,
  onDeptFilter,
  managerFilter,
  onManagerFilter,
  locationFilter,
  onLocationFilter,
  statusFilter,
  onStatusFilter,
}: {
  query: ReturnType<typeof useAttendanceTeam>;
  send: Send;
  refresh: () => Promise<void>;
  teamDate: string;
  onSelectDate: (d: string) => void;
  searchQuery: string;
  onSearch: (v: string) => void;
  deptFilter: string;
  onDeptFilter: (v: string) => void;
  managerFilter: string;
  onManagerFilter: (v: string) => void;
  locationFilter: string;
  onLocationFilter: (v: string) => void;
  statusFilter: AttendanceTeamStatusFilter | "";
  onStatusFilter: (v: AttendanceTeamStatusFilter | "") => void;
}) {
  const { reduceMotion } = usePreferences();
  const [declining, setDeclining] = useState<AttendanceCorrection | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [wfhBusy, setWfhBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const attempts = useAttendanceAttempts(true);
  const wfh = useWfh(true);
  const currentToday = query.data?.today ?? "";
  const thirtyDaysAgo = useMemo(() => {
    const base = currentToday
      ? new Date(`${currentToday}T00:00:00Z`)
      : new Date();
    base.setUTCDate(base.getUTCDate() - 30);
    return base.toISOString().slice(0, 10);
  }, [currentToday]);

  if (query.error)
    return (
      <ErrorState
        message={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data) return <LoadingState />;
  const { people, pending, decided, date, today, summary, facets } = query.data;

  function stepDate(delta: number) {
    const base = query.data?.date ?? new Date().toISOString().slice(0, 10);
    const d = new Date(`${base}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    const nextDate = d.toISOString().slice(0, 10);
    if (thirtyDaysAgo && nextDate < thirtyDaysAgo) return;
    if (today && nextDate > today) return;
    onSelectDate(nextDate);
  }

  const fallbackOptions = collectOrgOptions([
    ...people,
    ...pending,
    ...decided,
  ]);
  const departments = facets?.departments ?? fallbackOptions.departments;
  const locations = facets?.locations ?? [];
  const managers = facets?.managers ?? fallbackOptions.managers;

  const hasFilters = Boolean(
    searchQuery.trim() ||
    deptFilter ||
    managerFilter ||
    locationFilter ||
    statusFilter,
  );

  const counts = summary ?? {
    total: people.length,
    present: people.filter((p) => p.status === "in" || p.status === "done")
      .length,
    halfDay: people.filter((p) => p.status === "half_day").length,
    absent: people.filter((p) => p.status === "absent").length,
    notIn: people.filter((p) => p.status === "not_in").length,
    onLeave: people.filter((p) => p.status === "leave").length,
    late: people.filter((p) => p.isLate).length,
    missingCheckout: people.filter((p) => p.missingCheckout).length,
    pendingCorrections: pending.length,
  };
  const absentOrNotIn = counts.absent + counts.notIn;
  const inNowCount = people.filter((p) => p.status === "in").length;
  const doneCount = people.filter((p) => p.status === "done").length;

  function toggleStatus(target: AttendanceTeamStatusFilter | "") {
    if (!target) {
      onStatusFilter("");
      return;
    }
    onStatusFilter(statusFilter === target ? "" : target);
  }

  async function decide(
    c: AttendanceCorrection,
    decision: "approve" | "reject",
    note: string | null,
  ) {
    setBusy(c.id);
    setError("");
    try {
      await send(`/attendance/corrections/${c.id}/decision`, {
        version: c.version,
        decision,
        note,
      });
      setDeclining(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.errors.decision);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="leave-approvals">
      {error && !declining && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <div className="attendance-kpi-grid" aria-label="Team attendance summary">
        <button
          type="button"
          className="attendance-kpi-trigger"
          aria-pressed={!statusFilter}
          onClick={() => toggleStatus("")}
        >
          <StatCard
            label={text.team.kpi.total}
            value={counts.total}
            hint={text.team.kpi.totalHint}
            icon={UsersThree}
            animate={!reduceMotion}
          />
        </button>
        <button
          type="button"
          className="attendance-kpi-trigger"
          aria-pressed={statusFilter === "present"}
          onClick={() => toggleStatus("present")}
        >
          <StatCard
            label={text.team.kpi.present}
            value={counts.present}
            hint={text.team.kpi.presentHint}
            icon={Check}
            animate={!reduceMotion}
          />
        </button>
        <button
          type="button"
          className="attendance-kpi-trigger"
          aria-pressed={statusFilter === "half_day"}
          onClick={() => toggleStatus("half_day")}
        >
          <StatCard
            label={text.team.kpi.halfDay}
            value={counts.halfDay}
            hint={text.team.kpi.halfDayHint}
            icon={Clock}
            animate={!reduceMotion}
          />
        </button>
        <button
          type="button"
          className="attendance-kpi-trigger"
          aria-pressed={statusFilter === "absent_or_not_in"}
          onClick={() => toggleStatus("absent_or_not_in")}
        >
          <StatCard
            label={text.team.kpi.absentOrNotIn}
            value={absentOrNotIn}
            hint={text.team.kpi.absentOrNotInHint}
            icon={X}
            animate={!reduceMotion}
          />
        </button>
        <button
          type="button"
          className="attendance-kpi-trigger"
          aria-pressed={statusFilter === "leave"}
          onClick={() => toggleStatus("leave")}
        >
          <StatCard
            label={text.team.kpi.onLeave}
            value={counts.onLeave}
            hint={text.team.kpi.onLeaveHint}
            icon={AirplaneTilt}
            animate={!reduceMotion}
          />
        </button>
        <button
          type="button"
          className="attendance-kpi-trigger"
          aria-pressed={statusFilter === "late"}
          onClick={() => toggleStatus("late")}
        >
          <StatCard
            label={text.team.kpi.late}
            value={counts.late}
            hint={text.team.kpi.lateHint}
            icon={Clock}
            animate={!reduceMotion}
          />
        </button>
        <button
          type="button"
          className="attendance-kpi-trigger"
          aria-pressed={statusFilter === "missing_checkout"}
          onClick={() => toggleStatus("missing_checkout")}
        >
          <StatCard
            label={text.team.kpi.missingCheckout}
            value={counts.missingCheckout}
            hint={text.team.kpi.missingCheckoutHint}
            icon={WarningCircle}
            animate={!reduceMotion}
          />
        </button>
        <button
          type="button"
          className="attendance-kpi-trigger"
          aria-pressed={false}
          onClick={() => {
            document
              .getElementById("awaiting-corrections")
              ?.scrollIntoView({ behavior: "smooth" });
          }}
        >
          <StatCard
            label={text.team.kpi.pendingCorrections}
            value={counts.pendingCorrections}
            hint={text.team.kpi.pendingCorrectionsHint}
            icon={WarningCircle}
            animate={!reduceMotion}
          />
        </button>
      </div>

      <section className="panel attendance-board" aria-labelledby="board">
        <div className="panel-heading">
          <div>
            <h2 id="board">{text.team.boardTitle(longDate(date))}</h2>
            <p>
              {text.team.summary(
                inNowCount,
                doneCount,
                counts.onLeave,
                counts.total,
              )}
            </p>
          </div>
        </div>

        <div className="attendance-team-toolbar">
          <div className="nav-group">
            <Button
              variant="secondary"
              isDisabled={Boolean(thirtyDaysAgo && date <= thirtyDaysAgo)}
              onPress={() => stepDate(-1)}
              aria-label="Previous day"
            >
              &larr; Prev Day
            </Button>
            <input
              type="date"
              value={date}
              min={thirtyDaysAgo}
              max={today}
              onChange={(e) => {
                const val = e.target.value;
                if (thirtyDaysAgo && val < thirtyDaysAgo) return;
                if (today && val > today) return;
                onSelectDate(val);
              }}
              className="text-sm"
              style={{
                padding: "6px 10px",
                borderRadius: "8px",
                border: "1px solid var(--line)",
                background: "var(--surface)",
                color: "var(--ink)",
              }}
            />
            <Button
              variant="secondary"
              isDisabled={Boolean(today && date >= today)}
              onPress={() => stepDate(1)}
              aria-label="Next day"
            >
              Next Day &rarr;
            </Button>
            {teamDate && (
              <Button variant="ghost" onPress={() => onSelectDate("")}>
                Reset to Today
              </Button>
            )}
          </div>
          <OrgFilterBar
            search={searchQuery}
            onSearch={onSearch}
            department={deptFilter}
            onDepartment={onDeptFilter}
            departments={departments}
            manager={managerFilter}
            onManager={onManagerFilter}
            managers={managers}
            location={locationFilter}
            onLocation={onLocationFilter}
            locations={locations}
            extraActive={Boolean(statusFilter)}
            onClearExtra={() => onStatusFilter("")}
            labels={text.team.filters}
          >
            <Select
              aria-label={text.team.filters.statusAria}
              selectedKey={statusFilter || ORG_ALL}
              onSelectionChange={(key) => {
                const next = String(key);
                onStatusFilter(
                  next === ORG_ALL ? "" : (next as AttendanceTeamStatusFilter),
                );
              }}
              className="org-filter-select"
            >
              <Select.Item id={ORG_ALL} label={text.team.filters.allStatuses} />
              <Select.Item id="present" label="Present / Checked in" />
              <Select.Item id="in" label={presenceLabels.in} />
              <Select.Item id="done" label={presenceLabels.done} />
              <Select.Item id="half_day" label={presenceLabels.half_day} />
              <Select.Item
                id="absent_or_not_in"
                label="Absent / Not checked in"
              />
              <Select.Item id="absent" label={presenceLabels.absent} />
              <Select.Item id="not_in" label={presenceLabels.not_in} />
              <Select.Item id="leave" label={presenceLabels.leave} />
              <Select.Item id="late" label="Late arrivals" />
              <Select.Item id="missing_checkout" label="Missing check-outs" />
              <Select.Item id="weekend" label={presenceLabels.weekend} />
              <Select.Item id="holiday" label={presenceLabels.holiday} />
            </Select>
          </OrgFilterBar>
        </div>

        {people.length === 0 ? (
          <EmptyBlock
            icon={UsersThree}
            title={hasFilters ? text.team.noMatchesTitle : text.team.nobody}
            description={hasFilters ? text.team.noMatchesBody : undefined}
          />
        ) : (
          <CollectionView
            id="attendance-board"
            urlState
            label={text.team.boardTitle(longDate(date))}
            noun="people"
            items={people}
            getKey={(p) => p.employeeId}
            defaultView="table"
            columns={[
              {
                id: "name",
                label: "Person",
                isRowHeader: true,
                sortValue: (p) => p.name,
                render: (p) => (
                  <div className="flex items-center gap-2.5">
                    <Avatar initials={p.initials} size="small" />
                    <div className="flex min-w-0 flex-col">
                      <Link
                        to={`/people/${p.employeeId}?tab=attendance`}
                        className="text-sm font-semibold text-primary hover:underline"
                      >
                        {p.name}
                      </Link>
                      <span className="text-xs text-tertiary">
                        {[p.employeeCode, p.designation ?? p.department]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                  </div>
                ),
              },
              {
                id: "department",
                label: "Team",
                sortValue: (p) => p.department,
                render: (p) => <span className="text-sm">{p.department}</span>,
              },
              {
                id: "location",
                label: "Location",
                sortValue: (p) => p.location ?? "",
                render: (p) => (
                  <span className="text-sm">{p.location ?? "—"}</span>
                ),
              },
              {
                id: "manager",
                label: "Manager",
                sortValue: (p) => p.managerName ?? "",
                render: (p) => (
                  <span className="text-sm">{p.managerName ?? "—"}</span>
                ),
              },
              {
                id: "shift",
                label: "Shift",
                sortValue: (p) => p.shiftName ?? "",
                render: (p) => (
                  <span className="text-sm">{p.shiftName ?? "Standard"}</span>
                ),
              },
              {
                id: "status",
                label: "Status",
                sortValue: (p) => presenceLabels[p.status],
                render: (p) => (
                  <span className={`presence-pill presence-${p.status}`}>
                    {presenceLabels[p.status]}
                  </span>
                ),
              },
              {
                id: "in",
                label: "Checked in",
                sortValue: (p) => p.checkIn ?? "",
                render: (p) => (
                  <span className="text-sm">
                    {p.checkIn ?? "None"}
                    {p.isLate && (
                      <span className="attendance-late-badge">
                        Late
                        {p.lateMinutes ? ` (+${p.lateMinutes}m)` : ""}
                      </span>
                    )}
                  </span>
                ),
              },
              {
                id: "out",
                label: "Checked out",
                sortValue: (p) => p.checkOut ?? "",
                render: (p) => (
                  <span className="text-sm">
                    {p.missingCheckout ? "Missing" : (p.checkOut ?? "None")}
                  </span>
                ),
              },
              {
                id: "duration",
                label: "Hours Worked",
                sortValue: (p) => p.minutes ?? 0,
                render: (p) => (
                  <span className="text-sm">
                    {p.minutes !== null && p.minutes !== undefined
                      ? duration(p.minutes)
                      : "—"}
                  </span>
                ),
              },
            ]}
            renderCard={(p) => (
              <div
                className={`flex min-w-0 items-center justify-between gap-3 presence-${p.status}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar initials={p.initials} size="small" />
                  <div className="flex min-w-0 flex-col">
                    <Link
                      to={`/people/${p.employeeId}?tab=attendance`}
                      className="text-sm font-semibold text-primary hover:underline"
                    >
                      {p.name}
                    </Link>
                    <span className="text-xs text-tertiary">
                      {[p.department, p.location].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                </div>
                <span className="presence-pill">
                  {presenceLabels[p.status]}
                  {p.checkIn ? ` · ${p.checkIn}` : ""}
                  {p.checkOut ? `–${p.checkOut}` : ""}
                  {p.isLate ? " (Late)" : ""}
                </span>
              </div>
            )}
            detail={{
              title: (p) => p.name,
              subtitle: (p) =>
                [p.employeeCode, p.department, p.location]
                  .filter(Boolean)
                  .join(" · "),
              body: (p) => (
                <>
                  <div style={{ marginBottom: "12px" }}>
                    <Link
                      className="text-link"
                      to={`/people/${p.employeeId}?tab=attendance`}
                    >
                      Open Attendance & Leave history{" "}
                      <ArrowUpRight size={15} weight="bold" />
                    </Link>
                  </div>
                  <DetailFields
                    title={longDate(date)}
                    fields={[
                      { label: "Employee code", value: p.employeeCode },
                      { label: "Status", value: presenceLabels[p.status] },
                      ...(p.isWfh
                        ? [
                            {
                              label: "Work mode",
                              value: "Work From Home (Approved)",
                            },
                          ]
                        : []),
                      { label: "Leave type", value: p.leaveType },
                      { label: "Shift", value: p.shiftName ?? "Standard" },
                      { label: "Checked in", value: p.checkIn },
                      {
                        label: "Check-in location",
                        value: formatLocationWithMap(p.checkInLocation),
                      },
                      { label: "Checked out", value: p.checkOut },
                      {
                        label: "Check-out location",
                        value: p.checkOut
                          ? formatLocationWithMap(p.checkOutLocation)
                          : "Not checked out",
                      },
                      {
                        label: "Hours Worked",
                        value:
                          p.minutes !== null && p.minutes !== undefined
                            ? duration(p.minutes)
                            : "None",
                      },
                      { label: "Location", value: p.location },
                      { label: "Team", value: p.department },
                      { label: "Manager", value: p.managerName },
                    ]}
                  />
                </>
              ),
            }}
          />
        )}
      </section>
      <section aria-labelledby="awaiting-corrections">
        <h2 id="awaiting-corrections" className="leave-section-title">
          {text.team.awaitingTitle}
        </h2>
        {pending.length === 0 ? (
          <div className="panel">
            <EmptyBlock
              icon={Check}
              title={
                hasFilters ? text.team.noMatchesTitle : text.team.noneTitle
              }
              description={
                hasFilters ? text.team.noMatchesBody : text.team.noneHint
              }
            />
          </div>
        ) : (
          <ul className="leave-cards">
            {pending.map((c) => (
              <li key={c.id} className="panel leave-card">
                <div className="leave-card-person">
                  <Avatar initials={c.initials} />
                  <div>
                    <Link
                      to={`/people/${c.employeeId}?tab=attendance`}
                      className="font-semibold text-primary hover:underline"
                    >
                      {c.employeeName}
                    </Link>
                    <span>
                      {c.department}
                      {c.managerName ? ` · ${c.managerName}` : ""}
                    </span>
                  </div>
                </div>
                <div className="leave-card-when">
                  <strong>
                    {c.checkIn} to {c.checkOut}
                  </strong>
                  <span>{longDate(c.workDate)}</span>
                </div>
                <p className="leave-reason">{c.reason}</p>
                {c.canDecide ? (
                  <div className="leave-actions">
                    <Button
                      isDisabled={busy === c.id}
                      onPress={() => void decide(c, "approve", null)}
                      aria-label={text.team.approveLabel(c.employeeName)}
                    >
                      <Check size={17} weight="bold" />
                      {busy === c.id ? text.team.saving : text.team.approve}
                    </Button>
                    <Button
                      variant="secondary"
                      isDisabled={busy === c.id}
                      onPress={() => {
                        setError("");
                        setDeclining(c);
                      }}
                      aria-label={text.team.declineLabel(c.employeeName)}
                    >
                      <X size={17} />
                      {text.team.decline}
                    </Button>
                  </div>
                ) : (
                  <p className="leave-routed">
                    {c.approver === "manager"
                      ? text.team.routedManager
                      : text.team.routedHr}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {(decided.length > 0 || hasFilters) && (
        <section className="panel leave-decided" aria-labelledby="decided-c">
          <div className="panel-heading">
            <div>
              <h2 id="decided-c">{text.team.decidedTitle}</h2>
              <p>{text.team.decidedHint}</p>
            </div>
          </div>
          {decided.length === 0 ? (
            <EmptyBlock
              icon={Check}
              title={text.team.noMatchesTitle}
              description={text.team.noMatchesBody}
            />
          ) : (
            <ol className="leave-list">
              {decided.map((c) => (
                <CorrectionItem key={c.id} correction={c} showPerson />
              ))}
            </ol>
          )}
        </section>
      )}
      <DialogPanel
        open={Boolean(declining)}
        onOpenChange={(open) => {
          if (!open && !busy) setDeclining(null);
        }}
        title={text.team.declineDialogTitle}
      >
        {declining && (
          <form
            className="leave-form"
            onSubmit={(event) => {
              event.preventDefault();
              const note = String(
                new FormData(event.currentTarget).get("note") ?? "",
              );
              void decide(declining, "reject", note);
            }}
          >
            <p>
              {text.team.declineIntro(
                declining.employeeName,
                declining.checkIn,
                declining.checkOut,
                longDate(declining.workDate),
              )}
            </p>
            <TextArea
              label={text.team.declineWhy}
              name="note"
              isRequired
              hideRequiredIndicator
              minLength={3}
              maxLength={300}
              autoFocus
            />
            {error && (
              <p role="alert" className="inline-error">
                {error}
              </p>
            )}
            <div className="leave-actions">
              <Button
                variant="secondary"
                isDisabled={Boolean(busy)}
                onPress={() => setDeclining(null)}
              >
                {text.team.goBack}
              </Button>
              <Button type="submit" isDisabled={Boolean(busy)}>
                {busy ? text.team.saving : text.team.declineSubmit}
              </Button>
            </div>
          </form>
        )}
      </DialogPanel>

      {wfh.data &&
        (wfh.data.wfhEnabled ||
          wfh.data.teamPending.length > 0 ||
          wfh.data.teamDecided.length > 0) && (
          <section className="panel leave-requests" aria-labelledby="team-wfh">
            <div className="panel-heading">
              <div>
                <h2 id="team-wfh">Team Work From Home requests</h2>
                <p>
                  Review pending and historical WFH requests from your team.
                </p>
              </div>
            </div>
            {wfh.data.teamPending.length === 0 ? (
              <EmptyBlock
                icon={House}
                title="No pending WFH requests"
                description="Submitted team Work From Home requests awaiting your decision appear here."
              />
            ) : (
              <ul className="leave-cards">
                {wfh.data.teamPending.map((item) => (
                  <li key={item.id} className="panel leave-card">
                    <div className="leave-card-person">
                      <Avatar initials={item.initials} />
                      <div>
                        <Link
                          to={`/people/${item.employeeId}?tab=attendance`}
                          className="font-semibold text-primary hover:underline"
                        >
                          {item.employeeName}
                        </Link>
                        <span>{item.department}</span>
                      </div>
                    </div>
                    <div className="leave-card-when">
                      <strong>{longDate(item.workDate)}</strong>
                    </div>
                    <p className="leave-reason">{item.reason}</p>
                    {item.canDecide && (
                      <div className="leave-actions">
                        <Button
                          isDisabled={wfhBusy === item.id}
                          onPress={async () => {
                            setWfhBusy(item.id);
                            try {
                              await send(`/wfh/requests/${item.id}/decision`, {
                                version: item.version,
                                decision: "approve",
                                note: null,
                              });
                              await refresh();
                            } catch (cause) {
                              setError(
                                cause instanceof Error
                                  ? cause.message
                                  : "Could not approve WFH request.",
                              );
                            } finally {
                              setWfhBusy(null);
                            }
                          }}
                        >
                          <Check size={17} weight="bold" /> Approve
                        </Button>
                        <Button
                          variant="secondary"
                          isDisabled={wfhBusy === item.id}
                          onPress={async () => {
                            setWfhBusy(item.id);
                            try {
                              await send(`/wfh/requests/${item.id}/decision`, {
                                version: item.version,
                                decision: "reject",
                                note: "Declined by reviewer",
                              });
                              await refresh();
                            } catch (cause) {
                              setError(
                                cause instanceof Error
                                  ? cause.message
                                  : "Could not reject WFH request.",
                              );
                            } finally {
                              setWfhBusy(null);
                            }
                          }}
                        >
                          <X size={17} /> Decline
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

      {attempts.data && attempts.data.length > 0 && (
        <section
          className="panel leave-requests"
          aria-labelledby="failed-punches"
        >
          <div className="panel-heading">
            <div>
              <h2 id="failed-punches">Blocked check-in attempts</h2>
              <p>
                Check-ins blocked by office geofencing, GPS accuracy limits, or
                denied location permissions.
              </p>
            </div>
          </div>
          <ol className="leave-list">
            {attempts.data.slice(0, 15).map((a) => (
              <li key={a.id} className="leave-item">
                <div className="leave-item-body">
                  <strong>
                    {a.employeeName ?? a.employeeId}{" "}
                    <span style={{ color: "var(--muted)", fontWeight: 400 }}>
                      · {a.reasonCode}
                    </span>
                  </strong>
                  <span>{a.reasonMessage}</span>
                  {a.latitude !== null && a.longitude !== null && (
                    <a
                      href={googleMapsUrl(a.latitude, a.longitude)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-link"
                      style={{ fontSize: "12.5px" }}
                    >
                      <MapPin size={14} /> {a.latitude.toFixed(5)},{" "}
                      {a.longitude.toFixed(5)}
                    </a>
                  )}
                </div>
                <div className="leave-item-end">
                  <span style={{ fontSize: "12px", color: "var(--muted)" }}>
                    {a.attemptedAt.replace("T", " ").replace("Z", " UTC")}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function formatLocationWithMap(
  loc: AttendancePunchLocation | null | undefined,
) {
  if (!loc) return "Not captured";
  const label = formatPunchCoordinates(loc);
  if (loc.latitude !== null && loc.longitude !== null) {
    return (
      <span>
        {label}{" "}
        <a
          href={googleMapsUrl(loc.latitude, loc.longitude)}
          target="_blank"
          rel="noreferrer"
          className="text-link"
          style={{ marginLeft: "6px" }}
        >
          Google Maps
        </a>
      </span>
    );
  }
  return label;
}

function WfhRequestDialog({
  open,
  today,
  onClose,
  send,
  refresh,
}: {
  open: boolean;
  today: string;
  onClose: () => void;
  send: Send;
  refresh: () => Promise<void>;
}) {
  const [workDate, setWorkDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (today) setWorkDate(today);
  }, [today]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get("reason") ?? "");
    setBusy(true);
    setError("");
    try {
      await send("/wfh/requests", { workDate, reason });
      await refresh();
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not submit WFH request.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogPanel
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) {
          setError("");
          onClose();
        }
      }}
      title="Request Work From Home"
      className="leave-modal"
    >
      <form className="leave-form" onSubmit={(e) => void submit(e)}>
        <Input
          type="date"
          label="Date"
          value={workDate}
          isRequired
          onChange={(v) => setWorkDate(v)}
        />
        <TextArea
          label="Reason"
          name="reason"
          isRequired
          minLength={3}
          maxLength={300}
          placeholder="Brief note for your manager/HR"
        />
        {error && (
          <p role="alert" className="inline-error">
            {error}
          </p>
        )}
        <div className="leave-actions">
          <Button variant="secondary" isDisabled={busy} onPress={onClose}>
            Cancel
          </Button>
          <Button type="submit" isDisabled={busy}>
            {busy ? "Submitting..." : "Submit WFH Request"}
          </Button>
        </div>
      </form>
    </DialogPanel>
  );
}
