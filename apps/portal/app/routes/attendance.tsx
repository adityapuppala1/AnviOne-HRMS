import { useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { Clock } from "@phosphor-icons/react/dist/csr/Clock";
import { SignIn } from "@phosphor-icons/react/dist/csr/SignIn";
import { SignOut } from "@phosphor-icons/react/dist/csr/SignOut";
import { UsersThree } from "@phosphor-icons/react/dist/csr/UsersThree";
import { X } from "@phosphor-icons/react/dist/csr/X";
import {
  Avatar,
  BadgeWithDot,
  AvatarLabelGroup,
  Button,
  CollectionView,
  DetailFields,
  DialogPanel,
  EmptyBlock,
  ErrorState,
  LoadingState,
  PageHeader,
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
  AttendanceTeam,
} from "@anvi/contracts";
import { api, useAttendance, useAttendanceTeam } from "../lib/api";
import {
  OrgFilterBar,
  collectOrgOptions,
  matchesOrgFilters,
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
  const mine = useAttendance(canSelf, selectedMonth || undefined);
  const team = useAttendanceTeam(canReview, teamDate || undefined);
  const client = useQueryClient();
  const { reduceMotion } = usePreferences();
  if (!canSelf && !canReview) return <ErrorState message={text.noAccess} />;
  const refresh = () => client.invalidateQueries({ queryKey: ["attendance"] });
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
      if (data.record && !data.record.checkOut)
        await send("/attendance/check-out", { version: data.record.version });
      else await send("/attendance/check-in", {});
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.errors.save);
    } finally {
      setBusy(false);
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
      <DayThread data={data} busy={busy} onPunch={() => void punch()} />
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
      <CorrectionDialog
        day={correcting}
        onClose={() => setCorrecting(null)}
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
  onPunch,
}: {
  data: AttendanceOverview;
  busy: boolean;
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
      <Button className="attendance-punch" isDisabled={busy} onPress={onPunch}>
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
  onCorrect,
}: {
  day: AttendanceDay;
  today: string;
  onCorrect: () => void;
}) {
  const thirtyDaysAgo = useMemo(() => {
    const base = today ? new Date(`${today}T00:00:00Z`) : new Date();
    base.setUTCDate(base.getUTCDate() - 30);
    return base.toISOString().slice(0, 10);
  }, [today]);

  const correctable =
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
}: {
  query: ReturnType<typeof useAttendanceTeam>;
  send: Send;
  refresh: () => Promise<void>;
  teamDate: string;
  onSelectDate: (d: string) => void;
}) {
  const [declining, setDeclining] = useState<AttendanceCorrection | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [managerFilter, setManagerFilter] = useState("");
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
  const { people, pending, decided, date, today } = query.data;

  function stepDate(delta: number) {
    const base = query.data?.date ?? new Date().toISOString().slice(0, 10);
    const d = new Date(`${base}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + delta);
    const nextDate = d.toISOString().slice(0, 10);
    if (thirtyDaysAgo && nextDate < thirtyDaysAgo) return;
    if (today && nextDate > today) return;
    onSelectDate(nextDate);
  }

  const orgOptions = collectOrgOptions([...people, ...pending, ...decided]);

  const filteredPeople = people.filter((p) =>
    matchesOrgFilters(p, searchQuery, deptFilter, managerFilter, (item) => [
      item.name,
      item.department,
      item.managerName,
    ]),
  );

  const filterCorrections = (items: AttendanceCorrection[]) =>
    items.filter((c) =>
      matchesOrgFilters(c, searchQuery, deptFilter, managerFilter, (item) => [
        item.employeeName,
        item.department,
        item.managerName,
        item.reason,
      ]),
    );
  const filteredPending = filterCorrections(pending);
  const filteredDecided = filterCorrections(decided);
  const hasFilters = Boolean(searchQuery.trim() || deptFilter || managerFilter);

  const counts = {
    in: people.filter((p) => p.status === "in").length,
    done: people.filter((p) => p.status === "done").length,
    halfDay: people.filter((p) => p.status === "half_day").length,
    absent: people.filter((p) => p.status === "absent").length,
    leave: people.filter((p) => p.status === "leave").length,
  };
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
      <section className="panel attendance-board" aria-labelledby="board">
        <div className="panel-heading">
          <div>
            <h2 id="board">{text.team.boardTitle(longDate(date))}</h2>
            <p>
              {text.team.summary(
                counts.in,
                counts.done,
                counts.leave,
                people.length,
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
            onSearch={setSearchQuery}
            department={deptFilter}
            onDepartment={setDeptFilter}
            departments={orgOptions.departments}
            manager={managerFilter}
            onManager={setManagerFilter}
            managers={orgOptions.managers}
            hasUnassignedManager={orgOptions.hasUnassigned}
            labels={text.team.filters}
          />
        </div>

        {filteredPeople.length === 0 ? (
          <EmptyBlock
            icon={UsersThree}
            title={
              people.length > 0 && hasFilters
                ? text.team.noMatchesTitle
                : text.team.nobody
            }
            description={
              people.length > 0 && hasFilters
                ? text.team.noMatchesBody
                : undefined
            }
          />
        ) : (
          <CollectionView
            id="attendance-board"
            urlState
            label={text.team.boardTitle(longDate(date))}
            noun="people"
            items={filteredPeople}
            getKey={(p) => p.employeeId}
            defaultView="table"
            columns={[
              {
                id: "name",
                label: "Person",
                isRowHeader: true,
                sortValue: (p) => p.name,
                render: (p) => (
                  <AvatarLabelGroup
                    size="sm"
                    initials={p.initials}
                    title={p.name}
                    subtitle={p.department}
                  />
                ),
              },
              {
                id: "department",
                label: "Team",
                sortValue: (p) => p.department,
                render: (p) => <span className="text-sm">{p.department}</span>,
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
                      <span className="attendance-late-badge">Late</span>
                    )}
                  </span>
                ),
              },
              {
                id: "out",
                label: "Checked out",
                sortValue: (p) => p.checkOut ?? "",
                render: (p) => (
                  <span className="text-sm">{p.checkOut ?? "None"}</span>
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
                className={`flex min-w-0 items-center gap-3 presence-${p.status}`}
              >
                <AvatarLabelGroup
                  size="sm"
                  initials={p.initials}
                  title={p.name}
                  subtitle={p.department}
                />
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
              subtitle: (p) => p.department,
              body: (p) => (
                <DetailFields
                  title={longDate(date)}
                  fields={[
                    { label: "Status", value: presenceLabels[p.status] },
                    { label: "Shift", value: p.shiftName ?? "Standard" },
                    { label: "Checked in", value: p.checkIn },
                    { label: "Checked out", value: p.checkOut },
                    {
                      label: "Hours Worked",
                      value:
                        p.minutes !== null && p.minutes !== undefined
                          ? duration(p.minutes)
                          : "None",
                    },
                    { label: "Team", value: p.department },
                    { label: "Manager", value: p.managerName },
                  ]}
                />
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
              title={text.team.noneTitle}
              description={text.team.noneHint}
            />
          </div>
        ) : filteredPending.length === 0 ? (
          <div className="panel">
            <EmptyBlock
              icon={Check}
              title={text.team.noMatchesTitle}
              description={text.team.noMatchesBody}
            />
          </div>
        ) : (
          <ul className="leave-cards">
            {filteredPending.map((c) => (
              <li key={c.id} className="panel leave-card">
                <div className="leave-card-person">
                  <Avatar initials={c.initials} />
                  <div>
                    <strong>{c.employeeName}</strong>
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
      {decided.length > 0 && (
        <section className="panel leave-decided" aria-labelledby="decided-c">
          <div className="panel-heading">
            <div>
              <h2 id="decided-c">{text.team.decidedTitle}</h2>
              <p>{text.team.decidedHint}</p>
            </div>
          </div>
          {filteredDecided.length === 0 && hasFilters ? (
            <EmptyBlock
              icon={Check}
              title={text.team.noMatchesTitle}
              description={text.team.noMatchesBody}
            />
          ) : (
            <ol className="leave-list">
              {filteredDecided.map((c) => (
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
    </div>
  );
}
