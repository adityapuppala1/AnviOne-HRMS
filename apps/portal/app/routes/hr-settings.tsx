import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { ClockCounterClockwise } from "@phosphor-icons/react/dist/csr/ClockCounterClockwise";
import { MapPin } from "@phosphor-icons/react/dist/csr/MapPin";
import { WarningCircle } from "@phosphor-icons/react/dist/csr/WarningCircle";
import {
  Badge,
  BadgeWithDot,
  Button,
  DialogPanel,
  EmptyBlock,
  ErrorState,
  Input,
  LoadingState,
  PageHeader,
  StatusBadge,
  TextArea,
  Toggle,
  UTabs,
} from "@anvi/ui";
import {
  hrSettingsResponseSchema,
  type HrSettings,
  type HrSettingsResponse,
} from "@anvi/contracts";
import { api, useHrSettings } from "../lib/api";
import { hrSettingsCopy as text } from "../lib/copy/hr-settings";
import { googleMapsUrl } from "../lib/geolocation";
import { useWorkspace } from "./workspace";
import "./hr-settings.css";

function parseNumOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function formatAuditValue(val: unknown): string {
  if (val === null || val === undefined || val === "") return "—";
  if (typeof val === "boolean") return val ? "Enabled" : "Disabled";
  return String(val);
}

export default function HrSettingsPage() {
  const { me } = useWorkspace();
  const canManage = me.permissions.includes("settings.manage");
  const query = useHrSettings(canManage);
  const client = useQueryClient();

  const [tab, setTab] = useState("office");
  const [form, setForm] = useState<HrSettings | null>(null);
  const [latText, setLatText] = useState("");
  const [lngText, setLngText] = useState("");
  const [busy, setBusy] = useState(false);
  const [toggleBusyId, setToggleBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [savedMsg, setSavedMsg] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [impactWarnings, setImpactWarnings] = useState<string[]>([]);

  useEffect(() => {
    if (query.data?.settings) {
      setForm(query.data.settings);
      setLatText(
        query.data.settings.officeLatitude !== null
          ? String(query.data.settings.officeLatitude)
          : "",
      );
      setLngText(
        query.data.settings.officeLongitude !== null
          ? String(query.data.settings.officeLongitude)
          : "",
      );
    }
  }, [query.data?.settings]);

  const parsedLat = useMemo(() => parseNumOrNull(latText), [latText]);
  const parsedLng = useMemo(() => parseNumOrNull(lngText), [lngText]);
  const coordsValid =
    parsedLat !== null &&
    parsedLng !== null &&
    !Number.isNaN(parsedLat) &&
    !Number.isNaN(parsedLng) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLng >= -180 &&
    parsedLng <= 180;

  if (!canManage) return <ErrorState message={text.page.noAccess} />;
  if (query.error)
    return (
      <ErrorState
        message={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data || !form) return <LoadingState />;

  const serverSettings = query.data.settings;

  function buildPayload(): HrSettings | null {
    if (!form) return null;
    if (Number.isNaN(parsedLat) || Number.isNaN(parsedLng)) {
      setError(
        "Enter valid numeric coordinates for office latitude and longitude.",
      );
      return null;
    }
    if ((parsedLat === null) !== (parsedLng === null)) {
      setError(
        "Provide both office latitude and longitude, or leave both blank.",
      );
      return null;
    }
    if (parsedLat !== null && (parsedLat < -90 || parsedLat > 90)) {
      setError("Latitude must be between -90 and 90.");
      return null;
    }
    if (parsedLng !== null && (parsedLng < -180 || parsedLng > 180)) {
      setError("Longitude must be between -180 and 180.");
      return null;
    }
    return {
      ...form,
      officeLatitude: parsedLat,
      officeLongitude: parsedLng,
    };
  }

  function detectImpactWarnings(next: HrSettings): string[] {
    const warnings: string[] = [];
    if (next.maintenanceMode && !serverSettings.maintenanceMode) {
      warnings.push(
        "Maintenance mode will block non-admin employees and candidates from using the portal until turned off.",
      );
    }
    if (!next.employeePortalEnabled && serverSettings.employeePortalEnabled) {
      warnings.push(
        "Disabling employee portal access prevents standard employee logins and workspace actions.",
      );
    }
    if (!next.candidatePortalEnabled && serverSettings.candidatePortalEnabled) {
      warnings.push(
        "Disabling candidate portal access blocks onboarding candidates from viewing or submitting forms.",
      );
    }
    if (next.geofencingEnabled && !serverSettings.geofencingEnabled) {
      warnings.push(
        `Strict geofencing will block office check-ins outside ${next.allowedRadiusMeters}m of ${next.officeName}.`,
      );
    }
    if (!next.attendanceEnabled && serverSettings.attendanceEnabled) {
      warnings.push(
        "Disabling attendance tracking stops all check-ins, check-outs, and attendance regularizations.",
      );
    }
    return warnings;
  }

  async function persistSettings(payload: HrSettings) {
    setBusy(true);
    setError("");
    setSavedMsg("");
    try {
      const updated: HrSettingsResponse = await api(
        "/settings/hr",
        hrSettingsResponseSchema,
        {
          method: "PUT",
          headers: { "X-CSRF-Token": me.csrfToken },
          body: JSON.stringify({
            officeName: payload.officeName,
            officeAddress: payload.officeAddress,
            officeLatitude: payload.officeLatitude,
            officeLongitude: payload.officeLongitude,
            allowedRadiusMeters: payload.allowedRadiusMeters,
            maxGpsAccuracyMeters: payload.maxGpsAccuracyMeters,
            geofencingEnabled: payload.geofencingEnabled,
            wfhEnabled: payload.wfhEnabled,
            wfhApprovalRequired: payload.wfhApprovalRequired,
            attendanceEnabled: payload.attendanceEnabled,
            checkInOutEnabled: payload.checkInOutEnabled,
            workStartTime: payload.workStartTime,
            workEndTime: payload.workEndTime,
            lateGraceMinutes: payload.lateGraceMinutes,
            halfDayMinutes: payload.halfDayMinutes,
            fullDayMinutes: payload.fullDayMinutes,
            geolocationRequired: payload.geolocationRequired,
            regularizationEnabled: payload.regularizationEnabled,
            leaveRequestsEnabled: payload.leaveRequestsEnabled,
            leaveApprovalRequired: payload.leaveApprovalRequired,
            leaveCancellationEnabled: payload.leaveCancellationEnabled,
            maintenanceMode: payload.maintenanceMode,
            maintenanceMessage: payload.maintenanceMessage,
            employeePortalEnabled: payload.employeePortalEnabled,
            candidatePortalEnabled: payload.candidatePortalEnabled,
            emailNotificationsEnabled: payload.emailNotificationsEnabled,
            inAppNotificationsEnabled: payload.inAppNotificationsEnabled,
            announcementEnabled: payload.announcementEnabled,
            announcementTitle: payload.announcementTitle,
            announcementMessage: payload.announcementMessage,
            version: serverSettings.version,
          }),
        },
      );
      client.setQueryData(["settings", "hr"], updated);
      await client.invalidateQueries({ queryKey: ["settings"] });
      await client.invalidateQueries({ queryKey: ["attendance"] });
      await client.invalidateQueries({ queryKey: ["wfh"] });
      setConfirmOpen(false);
      setSavedMsg(text.actions.saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save HR settings.");
    } finally {
      setBusy(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSavedMsg("");
    const payload = buildPayload();
    if (!payload) return;
    const warnings = detectImpactWarnings(payload);
    if (warnings.length > 0) {
      setImpactWarnings(warnings);
      setConfirmOpen(true);
      return;
    }
    void persistSettings(payload);
  }

  async function toggleLeaveType(id: string, active: boolean) {
    setToggleBusyId(id);
    setError("");
    setSavedMsg("");
    try {
      const updated = await api(
        `/settings/hr/leave-types/${encodeURIComponent(id)}`,
        hrSettingsResponseSchema,
        {
          method: "PATCH",
          headers: { "X-CSRF-Token": me.csrfToken },
          body: JSON.stringify({ active }),
        },
      );
      client.setQueryData(["settings", "hr"], updated);
      await client.invalidateQueries({ queryKey: ["leave"] });
      setSavedMsg(text.actions.saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update leave type.");
    } finally {
      setToggleBusyId(null);
    }
  }

  return (
    <div className="page-enter hr-settings-page">
      <PageHeader
        title={text.page.title}
        description={text.page.description}
        actions={<Badge>v{serverSettings.version}</Badge>}
      />

      {error && (
        <div role="alert" className="inline-error">
          {error}
        </div>
      )}
      {savedMsg && (
        <div role="status" className="inline-note" style={{ color: "#15803d" }}>
          <Check size={16} weight="bold" /> {savedMsg}
        </div>
      )}

      <UTabs selectedKey={tab} onSelectionChange={(key) => setTab(String(key))}>
        <UTabs.List
          type="button-minimal"
          aria-label="HR settings sections"
          items={[
            { id: "office", label: text.tabs.office },
            { id: "attendance", label: text.tabs.attendance },
            { id: "wfh", label: text.tabs.wfh },
            { id: "leave", label: text.tabs.leave },
            { id: "portal", label: text.tabs.portal },
          ]}
        >
          {(item) => (
            <UTabs.Item key={item.id} id={item.id}>
              {item.label}
            </UTabs.Item>
          )}
        </UTabs.List>

        <UTabs.Panel id="office">
          <div className="hr-settings-grid">
            <form className="hr-settings-panel" onSubmit={handleFormSubmit}>
              <div className="hr-settings-head">
                <div>
                  <h2>{text.office.title}</h2>
                  <p>{text.office.hint}</p>
                </div>
                {coordsValid && (
                  <a
                    href={googleMapsUrl(parsedLat!, parsedLng!)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-link"
                  >
                    <MapPin size={16} />
                    {text.actions.verifyOnMap}{" "}
                    <ArrowUpRight size={15} weight="bold" />
                  </a>
                )}
              </div>

              <div className="hr-settings-fields">
                <Input
                  label={text.office.nameLabel}
                  value={form.officeName}
                  isRequired
                  onChange={(v) => setForm({ ...form, officeName: v })}
                />
                <Input
                  label={text.office.addressLabel}
                  value={form.officeAddress}
                  onChange={(v) => setForm({ ...form, officeAddress: v })}
                />
                <Input
                  label={text.office.latLabel}
                  inputMode="decimal"
                  placeholder="e.g. 12.971599"
                  value={latText}
                  onChange={(v) => setLatText(v)}
                />
                <Input
                  label={text.office.lngLabel}
                  inputMode="decimal"
                  placeholder="e.g. 77.594566"
                  value={lngText}
                  onChange={(v) => setLngText(v)}
                />
                <Input
                  label={text.office.radiusLabel}
                  type="number"
                  value={String(form.allowedRadiusMeters)}
                  onChange={(v) =>
                    setForm({
                      ...form,
                      allowedRadiusMeters: Math.min(
                        50000,
                        Math.max(25, Number(v) || 200),
                      ),
                    })
                  }
                />
                <Input
                  label={text.office.accuracyLabel}
                  type="number"
                  value={String(form.maxGpsAccuracyMeters)}
                  onChange={(v) =>
                    setForm({
                      ...form,
                      maxGpsAccuracyMeters: Math.min(
                        5000,
                        Math.max(10, Number(v) || 250),
                      ),
                    })
                  }
                />
              </div>

              <div className="hr-settings-toggles">
                <Toggle
                  size="md"
                  label={text.office.geofencingLabel}
                  hint={text.office.geofencingHint}
                  isSelected={form.geofencingEnabled}
                  onChange={(v) => setForm({ ...form, geofencingEnabled: v })}
                />
              </div>

              <div className="hr-settings-actions">
                <span style={{ fontSize: "12.5px", color: "var(--muted)" }}>
                  Last updated: {serverSettings.updatedAt}
                </span>
                <Button type="submit" isDisabled={busy}>
                  {busy ? text.actions.saving : text.actions.save}
                </Button>
              </div>
            </form>

            <section
              className="hr-settings-panel"
              aria-labelledby="failed-attempts-heading"
            >
              <div className="hr-settings-head">
                <div>
                  <h2 id="failed-attempts-heading">
                    {text.office.attemptsTitle}
                  </h2>
                  <p>{text.office.attemptsHint}</p>
                </div>
                <BadgeWithDot color="warning" size="sm">
                  {query.data.failedCheckInAttempts.length} logged
                </BadgeWithDot>
              </div>

              {query.data.failedCheckInAttempts.length === 0 ? (
                <EmptyBlock
                  icon={WarningCircle}
                  title={text.office.attemptsEmptyTitle}
                  description={text.office.attemptsEmptyHint}
                />
              ) : (
                <div className="hr-settings-table-wrap">
                  <table className="hr-settings-table">
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Employee</th>
                        <th>Reason</th>
                        <th>Distance</th>
                        <th>Location</th>
                      </tr>
                    </thead>
                    <tbody>
                      {query.data.failedCheckInAttempts.map((a) => (
                        <tr key={a.id}>
                          <td>
                            {a.attemptedAt
                              .replace("T", " ")
                              .replace("Z", " UTC")}
                          </td>
                          <td>
                            <strong>{a.employeeName ?? a.employeeId}</strong>
                            {a.department ? ` · ${a.department}` : ""}
                          </td>
                          <td>
                            <StatusBadge color="error" size="sm">
                              {a.reasonCode}
                            </StatusBadge>{" "}
                            <span style={{ color: "var(--muted)" }}>
                              {a.reasonMessage}
                            </span>
                          </td>
                          <td>
                            {a.distanceMeters !== null
                              ? `${a.distanceMeters}m / ${a.allowedRadiusMeters ?? "—"}m`
                              : "—"}
                          </td>
                          <td>
                            {a.latitude !== null && a.longitude !== null ? (
                              <a
                                href={googleMapsUrl(a.latitude, a.longitude)}
                                target="_blank"
                                rel="noreferrer"
                                className="text-link"
                              >
                                {a.latitude.toFixed(5)},{" "}
                                {a.longitude.toFixed(5)}{" "}
                                {a.accuracyMeters !== null
                                  ? `(±${Math.round(a.accuracyMeters)}m)`
                                  : ""}
                              </a>
                            ) : (
                              a.locStatus
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </UTabs.Panel>

        <UTabs.Panel id="attendance">
          <form className="hr-settings-panel" onSubmit={handleFormSubmit}>
            <div className="hr-settings-head">
              <div>
                <h2>{text.attendance.title}</h2>
                <p>{text.attendance.hint}</p>
              </div>
            </div>

            <div className="hr-settings-toggles">
              <Toggle
                size="md"
                label={text.attendance.enabledLabel}
                hint={text.attendance.enabledHint}
                isSelected={form.attendanceEnabled}
                onChange={(v) => setForm({ ...form, attendanceEnabled: v })}
              />
              <Toggle
                size="md"
                label={text.attendance.checkInOutLabel}
                hint={text.attendance.checkInOutHint}
                isSelected={form.checkInOutEnabled}
                onChange={(v) => setForm({ ...form, checkInOutEnabled: v })}
              />
              <Toggle
                size="md"
                label={text.attendance.geoRequiredLabel}
                hint={text.attendance.geoRequiredHint}
                isSelected={form.geolocationRequired}
                onChange={(v) => setForm({ ...form, geolocationRequired: v })}
              />
              <Toggle
                size="md"
                label={text.office.geofencingLabel}
                hint={text.office.geofencingHint}
                isSelected={form.geofencingEnabled}
                onChange={(v) => setForm({ ...form, geofencingEnabled: v })}
              />
              <Toggle
                size="md"
                label={text.attendance.regularizationLabel}
                hint={text.attendance.regularizationHint}
                isSelected={form.regularizationEnabled}
                onChange={(v) => setForm({ ...form, regularizationEnabled: v })}
              />
            </div>

            <div className="hr-settings-fields">
              <Input
                label={text.attendance.workStartLabel}
                type="time"
                value={form.workStartTime}
                isRequired
                onChange={(v) => setForm({ ...form, workStartTime: v })}
              />
              <Input
                label={text.attendance.workEndLabel}
                type="time"
                value={form.workEndTime}
                isRequired
                onChange={(v) => setForm({ ...form, workEndTime: v })}
              />
              <Input
                label={text.attendance.graceLabel}
                type="number"
                value={String(form.lateGraceMinutes)}
                onChange={(v) =>
                  setForm({
                    ...form,
                    lateGraceMinutes: Math.min(
                      240,
                      Math.max(0, Number(v) || 0),
                    ),
                  })
                }
              />
              <Input
                label={text.attendance.halfDayLabel}
                type="number"
                value={String(form.halfDayMinutes)}
                onChange={(v) =>
                  setForm({
                    ...form,
                    halfDayMinutes: Math.min(
                      720,
                      Math.max(30, Number(v) || 240),
                    ),
                  })
                }
              />
              <Input
                label={text.attendance.fullDayLabel}
                type="number"
                value={String(form.fullDayMinutes)}
                onChange={(v) =>
                  setForm({
                    ...form,
                    fullDayMinutes: Math.min(
                      960,
                      Math.max(60, Number(v) || 480),
                    ),
                  })
                }
              />
            </div>

            <div className="hr-settings-actions">
              <span style={{ fontSize: "12.5px", color: "var(--muted)" }}>
                Policies apply immediately to check-ins, daily totals, and late
                counts.
              </span>
              <Button type="submit" isDisabled={busy}>
                {busy ? text.actions.saving : text.actions.save}
              </Button>
            </div>
          </form>
        </UTabs.Panel>

        <UTabs.Panel id="wfh">
          <form className="hr-settings-panel" onSubmit={handleFormSubmit}>
            <div className="hr-settings-head">
              <div>
                <h2>{text.wfh.title}</h2>
                <p>{text.wfh.hint}</p>
              </div>
            </div>

            <div className="hr-settings-toggles">
              <Toggle
                size="md"
                label={text.wfh.enabledLabel}
                hint={text.wfh.enabledHint}
                isSelected={form.wfhEnabled}
                onChange={(v) => setForm({ ...form, wfhEnabled: v })}
              />
              <Toggle
                size="md"
                label={text.wfh.approvalLabel}
                hint={text.wfh.approvalHint}
                isSelected={form.wfhApprovalRequired}
                onChange={(v) => setForm({ ...form, wfhApprovalRequired: v })}
              />
            </div>

            <div className="hr-settings-actions">
              <span style={{ fontSize: "12.5px", color: "var(--muted)" }}>
                Disabling WFH preserves all historical WFH records for
                reporting.
              </span>
              <Button type="submit" isDisabled={busy}>
                {busy ? text.actions.saving : text.actions.save}
              </Button>
            </div>
          </form>
        </UTabs.Panel>

        <UTabs.Panel id="leave">
          <div className="hr-settings-grid">
            <form className="hr-settings-panel" onSubmit={handleFormSubmit}>
              <div className="hr-settings-head">
                <div>
                  <h2>{text.leave.title}</h2>
                  <p>{text.leave.hint}</p>
                </div>
              </div>

              <div className="hr-settings-toggles">
                <Toggle
                  size="md"
                  label={text.leave.requestsLabel}
                  hint={text.leave.requestsHint}
                  isSelected={form.leaveRequestsEnabled}
                  onChange={(v) =>
                    setForm({ ...form, leaveRequestsEnabled: v })
                  }
                />
                <Toggle
                  size="md"
                  label={text.leave.approvalLabel}
                  hint={text.leave.approvalHint}
                  isSelected={form.leaveApprovalRequired}
                  onChange={(v) =>
                    setForm({ ...form, leaveApprovalRequired: v })
                  }
                />
                <Toggle
                  size="md"
                  label={text.leave.cancelLabel}
                  hint={text.leave.cancelHint}
                  isSelected={form.leaveCancellationEnabled}
                  onChange={(v) =>
                    setForm({ ...form, leaveCancellationEnabled: v })
                  }
                />
              </div>

              <div className="hr-settings-actions">
                <span />
                <Button type="submit" isDisabled={busy}>
                  {busy ? text.actions.saving : text.actions.save}
                </Button>
              </div>
            </form>

            <section
              className="hr-settings-panel"
              aria-labelledby="leave-types-head"
            >
              <div className="hr-settings-head">
                <div>
                  <h2 id="leave-types-head">{text.leave.typesTitle}</h2>
                  <p>{text.leave.typesHint}</p>
                </div>
              </div>

              <div style={{ display: "grid", gap: "10px" }}>
                {query.data.leaveTypes.map((lt) => (
                  <div key={lt.id} className="hr-settings-leave-type-row">
                    <div>
                      <strong>
                        {lt.name} ({lt.code})
                      </strong>
                      <p
                        style={{
                          margin: "2px 0 0",
                          fontSize: "12.5px",
                          color: "var(--muted)",
                        }}
                      >
                        {lt.annualDays !== null
                          ? `${lt.annualDays} days/year`
                          : "Unbounded"}
                        {" · "}
                        {lt.paid ? "Paid" : "Unpaid"}
                      </p>
                    </div>
                    <Toggle
                      size="md"
                      aria-label={`Toggle ${lt.name}`}
                      isDisabled={toggleBusyId === lt.id}
                      isSelected={lt.active}
                      onChange={(nextActive) =>
                        void toggleLeaveType(lt.id, nextActive)
                      }
                    />
                  </div>
                ))}
              </div>
            </section>
          </div>
        </UTabs.Panel>

        <UTabs.Panel id="portal">
          <form className="hr-settings-panel" onSubmit={handleFormSubmit}>
            <div className="hr-settings-head">
              <div>
                <h2>{text.portal.title}</h2>
                <p>{text.portal.hint}</p>
              </div>
            </div>

            <div className="hr-settings-toggles">
              <Toggle
                size="md"
                label={text.portal.maintenanceLabel}
                hint={text.portal.maintenanceHint}
                isSelected={form.maintenanceMode}
                onChange={(v) => setForm({ ...form, maintenanceMode: v })}
              />
              <Toggle
                size="md"
                label={text.portal.employeePortalLabel}
                hint={text.portal.employeePortalHint}
                isSelected={form.employeePortalEnabled}
                onChange={(v) => setForm({ ...form, employeePortalEnabled: v })}
              />
              <Toggle
                size="md"
                label={text.portal.candidatePortalLabel}
                hint={text.portal.candidatePortalHint}
                isSelected={form.candidatePortalEnabled}
                onChange={(v) =>
                  setForm({ ...form, candidatePortalEnabled: v })
                }
              />
              <Toggle
                size="md"
                label={text.portal.emailNotifyLabel}
                isSelected={form.emailNotificationsEnabled}
                onChange={(v) =>
                  setForm({ ...form, emailNotificationsEnabled: v })
                }
              />
              <Toggle
                size="md"
                label={text.portal.inAppNotifyLabel}
                isSelected={form.inAppNotificationsEnabled}
                onChange={(v) =>
                  setForm({ ...form, inAppNotificationsEnabled: v })
                }
              />
              <Toggle
                size="md"
                label={text.portal.bannerLabel}
                isSelected={form.announcementEnabled}
                onChange={(v) => setForm({ ...form, announcementEnabled: v })}
              />
            </div>

            <div style={{ display: "grid", gap: "14px" }}>
              <TextArea
                label={text.portal.maintenanceMsgLabel}
                value={form.maintenanceMessage}
                onChange={(v) => setForm({ ...form, maintenanceMessage: v })}
              />
              <Input
                label={text.portal.bannerTitleLabel}
                value={form.announcementTitle}
                onChange={(v) => setForm({ ...form, announcementTitle: v })}
              />
              <TextArea
                label={text.portal.bannerMsgLabel}
                value={form.announcementMessage}
                onChange={(v) => setForm({ ...form, announcementMessage: v })}
              />
            </div>

            <div className="hr-settings-actions">
              <span />
              <Button type="submit" isDisabled={busy}>
                {busy ? text.actions.saving : text.actions.save}
              </Button>
            </div>
          </form>
        </UTabs.Panel>
      </UTabs>

      <section
        className="hr-settings-panel"
        aria-labelledby="settings-audit-head"
      >
        <div className="hr-settings-head">
          <div>
            <h2 id="settings-audit-head">{text.audit.title}</h2>
            <p>{text.audit.hint}</p>
          </div>
          <ClockCounterClockwise size={18} />
        </div>

        {query.data.audit.length === 0 ? (
          <EmptyBlock
            icon={ClockCounterClockwise}
            title={text.audit.emptyTitle}
            description={text.audit.emptyHint}
          />
        ) : (
          <div className="hr-settings-table-wrap">
            <table className="hr-settings-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Changed by</th>
                  <th>Setting</th>
                  <th>Previous</th>
                  <th>New</th>
                </tr>
              </thead>
              <tbody>
                {query.data.audit.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      {entry.changedAt.replace("T", " ").replace("Z", " UTC")}
                    </td>
                    <td>{entry.changedByLabel ?? "HR Admin"}</td>
                    <td>
                      <code>{entry.settingKey}</code>
                    </td>
                    <td>{formatAuditValue(entry.previousValue)}</td>
                    <td>
                      <strong>{formatAuditValue(entry.newValue)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DialogPanel
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!busy) setConfirmOpen(open);
        }}
        title={text.actions.confirmTitle}
      >
        <div style={{ display: "grid", gap: "14px" }}>
          <ul
            style={{
              margin: 0,
              paddingLeft: "18px",
              display: "grid",
              gap: "6px",
            }}
          >
            {impactWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <div
            style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}
          >
            <Button
              variant="secondary"
              isDisabled={busy}
              onPress={() => setConfirmOpen(false)}
            >
              {text.actions.confirmCancel}
            </Button>
            <Button
              isDisabled={busy}
              onPress={() => {
                const payload = buildPayload();
                if (payload) void persistSettings(payload);
              }}
            >
              {busy ? text.actions.saving : text.actions.confirmProceed}
            </Button>
          </div>
        </div>
      </DialogPanel>
    </div>
  );
}
