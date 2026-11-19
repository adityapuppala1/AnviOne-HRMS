import { useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Bank } from "@phosphor-icons/react/dist/csr/Bank";
import { Briefcase } from "@phosphor-icons/react/dist/csr/Briefcase";
import { Buildings } from "@phosphor-icons/react/dist/csr/Buildings";
import { CalendarBlank } from "@phosphor-icons/react/dist/csr/CalendarBlank";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { DownloadSimple } from "@phosphor-icons/react/dist/csr/DownloadSimple";
import { EnvelopeSimple } from "@phosphor-icons/react/dist/csr/EnvelopeSimple";
import { FileImage } from "@phosphor-icons/react/dist/csr/FileImage";
import { FilePdf } from "@phosphor-icons/react/dist/csr/FilePdf";
import { Fingerprint } from "@phosphor-icons/react/dist/csr/Fingerprint";
import { GraduationCap } from "@phosphor-icons/react/dist/csr/GraduationCap";
import { IdentificationCard } from "@phosphor-icons/react/dist/csr/IdentificationCard";
import { MapPin } from "@phosphor-icons/react/dist/csr/MapPin";
import { ShieldCheck } from "@phosphor-icons/react/dist/csr/ShieldCheck";
import { SignIn } from "@phosphor-icons/react/dist/csr/SignIn";
import { SignOut } from "@phosphor-icons/react/dist/csr/SignOut";
import {
  Avatar,
  Button,
  EmptyBlock,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
  UTabs,
} from "@anvi/ui";
import {
  mutate,
  useAttendance,
  useEmployee,
  useEmployeeDocuments,
} from "../lib/api";
import { useWorkspace } from "./workspace";
import { MineView } from "./details";
import "./details.css";

const toMinutes = (clock: string) => {
  const [h, m] = clock.split(":").map(Number);
  return h! * 60 + m!;
};

const formatDuration = (total: number) =>
  `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, "0")}m`;

export default function MyProfile() {
  const { me } = useWorkspace();
  const employeeId = me.employeeId;
  const client = useQueryClient();

  const employeeQuery = useEmployee(employeeId);
  const attendanceQuery = useAttendance(Boolean(employeeId));
  const docsQuery = useEmployeeDocuments(
    employeeId,
    Boolean(employeeId && employeeQuery.data),
  );

  const [activeTab, setActiveTab] = useState<string>("work");
  const [punching, setPunching] = useState(false);
  const [punchError, setPunchError] = useState("");

  if (!employeeId) {
    return <ErrorState message="You do not have an active employee profile." />;
  }

  if (employeeQuery.error) {
    return (
      <div className="page-enter profile-page">
        <ErrorState
          message={
            employeeQuery.error instanceof Error
              ? employeeQuery.error.message
              : "Unable to load your profile."
          }
          onRetry={() => void employeeQuery.refetch()}
        />
      </div>
    );
  }

  if (!employeeQuery.data) {
    return (
      <div className="page-enter profile-page">
        <LoadingState />
      </div>
    );
  }

  const employee = employeeQuery.data;
  const attendance = attendanceQuery.data;
  const record = attendance?.record;
  const todayDay = attendance?.days?.find((d) => d.date === attendance?.today);

  async function handlePunch() {
    setPunching(true);
    setPunchError("");
    try {
      if (record) {
        await mutate("/attendance/check-out", me.csrfToken, {
          version: record.version,
        });
      } else {
        await mutate("/attendance/check-in", me.csrfToken, {});
      }
      await client.invalidateQueries({ queryKey: ["attendance"] });
    } catch (err) {
      setPunchError(
        err instanceof Error ? err.message : "Punch action failed.",
      );
    } finally {
      setPunching(false);
    }
  }

  const joinedFormatted = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${employee.joinedOn}T00:00:00Z`));

  const intake = employee.intake;

  return (
    <div className="page-enter profile-page">
      <PageHeader
        eyebrow="Identity & Records"
        title="My Profile"
        description="View and manage your employment records, personal details, verified documents, and daily attendance."
      />

      {/* Hero Overview Card */}
      <section className="profile-hero" aria-label="Profile overview">
        <div className="profile-hero-main">
          <Avatar
            name={employee.name}
            initials={employee.initials}
            size="large"
          />
          <div className="profile-hero-copy">
            <div className="profile-title-row">
              <h1>{employee.name}</h1>
              <StatusBadge
                color={employee.status === "active" ? "success" : "warning"}
                size="sm"
                type="pill-color"
              >
                {employee.status === "active" ? "Active" : "Notice"}
              </StatusBadge>
              <span className="profile-code-badge">{employee.code}</span>
            </div>
            <p className="profile-role">{employee.title}</p>
            <div className="profile-hero-meta">
              <span>
                <Buildings size={16} aria-hidden="true" />
                {employee.department}
              </span>
              <span>
                <MapPin size={16} aria-hidden="true" />
                {employee.location}
              </span>
              <span>
                <EnvelopeSimple size={16} aria-hidden="true" />
                {employee.email}
              </span>
            </div>
          </div>
        </div>

        {/* Attendance Bridge Card */}
        <div className="profile-hero-attendance" style={{ minWidth: "300px" }}>
          <div
            style={{
              padding: "16px",
              borderRadius: "12px",
              background: "var(--surface)",
              border: "1px solid var(--line)",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--muted)",
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                }}
              >
                <Fingerprint size={16} weight="duotone" />
                Today's Attendance
              </span>
              <Link
                to="/attendance"
                className="text-link"
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "3px",
                }}
              >
                Full Module <ArrowUpRight size={13} />
              </Link>
            </div>

            <div>
              {record?.checkOut ? (
                <p
                  style={{
                    margin: 0,
                    fontWeight: 600,
                    color: "var(--brand-ink)",
                  }}
                >
                  Completed · {record.checkIn} – {record.checkOut} (
                  {formatDuration(
                    toMinutes(record.checkOut) - toMinutes(record.checkIn),
                  )}
                  )
                </p>
              ) : record?.checkIn ? (
                <p
                  style={{
                    margin: 0,
                    fontWeight: 600,
                    color: "var(--brand-ink)",
                  }}
                >
                  Checked In at {record.checkIn}
                  {attendance?.now && (
                    <span
                      style={{
                        fontSize: "12px",
                        fontWeight: 400,
                        color: "var(--muted)",
                        marginLeft: "6px",
                      }}
                    >
                      (
                      {formatDuration(
                        Math.max(
                          0,
                          toMinutes(attendance.now) -
                            toMinutes(record.checkIn),
                        ),
                      )}{" "}
                      so far)
                    </span>
                  )}
                </p>
              ) : todayDay?.status === "leave" ? (
                <p style={{ margin: 0, fontWeight: 600, color: "var(--muted)" }}>
                  On Approved Leave today
                </p>
              ) : todayDay?.status === "holiday" ? (
                <p style={{ margin: 0, fontWeight: 600, color: "var(--muted)" }}>
                  Holiday: {todayDay.holiday ?? "Public Holiday"}
                </p>
              ) : todayDay?.status === "weekend" ? (
                <p style={{ margin: 0, fontWeight: 600, color: "var(--muted)" }}>
                  Weekend
                </p>
              ) : (
                <p style={{ margin: 0, fontWeight: 600, color: "var(--muted)" }}>
                  Not punched in yet
                </p>
              )}
            </div>

            {punchError && (
              <p
                role="alert"
                className="inline-error"
                style={{ margin: 0, fontSize: "12px" }}
              >
                {punchError}
              </p>
            )}

            {!record?.checkOut &&
              todayDay?.status !== "leave" &&
              todayDay?.status !== "holiday" &&
              todayDay?.status !== "weekend" && (
                <div style={{ marginTop: "4px" }}>
                  <Button
                    variant={record ? "secondary" : "primary"}
                    isDisabled={punching}
                    onPress={() => void handlePunch()}
                  >
                    {record ? (
                      <>
                        <SignOut size={16} />
                        {punching ? "Saving…" : "Check Out"}
                      </>
                    ) : (
                      <>
                        <SignIn size={16} />
                        {punching ? "Saving…" : "Check In"}
                      </>
                    )}
                  </Button>
                </div>
              )}
          </div>
        </div>
      </section>

      {/* Unified Tab Navigation */}
      <section className="profile-tabs-wrapper">
        <UTabs
          selectedKey={activeTab}
          onSelectionChange={(key) => setActiveTab(String(key))}
        >
          <UTabs.List type="underline" aria-label="Profile Sections">
            <UTabs.Item id="work">Work &amp; Organization</UTabs.Item>
            <UTabs.Item id="personal">Personal &amp; Contact</UTabs.Item>
            <UTabs.Item id="education">Education &amp; Experience</UTabs.Item>
            <UTabs.Item id="documents">Documents &amp; Statutory</UTabs.Item>
          </UTabs.List>

          {/* TAB 1: WORK & ORGANIZATION */}
          <UTabs.Panel id="work" className="tab-panel">
            <h2>Work &amp; Employment Details</h2>
            <p className="section-description">
              Official company assignments, reporting hierarchy, and job classification.
            </p>

            <dl className="profile-details">
              <div>
                <dt>
                  <Fingerprint size={20} weight="duotone" />
                  Employee ID
                </dt>
                <dd>
                  <strong>{employee.code}</strong>
                </dd>
              </div>
              <div>
                <dt>
                  <Briefcase size={20} weight="duotone" />
                  Designation / Role
                </dt>
                <dd>{employee.title}</dd>
              </div>
              <div>
                <dt>
                  <Buildings size={20} weight="duotone" />
                  Department
                </dt>
                <dd>{employee.department}</dd>
              </div>
              <div>
                <dt>
                  <MapPin size={20} weight="duotone" />
                  Work Location
                </dt>
                <dd>{employee.location}</dd>
              </div>
              <div>
                <dt>
                  <CalendarBlank size={20} weight="duotone" />
                  Date of Joining
                </dt>
                <dd>{joinedFormatted}</dd>
              </div>
              <div>
                <dt>
                  <EnvelopeSimple size={20} weight="duotone" />
                  Official Company Email
                </dt>
                <dd>{employee.email}</dd>
              </div>
              <div>
                <dt>
                  <Check size={20} weight="duotone" />
                  Employment Status
                </dt>
                <dd>
                  <StatusBadge
                    color={employee.status === "active" ? "success" : "warning"}
                    size="sm"
                  >
                    {employee.status === "active" ? "Active" : "Notice"}
                  </StatusBadge>
                </dd>
              </div>
              {employee.classificationRestricted ? null : (
                <>
                  {employee.designation && (
                    <div>
                      <dt>
                        <IdentificationCard size={20} weight="duotone" />
                        Official Designation Code
                      </dt>
                      <dd>
                        {employee.designation.name} ({employee.designation.code})
                      </dd>
                    </div>
                  )}
                  {employee.grade && (
                    <div>
                      <dt>
                        <ShieldCheck size={20} weight="duotone" />
                        Grade
                      </dt>
                      <dd>
                        {employee.grade.name} ({employee.grade.code})
                      </dd>
                    </div>
                  )}
                  {employee.costCenter && (
                    <div>
                      <dt>
                        <Bank size={20} weight="duotone" />
                        Cost Center
                      </dt>
                      <dd>
                        {employee.costCenter.name} ({employee.costCenter.code})
                      </dd>
                    </div>
                  )}
                </>
              )}
            </dl>

            {/* Reporting Manager Section */}
            <h3 style={{ marginTop: "32px", marginBottom: "8px" }}>
              Reporting Manager
            </h3>
            {employee.manager ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "16px",
                  padding: "16px 20px",
                  borderRadius: "12px",
                  border: "1px solid var(--line)",
                  background: "var(--surface)",
                  maxWidth: "540px",
                }}
              >
                <Avatar
                  name={employee.manager.name}
                  initials={employee.manager.initials}
                  size="large"
                />
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <strong style={{ fontSize: "16px" }}>
                      {employee.manager.name}
                    </strong>
                    <span className="profile-code-badge">
                      {employee.manager.code}
                    </span>
                  </div>
                  <p
                    style={{
                      margin: "2px 0 0",
                      fontSize: "13px",
                      color: "var(--muted)",
                    }}
                  >
                    {employee.manager.title}
                  </p>
                  <p
                    style={{
                      margin: "4px 0 0",
                      fontSize: "12px",
                      color: "var(--brand-ink)",
                    }}
                  >
                    {employee.manager.email}
                  </p>
                </div>
              </div>
            ) : (
              <p style={{ color: "var(--muted)", fontSize: "14px" }}>
                Direct report to Legal Entity management.
              </p>
            )}
          </UTabs.Panel>

          {/* TAB 2: PERSONAL & CONTACT */}
          <UTabs.Panel id="personal" className="tab-panel">
            {intake?.personal && (
              <section style={{ marginBottom: "28px" }}>
                <h2>Personal Attributes</h2>
                <p className="section-description">
                  Basic demographic and personal information submitted during onboarding intake.
                </p>
                <dl className="profile-details">
                  {intake.personal.fullNameAsPerAadhaar && (
                    <div>
                      <dt>Full Name (as per Aadhaar)</dt>
                      <dd>{intake.personal.fullNameAsPerAadhaar}</dd>
                    </div>
                  )}
                  {intake.personal.dobAsPerSsc && (
                    <div>
                      <dt>Date of Birth</dt>
                      <dd>{intake.personal.dobAsPerSsc}</dd>
                    </div>
                  )}
                  {intake.personal.gender && (
                    <div>
                      <dt>Gender</dt>
                      <dd>{intake.personal.gender}</dd>
                    </div>
                  )}
                  {intake.personal.bloodGroup && (
                    <div>
                      <dt>Blood Group</dt>
                      <dd>{intake.personal.bloodGroup}</dd>
                    </div>
                  )}
                  {intake.personal.maritalStatus && (
                    <div>
                      <dt>Marital Status</dt>
                      <dd>{intake.personal.maritalStatus}</dd>
                    </div>
                  )}
                  {intake.personal.fatherName && (
                    <div>
                      <dt>Father's Name</dt>
                      <dd>{intake.personal.fatherName}</dd>
                    </div>
                  )}
                  {intake.personal.motherName && (
                    <div>
                      <dt>Mother's Name</dt>
                      <dd>{intake.personal.motherName}</dd>
                    </div>
                  )}
                  {intake.personal.spouseName && (
                    <div>
                      <dt>Spouse's Name</dt>
                      <dd>{intake.personal.spouseName}</dd>
                    </div>
                  )}
                </dl>
              </section>
            )}

            {/* Embedded MineView for Contact Details with PRF-01 Request Workflow */}
            <div style={{ marginTop: "16px" }}>
              <MineView showHeader={false} />
            </div>
          </UTabs.Panel>

          {/* TAB 3: EDUCATION & EXPERIENCE */}
          <UTabs.Panel id="education" className="tab-panel">
            <h2>Education &amp; Work Background</h2>
            <p className="section-description">
              Educational history, prior employment records, and skills recorded from candidate onboarding.
            </p>

            {intake?.education ? (
              <section style={{ marginBottom: "28px" }}>
                <h3>Educational Qualifications</h3>
                <dl className="profile-details">
                  {intake.education.matric10th && (
                    <div>
                      <dt>
                        <GraduationCap size={20} weight="duotone" />
                        10th / Secondary (Matric)
                      </dt>
                      <dd>
                        {intake.education.matric10th}
                        {intake.education.matricYearOfPassing && (
                          <span style={{ color: "var(--muted)", marginLeft: "6px" }}>
                            ({intake.education.matricYearOfPassing})
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                  {intake.education.intermediate12th && (
                    <div>
                      <dt>
                        <GraduationCap size={20} weight="duotone" />
                        12th / Higher Secondary
                      </dt>
                      <dd>
                        {intake.education.intermediate12th}
                        {intake.education.intermediateYearOfPassing && (
                          <span style={{ color: "var(--muted)", marginLeft: "6px" }}>
                            ({intake.education.intermediateYearOfPassing})
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                  {intake.education.diploma && (
                    <div>
                      <dt>
                        <GraduationCap size={20} weight="duotone" />
                        Diploma
                      </dt>
                      <dd>
                        {intake.education.diploma}
                        {intake.education.diplomaYearOfPassing && (
                          <span style={{ color: "var(--muted)", marginLeft: "6px" }}>
                            ({intake.education.diplomaYearOfPassing})
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                  {intake.education.graduation && (
                    <div>
                      <dt>
                        <GraduationCap size={20} weight="duotone" />
                        Graduation / Bachelor's Degree
                      </dt>
                      <dd>
                        {intake.education.graduation}
                        {intake.education.graduationYearOfPassing && (
                          <span style={{ color: "var(--muted)", marginLeft: "6px" }}>
                            ({intake.education.graduationYearOfPassing})
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                  {intake.education.postGraduation && (
                    <div>
                      <dt>
                        <GraduationCap size={20} weight="duotone" />
                        Post Graduation / Master's Degree
                      </dt>
                      <dd>
                        {intake.education.postGraduation}
                        {intake.education.postGraduationYearOfPassing && (
                          <span style={{ color: "var(--muted)", marginLeft: "6px" }}>
                            ({intake.education.postGraduationYearOfPassing})
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
              </section>
            ) : (
              <p style={{ color: "var(--muted)" }}>
                No educational qualifications recorded.
              </p>
            )}

            {intake?.experience && (
              <section style={{ marginBottom: "28px" }}>
                <h3>Previous Employment</h3>
                <dl className="profile-details">
                  {intake.experience.previousOrganisationName && (
                    <div>
                      <dt>Previous Organization</dt>
                      <dd>{intake.experience.previousOrganisationName}</dd>
                    </div>
                  )}
                  {intake.experience.totalExp && (
                    <div>
                      <dt>Total Experience</dt>
                      <dd>{intake.experience.totalExp}</dd>
                    </div>
                  )}
                  {intake.experience.initialDesignation && (
                    <div>
                      <dt>Initial Designation</dt>
                      <dd>{intake.experience.initialDesignation}</dd>
                    </div>
                  )}
                  {intake.experience.lastDesignation && (
                    <div>
                      <dt>Last Designation</dt>
                      <dd>{intake.experience.lastDesignation}</dd>
                    </div>
                  )}
                </dl>
              </section>
            )}

            {intake?.skills && (
              <section>
                <h3>Skills &amp; Interests</h3>
                <dl className="profile-details">
                  {intake.skills.skills && (
                    <div>
                      <dt>Key Skills</dt>
                      <dd>{intake.skills.skills}</dd>
                    </div>
                  )}
                  {intake.skills.hobbies && (
                    <div>
                      <dt>Hobbies</dt>
                      <dd>{intake.skills.hobbies}</dd>
                    </div>
                  )}
                  {intake.skills.interests && (
                    <div>
                      <dt>Interests</dt>
                      <dd>{intake.skills.interests}</dd>
                    </div>
                  )}
                  {intake.skills.achievements && (
                    <div>
                      <dt>Achievements</dt>
                      <dd>{intake.skills.achievements}</dd>
                    </div>
                  )}
                </dl>
              </section>
            )}
          </UTabs.Panel>

          {/* TAB 4: DOCUMENTS & STATUTORY */}
          <UTabs.Panel id="documents" className="tab-panel">
            <h2>Documents &amp; Statutory Records</h2>
            <p className="section-description">
              Verified identity and compliance documents transferred during onboarding, along with masked statutory details.
            </p>

            {/* Masked Statutory & Bank Details */}
            {intake?.statutoryMasked && (
              <section
                style={{
                  marginBottom: "32px",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                  gap: "16px",
                }}
              >
                <div
                  style={{
                    padding: "18px",
                    borderRadius: "12px",
                    border: "1px solid var(--line)",
                    background: "var(--surface)",
                  }}
                >
                  <h3
                    style={{
                      margin: "0 0 12px",
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      fontSize: "14px",
                    }}
                  >
                    <ShieldCheck size={18} weight="duotone" />
                    Statutory Identification
                  </h3>
                  <dl className="details-list" style={{ margin: 0 }}>
                    {intake.statutoryMasked.aadharNumberMasked && (
                      <div>
                        <dt>Aadhaar Number</dt>
                        <dd>{intake.statutoryMasked.aadharNumberMasked}</dd>
                      </div>
                    )}
                    {intake.statutoryMasked.panNumberMasked && (
                      <div>
                        <dt>PAN Number</dt>
                        <dd>{intake.statutoryMasked.panNumberMasked}</dd>
                      </div>
                    )}
                    {intake.statutoryMasked.uanNumberMasked && (
                      <div>
                        <dt>UAN Number</dt>
                        <dd>{intake.statutoryMasked.uanNumberMasked}</dd>
                      </div>
                    )}
                    {intake.statutoryMasked.esicNumberMasked && (
                      <div>
                        <dt>ESIC Number</dt>
                        <dd>{intake.statutoryMasked.esicNumberMasked}</dd>
                      </div>
                    )}
                    {intake.statutoryMasked.passportNumberMasked && (
                      <div>
                        <dt>Passport Number</dt>
                        <dd>{intake.statutoryMasked.passportNumberMasked}</dd>
                      </div>
                    )}
                  </dl>
                </div>

                <div
                  style={{
                    padding: "18px",
                    borderRadius: "12px",
                    border: "1px solid var(--line)",
                    background: "var(--surface)",
                  }}
                >
                  <h3
                    style={{
                      margin: "0 0 12px",
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      fontSize: "14px",
                    }}
                  >
                    <Bank size={18} weight="duotone" />
                    Salary Bank Account
                  </h3>
                  <dl className="details-list" style={{ margin: 0 }}>
                    {intake.statutoryMasked.bankName && (
                      <div>
                        <dt>Bank Name</dt>
                        <dd>{intake.statutoryMasked.bankName}</dd>
                      </div>
                    )}
                    {intake.statutoryMasked.bankAccountNumberMasked && (
                      <div>
                        <dt>Account Number</dt>
                        <dd>
                          {intake.statutoryMasked.bankAccountNumberMasked}
                        </dd>
                      </div>
                    )}
                    {intake.statutoryMasked.bankIfscCode && (
                      <div>
                        <dt>IFSC Code</dt>
                        <dd>{intake.statutoryMasked.bankIfscCode}</dd>
                      </div>
                    )}
                    {intake.statutoryMasked.bankBranch && (
                      <div>
                        <dt>Branch</dt>
                        <dd>{intake.statutoryMasked.bankBranch}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              </section>
            )}

            {/* Verified Documents List */}
            <h3>Verified Documents</h3>
            {!docsQuery.data || docsQuery.data.items.length === 0 ? (
              <div style={{ marginTop: "16px" }}>
                <EmptyBlock
                  icon={IdentificationCard}
                  title="No documents on file"
                  description="No verified onboarding documents are currently stored."
                />
              </div>
            ) : (
              <div
                className="profile-documents-list"
                style={{ marginTop: "16px" }}
              >
                {docsQuery.data.items.map((doc) => {
                  const isPdf = doc.contentType === "application/pdf";
                  const formattedSize =
                    doc.sizeBytes < 1024 * 1024
                      ? `${Math.max(1, Math.round(doc.sizeBytes / 1024))} KB`
                      : `${(doc.sizeBytes / 1024 / 1024).toFixed(1)} MB`;
                  const uploadDate = new Intl.DateTimeFormat("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  }).format(new Date(doc.uploadedAt));
                  const statusColor =
                    doc.status === "verified"
                      ? "success"
                      : doc.status === "pending"
                        ? "warning"
                        : doc.status === "rejected"
                          ? "error"
                          : "gray";

                  return (
                    <div
                      key={doc.id}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "auto minmax(0, 1fr) auto",
                        gap: "16px",
                        alignItems: "center",
                        padding: "14px 0",
                        borderTop: "1px solid var(--line)",
                      }}
                    >
                      <span
                        style={{
                          width: "48px",
                          height: "52px",
                          display: "grid",
                          placeItems: "center",
                          borderRadius: "10px",
                          background: "var(--brand-soft)",
                          color: "var(--brand-ink)",
                        }}
                      >
                        {isPdf ? (
                          <FilePdf size={24} weight="duotone" />
                        ) : (
                          <FileImage size={24} weight="duotone" />
                        )}
                      </span>
                      <div>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                          }}
                        >
                          <strong>{doc.title}</strong>
                          <StatusBadge
                            color={statusColor}
                            size="sm"
                            type="pill-color"
                          >
                            {doc.status}
                          </StatusBadge>
                        </div>
                        <p
                          style={{
                            margin: "4px 0 0",
                            fontSize: "12px",
                            color: "var(--muted)",
                          }}
                        >
                          {doc.category.toUpperCase()} · {doc.fileName} ·{" "}
                          {formattedSize} · Uploaded {uploadDate}
                        </p>
                        {doc.reviewNote && (
                          <p
                            style={{
                              margin: "4px 0 0",
                              fontSize: "12px",
                              color: "var(--brand-ink)",
                            }}
                          >
                            HR Note: {doc.reviewNote}
                          </p>
                        )}
                      </div>
                      <div>
                        <a
                          href={`/api/v1/documents/${doc.id}/content`}
                          download={doc.fileName}
                          className="button button-secondary"
                          style={{ padding: "6px 12px", fontSize: "12px" }}
                        >
                          <DownloadSimple size={15} />
                          Download
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </UTabs.Panel>
        </UTabs>
      </section>
    </div>
  );
}
