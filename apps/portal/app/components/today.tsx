import { useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { CalendarCheck } from "@phosphor-icons/react/dist/csr/CalendarCheck";
import { Gift } from "@phosphor-icons/react/dist/csr/Gift";
import { Airplane } from "@phosphor-icons/react/dist/csr/Airplane";
import { SealCheck } from "@phosphor-icons/react/dist/csr/SealCheck";
import { ShieldCheck } from "@phosphor-icons/react/dist/csr/ShieldCheck";
import { Laptop } from "@phosphor-icons/react/dist/csr/Laptop";
import { Button, NumberTicker } from "@anvi/ui";
import type { Me } from "@anvi/contracts";
import {
  mutate,
  useAttendance,
  useCalendar,
  useLeave,
  useMyAssets,
  useMyPolicies,
  useRuntimeSettings,
} from "../lib/api";
import { captureCurrentLocation } from "../lib/geolocation";
import { usePreferences } from "../lib/preferences";
import { todayCopy as text } from "../lib/copy/today";
import "./today.css";

const minutes = (clock: string) => {
  const [h, m] = clock.split(":").map(Number);
  return h! * 60 + m!;
};
const duration = (total: number) =>
  `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, "0")}m`;
const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
    86400000,
  );

// What a person needs first thing: record the day, see leave left, know the
// next holiday and what is waiting on them. Everything reads data the other
// screens already load; the only action is the existing check-in and check-out.
export function TodayPanel({ me, waiting }: { me: Me; waiting: number }) {
  const canPunch = me.permissions.includes("attendance.self");
  const canLeave = me.permissions.includes("leave.request");
  const approver =
    me.permissions.includes("leave.approve") ||
    me.permissions.includes("attendance.review") ||
    me.permissions.includes("document.review") ||
    me.permissions.includes("onboarding.manage");
  if (!canPunch && !canLeave && !approver) return null;
  return (
    <section className="today" aria-labelledby="today-title">
      <h2 id="today-title">{text.title}</h2>
      <div className="today-grid">
        {canPunch && <AttendanceCard me={me} />}
        {canLeave && <LeaveCard />}
        <HolidayCard />
        {me.permissions.includes("asset.self") && <EquipmentCard />}
        {me.permissions.includes("policy.self") && <PolicyCard />}
        {approver && <DecisionsCard waiting={waiting} />}
      </div>
    </section>
  );
}

function AttendanceCard({ me }: { me: Me }) {
  const { data } = useAttendance(true);
  const runtime = useRuntimeSettings(true).data;
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!data) return <div className="today-card today-skeleton" aria-hidden />;
  const record = data.record;
  const status = data.days.find((d) => d.date === data.today)?.status;
  const offDay =
    status === "leave" || status === "holiday" || status === "weekend";
  const trackingDisabled =
    runtime !== undefined &&
    (!runtime.attendanceEnabled || !runtime.checkInOutEnabled);
  async function punch() {
    setBusy(true);
    setError("");
    try {
      const location = await captureCurrentLocation();
      if (record)
        await mutate("/attendance/check-out", me.csrfToken, {
          version: record.version,
          location,
        });
      else await mutate("/attendance/check-in", me.csrfToken, { location });
      await client.invalidateQueries({ queryKey: ["attendance"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.attendance.failed);
    } finally {
      setBusy(false);
    }
  }
  let headline: string = text.attendance.none;
  let hint: string = text.attendance.noneHint;
  if (offDay) {
    headline =
      status === "leave"
        ? text.attendance.leave
        : status === "holiday"
          ? text.attendance.holiday
          : text.attendance.weekend;
    hint = record
      ? text.attendance.working(record.checkIn)
      : text.attendance.rest;
  } else if (record && !record.checkOut) {
    headline = text.attendance.working(record.checkIn);
    hint = text.attendance.soFar(
      duration(Math.max(minutes(data.now) - minutes(record.checkIn), 0)),
    );
  } else if (record?.checkOut) {
    headline = text.attendance.done;
    hint = `${text.attendance.range(record.checkIn, record.checkOut)} · ${text.attendance.worked(
      duration(minutes(record.checkOut) - minutes(record.checkIn)),
    )}`;
  }
  const finished = Boolean(record?.checkOut);
  return (
    <div className="today-card today-attendance" data-spot>
      <TodayCardBackdrop variant="attendance" />
      <AttendanceArt />
      <span className="today-label">
        <span className="today-label-icon" aria-hidden="true">
          <CalendarCheck size={22} weight="bold" />
        </span>
        {text.attendance.label}
      </span>
      <strong className="today-headline">{headline}</strong>
      <p>{hint}</p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="today-actions">
        {!offDay && !finished && (
          <Button
            className="today-primary-btn"
            isDisabled={busy || trackingDisabled}
            onPress={() => void punch()}
          >
            {busy
              ? text.attendance.saving
              : record
                ? text.attendance.checkOut
                : text.attendance.checkIn}
            {!busy && <ArrowRight size={15} weight="bold" aria-hidden="true" />}
          </Button>
        )}
        <Link className="text-link" to="/attendance">
          {text.attendance.open} <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

function LeaveCard() {
  const { data } = useLeave(true);
  const { reduceMotion } = usePreferences();
  if (!data) return <div className="today-card today-skeleton" aria-hidden />;
  const limited = data.balances.filter(
    (b) => b.annualDays !== null && b.available !== null,
  );
  const available = limited.reduce((sum, b) => sum + (b.available ?? 0), 0);
  const pending = data.requests.filter((r) => r.state === "pending").length;
  return (
    <div className="today-card today-leave" data-spot>
      <span className="today-label">
        <span className="today-label-icon" aria-hidden="true">
          <Airplane size={22} weight="bold" />
        </span>
        {text.leave.label}
      </span>
      {limited.length ? (
        <>
          <p className="today-figure">
            <NumberTicker
              className="today-number"
              value={Math.round(available * 10) / 10}
              disabled={reduceMotion}
            />
            <span className="today-figure-unit">{text.leave.available}</span>
          </p>
          <ul className="today-bars">
            {limited.slice(0, 3).map((b) => (
              <li key={b.id}>
                <span>{b.name}</span>
                <small>{text.leave.left(b.available!, b.annualDays!)}</small>
                <i
                  aria-hidden="true"
                  style={{
                    width: `${Math.min(100, (b.available! / b.annualDays!) * 100)}%`,
                  }}
                />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>{text.leave.none}</p>
      )}
      {pending > 0 && (
        <p className="today-note">{text.leave.pending(pending)}</p>
      )}
      <div className="today-actions">
        <Link className="text-link" to="/leave">
          {text.leave.request} <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

function HolidayCard() {
  const { data } = useCalendar(null);
  if (!data) return <div className="today-card today-skeleton" aria-hidden />;
  return (
    <div className="today-card today-holiday" data-spot>
      <TodayCardBackdrop variant="holiday" />
      <HolidayArt />
      <span className="today-label">
        <span className="today-label-icon" aria-hidden="true">
          <Gift size={22} weight="bold" />
        </span>
        {text.holiday.label}
      </span>
      {data.next ? (
        <>
          <strong className="today-headline">{data.next.name}</strong>
          <p>
            {text.holiday.when(
              data.next.date,
              daysBetween(data.today, data.next.date),
            )}
          </p>
        </>
      ) : (
        <strong className="today-headline">{text.holiday.none}</strong>
      )}
      <div className="today-actions">
        <Link className="today-pill-link" to="/calendar">
          {text.holiday.open} <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

// Shown only while HR is waiting for the person to confirm issued equipment.
function EquipmentCard() {
  const { data } = useMyAssets(true);
  const waiting = data?.current.filter((a) => !a.acknowledgedAt).length ?? 0;
  if (!waiting) return null;
  return (
    <div className="today-card today-urgent" data-spot>
      <span className="today-label">
        <span className="today-label-icon" aria-hidden="true">
          <Laptop size={22} weight="bold" />
        </span>
        {text.equipment.label}
      </span>
      <strong className="today-headline">
        {text.equipment.waiting(waiting)}
      </strong>
      <p>{text.equipment.hint}</p>
      <div className="today-actions">
        <Link className="today-pill-link" to="/assets">
          {text.equipment.open} <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

function PolicyCard() {
  const { data } = useMyPolicies(true);
  if (!data) return <div className="today-card today-skeleton" aria-hidden />;
  return (
    <div
      className={`today-card today-policies ${data.outstanding ? "today-urgent" : ""}`}
      data-spot
    >
      <TodayCardBackdrop variant="policies" />
      <PoliciesArt />
      <span className="today-label">
        <span className="today-label-icon" aria-hidden="true">
          <ShieldCheck size={22} weight="bold" />
        </span>
        {text.policies.label}
      </span>
      {data.outstanding > 0 ? (
        <>
          <strong className="today-headline">
            {text.policies.waiting(data.outstanding)}
          </strong>
          <p>{text.policies.hint}</p>
        </>
      ) : (
        <strong className="today-headline">{text.policies.upToDate}</strong>
      )}
      <div className="today-actions">
        <Link className="today-pill-link" to="/policies">
          {text.policies.open} <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

function DecisionsCard({ waiting }: { waiting: number }) {
  return (
    <div className={`today-card ${waiting ? "today-urgent" : ""}`} data-spot>
      <span className="today-label">
        <span className="today-label-icon" aria-hidden="true">
          <SealCheck size={22} weight="bold" />
        </span>
        {text.decisions.label}
      </span>
      {waiting > 0 ? (
        <>
          <strong className="today-headline">
            {text.decisions.count(waiting)}
          </strong>
          <p>{text.decisions.hint}</p>
        </>
      ) : (
        <strong className="today-headline">{text.decisions.none}</strong>
      )}
      <div className="today-actions">
        <Link className="today-pill-link" to="/approvals">
          {text.decisions.open} <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

function TodayCardBackdrop({
  variant,
}: {
  variant: "attendance" | "holiday" | "policies";
}) {
  const gradPrimary = `today-wave-a-${variant}`;
  const gradSecondary = `today-wave-b-${variant}`;
  return (
    <svg
      className="today-card-backdrop"
      viewBox="0 0 320 220"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradPrimary} x1="40" y1="20" x2="320" y2="210" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
          <stop offset="55%" stopColor="currentColor" stopOpacity="0.06" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.16" />
        </linearGradient>
        <linearGradient id={gradSecondary} x1="120" y1="0" x2="320" y2="220" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.11" />
        </linearGradient>
      </defs>
      {variant === "attendance" ? (
        <>
          <path
            d="M170 -10 C225 45, 195 145, 330 190 L330 -10 Z"
            fill={`url(#${gradPrimary})`}
          />
          <path
            d="M210 225 C220 135, 275 85, 330 40 L330 225 Z"
            fill={`url(#${gradSecondary})`}
          />
        </>
      ) : variant === "holiday" ? (
        <>
          <path
            d="M190 -10 C215 70, 255 120, 330 165 L330 -10 Z"
            fill={`url(#${gradPrimary})`}
          />
          <path
            d="M155 225 C215 170, 260 95, 330 70 L330 225 Z"
            fill={`url(#${gradSecondary})`}
          />
        </>
      ) : (
        <>
          <path
            d="M145 -10 C215 35, 225 130, 330 140 L330 -10 Z"
            fill={`url(#${gradPrimary})`}
          />
          <path
            d="M175 225 C200 135, 255 60, 330 25 L330 225 Z"
            fill={`url(#${gradSecondary})`}
          />
        </>
      )}
    </svg>
  );
}

function AttendanceArt() {
  return (
    <svg
      className="today-card-art"
      viewBox="0 0 88 88"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="42"
        cy="40"
        r="24"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeOpacity="0.24"
        strokeWidth="2.5"
      />
      <path
        d="M42 26v14l9 5"
        stroke="currentColor"
        strokeOpacity="0.42"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect
        x="48"
        y="48"
        width="30"
        height="26"
        rx="6"
        fill="var(--surface)"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="2"
      />
      <rect
        x="48"
        y="48"
        width="30"
        height="8"
        rx="4"
        fill="currentColor"
        fillOpacity="0.28"
      />
      <circle cx="57" cy="63" r="2" fill="currentColor" fillOpacity="0.35" />
      <circle cx="64" cy="63" r="2" fill="currentColor" fillOpacity="0.35" />
      <circle cx="70" cy="63" r="2" fill="currentColor" fillOpacity="0.35" />
    </svg>
  );
}

/* Universal festive calendar + star emblem for any holiday. */
function HolidayArt() {
  return (
    <svg
      className="today-card-art"
      viewBox="0 0 88 88"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="22"
        y="22"
        width="48"
        height="48"
        rx="11"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeOpacity="0.24"
        strokeWidth="2"
      />
      <path
        d="M22 36h48"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="2"
      />
      <path
        d="M34 16v9M58 16v9"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M46 43l3.1 6.4 7 1-5 4.9 1.2 7-6.3-3.3-6.3 3.3 1.2-7-5-4.9 7-1z"
        fill="currentColor"
        fillOpacity="0.3"
      />
      <circle cx="15" cy="30" r="2.5" fill="currentColor" fillOpacity="0.28" />
      <circle cx="76" cy="24" r="3" fill="currentColor" fillOpacity="0.24" />
      <circle cx="77" cy="68" r="2" fill="currentColor" fillOpacity="0.28" />
    </svg>
  );
}

function PoliciesArt() {
  return (
    <svg
      className="today-card-art"
      viewBox="0 0 88 88"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="20"
        y="18"
        width="38"
        height="48"
        rx="8"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="2"
      />
      <path
        d="M29 31h20M29 40h16M29 49h12"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M60 40l16 6v12c0 10.5-6.8 17.8-16 21-9.2-3.2-16-10.5-16-21V46l16-6z"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeOpacity="0.38"
        strokeWidth="2"
      />
      <path
        d="M53.5 58.5l4.2 4.2 8.8-8.8"
        stroke="currentColor"
        strokeOpacity="0.65"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
