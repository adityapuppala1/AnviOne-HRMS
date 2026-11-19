import { useState } from "react";
import { Bank } from "@phosphor-icons/react/dist/csr/Bank";
import { Briefcase } from "@phosphor-icons/react/dist/csr/Briefcase";
import { Buildings } from "@phosphor-icons/react/dist/csr/Buildings";
import { CalendarBlank } from "@phosphor-icons/react/dist/csr/CalendarBlank";
import { DownloadSimple } from "@phosphor-icons/react/dist/csr/DownloadSimple";
import { EnvelopeSimple } from "@phosphor-icons/react/dist/csr/EnvelopeSimple";
import { FileImage } from "@phosphor-icons/react/dist/csr/FileImage";
import { FilePdf } from "@phosphor-icons/react/dist/csr/FilePdf";
import { GraduationCap } from "@phosphor-icons/react/dist/csr/GraduationCap";
import { IdentificationCard } from "@phosphor-icons/react/dist/csr/IdentificationCard";
import { MapPin } from "@phosphor-icons/react/dist/csr/MapPin";
import { ShieldCheck } from "@phosphor-icons/react/dist/csr/ShieldCheck";
import { TreeStructure } from "@phosphor-icons/react/dist/csr/TreeStructure";
import {
  Avatar,
  EmptyBlock,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
  UTabs,
} from "@anvi/ui";
import {
  useEmployee,
  useEmployeeDocuments,
} from "../lib/api";
import { useWorkspace } from "./workspace";
import { MineView } from "./details";
import "./details.css";
import "./my-profile.css";

export default function MyProfile() {
  const { me } = useWorkspace();
  const employeeId = me.employeeId;

  const employeeQuery = useEmployee(employeeId);
  const docsQuery = useEmployeeDocuments(
    employeeId,
    Boolean(employeeId && employeeQuery.data),
  );

  const [activeTab, setActiveTab] = useState<string>("work");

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
        description="View and manage your employment records, personal details, and verified documents."
      />

      {/* Hero Identity Card: Clean Profile Icon with Initial and Name */}
      <section className="profile-hero-card" aria-label="Profile identity">
        <div className="profile-identity-lockup">
          <div className="profile-avatar-frame">
            <Avatar
              name={employee.name}
              initials={employee.initials}
              size="large"
            />
          </div>
          <h1 className="profile-hero-name">{employee.name}</h1>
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
            <div className="profile-section-header">
              <h2>Work &amp; Organization</h2>
              <p>
                Official employment details, organizational assignment, classification, and reporting hierarchy.
              </p>
            </div>

            <div className="profile-work-grid">
              {/* Card 1: Employment & Identification */}
              <article className="profile-card">
                <header className="profile-card-header">
                  <span className="profile-card-icon" aria-hidden="true">
                    <IdentificationCard size={20} weight="duotone" />
                  </span>
                  <div className="profile-card-header-text">
                    <h3 className="profile-card-title">Employment &amp; Identification</h3>
                    <p>Official system identifiers and status</p>
                  </div>
                </header>
                <dl className="profile-data-list">
                  <div>
                    <dt>Employee ID</dt>
                    <dd>
                      <span className="profile-code-badge">{employee.code}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Employment Status</dt>
                    <dd>
                      <StatusBadge
                        color={employee.status === "active" ? "success" : "warning"}
                        size="sm"
                        type="pill-color"
                      >
                        {employee.status === "active" ? "Active" : "Notice"}
                      </StatusBadge>
                    </dd>
                  </div>
                  <div>
                    <dt>Date of Joining</dt>
                    <dd>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <CalendarBlank size={16} aria-hidden="true" style={{ color: "var(--muted)" }} />
                        {joinedFormatted}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>Official Company Email</dt>
                    <dd>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <EnvelopeSimple size={16} aria-hidden="true" style={{ color: "var(--muted)" }} />
                        <a href={`mailto:${employee.email}`} className="text-link">
                          {employee.email}
                        </a>
                      </span>
                    </dd>
                  </div>
                </dl>
              </article>

              {/* Card 2: Position & Department */}
              <article className="profile-card">
                <header className="profile-card-header">
                  <span className="profile-card-icon" aria-hidden="true">
                    <Briefcase size={20} weight="duotone" />
                  </span>
                  <div className="profile-card-header-text">
                    <h3 className="profile-card-title">Position &amp; Department</h3>
                    <p>Role assignment, unit, and workplace location</p>
                  </div>
                </header>
                <dl className="profile-data-list">
                  <div>
                    <dt>Designation / Role</dt>
                    <dd>{employee.title}</dd>
                  </div>
                  <div>
                    <dt>Department</dt>
                    <dd>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <Buildings size={16} aria-hidden="true" style={{ color: "var(--muted)" }} />
                        {employee.department}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>Work Location</dt>
                    <dd>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <MapPin size={16} aria-hidden="true" style={{ color: "var(--muted)" }} />
                        {employee.location}
                      </span>
                    </dd>
                  </div>
                  {employee.classificationRestricted ? null : (
                    <>
                      {employee.designation && (
                        <div>
                          <dt>Designation Code</dt>
                          <dd>
                            {employee.designation.name} ({employee.designation.code})
                          </dd>
                        </div>
                      )}
                      {employee.grade && (
                        <div>
                          <dt>Job Grade</dt>
                          <dd>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                              <ShieldCheck size={16} aria-hidden="true" style={{ color: "var(--muted)" }} />
                              {employee.grade.name} ({employee.grade.code})
                            </span>
                          </dd>
                        </div>
                      )}
                      {employee.costCenter && (
                        <div>
                          <dt>Cost Center</dt>
                          <dd>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                              <Bank size={16} aria-hidden="true" style={{ color: "var(--muted)" }} />
                              {employee.costCenter.name} ({employee.costCenter.code})
                            </span>
                          </dd>
                        </div>
                      )}
                    </>
                  )}
                </dl>
              </article>
            </div>

            {/* Card 3: Reporting Manager / Hierarchy */}
            <article className="profile-manager-card">
              <header className="profile-card-header">
                <span className="profile-card-icon" aria-hidden="true">
                  <TreeStructure size={20} weight="duotone" />
                </span>
                <div className="profile-card-header-text">
                  <h3 className="profile-card-title">Reporting Hierarchy</h3>
                  <p>Direct supervisor for approvals and operational oversight</p>
                </div>
              </header>

              {employee.manager ? (
                <div className="profile-manager-box">
                  <Avatar
                    name={employee.manager.name}
                    initials={employee.manager.initials}
                    size="large"
                  />
                  <div className="profile-manager-meta">
                    <div className="profile-manager-title-row">
                      <strong>{employee.manager.name}</strong>
                      <span className="profile-code-badge">
                        {employee.manager.code}
                      </span>
                    </div>
                    <span style={{ fontSize: "13px", color: "var(--muted)" }}>
                      {employee.manager.title}
                    </span>
                    <a
                      href={`mailto:${employee.manager.email}`}
                      className="text-link"
                      style={{ fontSize: "12px", marginTop: "2px" }}
                    >
                      {employee.manager.email}
                    </a>
                  </div>
                </div>
              ) : (
                <p style={{ color: "var(--muted)", fontSize: "14px", margin: 0 }}>
                  Direct report to Legal Entity management.
                </p>
              )}
            </article>
          </UTabs.Panel>

          {/* TAB 2: PERSONAL & CONTACT */}
          <UTabs.Panel id="personal" className="tab-panel">
            {intake?.personal && (
              <section style={{ marginBottom: "28px" }}>
                <div className="profile-section-header">
                  <h2>Personal Attributes</h2>
                  <p>
                    Basic demographic and personal information submitted during onboarding intake.
                  </p>
                </div>
                <div className="details-grid">
                  <article className="panel details-card">
                    <h3>Personal Identity</h3>
                    <dl className="details-list">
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
                    </dl>
                  </article>

                  <article className="panel details-card">
                    <h3>Family Relations</h3>
                    <dl className="details-list">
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
                  </article>
                </div>
              </section>
            )}

            {/* Embedded MineView for Contact Details with PRF-01 Request Workflow */}
            <div style={{ marginTop: "16px" }}>
              <MineView showHeader={false} />
            </div>
          </UTabs.Panel>

          {/* TAB 3: EDUCATION & EXPERIENCE */}
          <UTabs.Panel id="education" className="tab-panel">
            <div className="profile-section-header">
              <h2>Education &amp; Work Background</h2>
              <p>
                Educational qualifications, prior employment records, and skills recorded from candidate onboarding.
              </p>
            </div>

            {intake?.education && (
              <section style={{ marginBottom: "28px" }}>
                <article className="panel details-card">
                  <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <GraduationCap size={18} weight="duotone" />
                    Educational Qualifications
                  </h3>
                  <dl className="details-list">
                    {intake.education.matric10th && (
                      <div>
                        <dt>10th / Secondary (Matric)</dt>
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
                        <dt>12th / Higher Secondary</dt>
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
                        <dt>Diploma</dt>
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
                        <dt>Graduation / Bachelor's Degree</dt>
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
                        <dt>Post Graduation / Master's Degree</dt>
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
                </article>
              </section>
            )}

            <div className="details-grid">
              {intake?.experience && (
                <article className="panel details-card">
                  <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <Briefcase size={18} weight="duotone" />
                    Previous Employment
                  </h3>
                  <dl className="details-list">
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
                </article>
              )}

              {intake?.skills && (
                <article className="panel details-card">
                  <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <IdentificationCard size={18} weight="duotone" />
                    Skills &amp; Interests
                  </h3>
                  <dl className="details-list">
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
                </article>
              )}
            </div>
          </UTabs.Panel>

          {/* TAB 4: DOCUMENTS & STATUTORY */}
          <UTabs.Panel id="documents" className="tab-panel">
            <div className="profile-section-header">
              <h2>Documents &amp; Statutory Records</h2>
              <p>
                Verified identity and compliance documents transferred during onboarding, along with masked statutory details.
              </p>
            </div>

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
                        <dt>Universal Account Number (UAN)</dt>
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
            <div className="profile-section-header" style={{ marginTop: "24px", marginBottom: "16px" }}>
              <h2>Verified Documents</h2>
              <p>Official records verified and archived from candidate onboarding.</p>
            </div>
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
