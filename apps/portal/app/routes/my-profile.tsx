import { useState } from "react";
import { Bank } from "@phosphor-icons/react/dist/csr/Bank";
import { Briefcase } from "@phosphor-icons/react/dist/csr/Briefcase";
import { Buildings } from "@phosphor-icons/react/dist/csr/Buildings";
import { CalendarBlank } from "@phosphor-icons/react/dist/csr/CalendarBlank";
import { Camera } from "@phosphor-icons/react/dist/csr/Camera";
import { Copy } from "@phosphor-icons/react/dist/csr/Copy";
import { DownloadSimple } from "@phosphor-icons/react/dist/csr/DownloadSimple";
import { EnvelopeSimple } from "@phosphor-icons/react/dist/csr/EnvelopeSimple";
import { FileImage } from "@phosphor-icons/react/dist/csr/FileImage";
import { FilePdf } from "@phosphor-icons/react/dist/csr/FilePdf";
import { FileText } from "@phosphor-icons/react/dist/csr/FileText";
import { GraduationCap } from "@phosphor-icons/react/dist/csr/GraduationCap";
import { IdentificationCard } from "@phosphor-icons/react/dist/csr/IdentificationCard";
import { Lock } from "@phosphor-icons/react/dist/csr/Lock";
import { MapPin } from "@phosphor-icons/react/dist/csr/MapPin";
import { ShieldCheck } from "@phosphor-icons/react/dist/csr/ShieldCheck";
import { TreeStructure } from "@phosphor-icons/react/dist/csr/TreeStructure";
import { UploadSimple } from "@phosphor-icons/react/dist/csr/UploadSimple";
import { User } from "@phosphor-icons/react/dist/csr/User";
import {
  Avatar,
  Button,
  DialogPanel,
  ErrorState,
  Input,
  LoadingState,
  StatusBadge,
  UTabs,
} from "@anvi/ui";
import {
  useEmployee,
  useEmployeeDocuments,
} from "../lib/api";
import { useQueryClient } from "@tanstack/react-query";
import type { DocumentCategory, EmployeeDocument } from "@anvi/contracts";
import { useWorkspace } from "./workspace";
import { MineView } from "./details";
import "./details.css";
import "./my-profile.css";

interface IntakeDocSpec {
  id: string;
  category: DocumentCategory;
  title: string;
  description: string;
  match: (d: EmployeeDocument) => boolean;
}

const INTAKE_DOC_SPECS: IntakeDocSpec[] = [
  {
    id: "government_id",
    category: "government_id",
    title: "Government ID",
    description: "Official government-issued identity proof (Aadhaar / Passport / Voter ID).",
    match: (d) =>
      d.category === "government_id" ||
      d.category === "identity" ||
      d.title.toLowerCase().includes("government") ||
      d.title.toLowerCase().includes("aadhaar") ||
      d.title.toLowerCase().includes("identity"),
  },
  {
    id: "proof_of_address",
    category: "proof_of_address",
    title: "Proof of Address",
    description: "Recent utility bill, passport, or residence address proof.",
    match: (d) =>
      d.category === "proof_of_address" ||
      d.title.toLowerCase().includes("address") ||
      d.title.toLowerCase().includes("proof of address"),
  },
  {
    id: "education_certificate",
    category: "education_certificate",
    title: "Education Certificate",
    description: "Highest degree certificate, mark sheet, or academic credential.",
    match: (d) =>
      d.category === "education_certificate" ||
      d.category === "education" ||
      d.title.toLowerCase().includes("education") ||
      d.title.toLowerCase().includes("degree") ||
      d.title.toLowerCase().includes("certificate"),
  },
  {
    id: "previous_employment",
    category: "previous_employment",
    title: "Previous Employment",
    description: "Relieving letter, experience letter, or service certificate.",
    match: (d) =>
      d.category === "previous_employment" ||
      d.category === "employment" ||
      d.title.toLowerCase().includes("employment") ||
      d.title.toLowerCase().includes("relieving") ||
      d.title.toLowerCase().includes("experience"),
  },
  {
    id: "bank_document",
    category: "bank_document",
    title: "Bank Document",
    description: "Cancelled cheque, bank passbook, or payroll bank account statement.",
    match: (d) =>
      d.category === "bank_document" ||
      d.title.toLowerCase().includes("bank") ||
      d.title.toLowerCase().includes("cheque") ||
      d.title.toLowerCase().includes("passbook"),
  },
  {
    id: "photograph",
    category: "photograph",
    title: "Passport Photograph",
    description: "Recent formal color passport-size photograph.",
    match: (d) =>
      d.category === "photograph" ||
      d.title.toLowerCase().includes("photo") ||
      d.title.toLowerCase().includes("photograph"),
  },
];

export default function MyProfile() {
  const { me } = useWorkspace();
  const employeeId = me.employeeId;

  const employeeQuery = useEmployee(employeeId);
  const docsQuery = useEmployeeDocuments(
    employeeId,
    Boolean(employeeId && employeeQuery.data),
  );
  const client = useQueryClient();

  const [activeTab, setActiveTab] = useState<string>("work");

  // Document upload modal state
  const [uploadCategory, setUploadCategory] = useState<DocumentCategory | null>(null);
  const [uploadTitle, setUploadTitle] = useState<string>("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState("");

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

  const photoDoc = docsQuery.data?.items.find(
    (d) =>
      d.category === "photograph" ||
      d.title.toLowerCase().includes("photo") ||
      d.title.toLowerCase().includes("photograph"),
  );

  return (
    <div className="page-enter profile-page">


      {/* Blue Header Section */}
      <section className="profile-blue-card" aria-label="Profile summary card">
        <div className="profile-blue-card-art" aria-hidden="true">
          <svg
            viewBox="0 0 600 160"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="profile-blue-card-svg"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id="waveGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="rgba(255, 255, 255, 0)" />
                <stop offset="35%" stopColor="rgba(255, 255, 255, 0.15)" />
                <stop offset="75%" stopColor="rgba(255, 255, 255, 0.5)" />
                <stop offset="100%" stopColor="rgba(255, 255, 255, 0.85)" />
              </linearGradient>
              <linearGradient id="waveGlow" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="rgba(143, 140, 224, 0)" />
                <stop offset="50%" stopColor="rgba(143, 140, 224, 0.3)" />
                <stop offset="100%" stopColor="rgba(255, 255, 255, 0.5)" />
              </linearGradient>
              <radialGradient id="dotGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="45%" stopColor="rgba(255, 255, 255, 0.75)" />
                <stop offset="100%" stopColor="rgba(255, 255, 255, 0)" />
              </radialGradient>
              <radialGradient id="meshAura" cx="85%" cy="30%" r="65%">
                <stop offset="0%" stopColor="rgba(143, 140, 224, 0.35)" />
                <stop offset="100%" stopColor="rgba(42, 41, 112, 0)" />
              </radialGradient>
            </defs>
            <rect width="600" height="160" fill="url(#meshAura)" />
            <path
              d="M 280 160 C 380 140, 480 80, 580 20"
              stroke="url(#waveGlow)"
              strokeWidth="24"
              strokeLinecap="round"
              opacity="0.35"
            />
            <path
              d="M 260 160 C 370 145, 470 75, 580 20"
              stroke="url(#waveGrad)"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path
              d="M 330 160 C 430 135, 510 80, 590 35"
              stroke="rgba(255, 255, 255, 0.15)"
              strokeWidth="1.5"
            />
            <circle cx="560" cy="30" r="14" fill="url(#dotGlow)" opacity="0.4" />
            <circle cx="560" cy="30" r="4.5" fill="#ffffff" />
          </svg>
        </div>

        <div className="profile-blue-card-inner">
          {/* Profile Photo on Left with Upload Option */}
          <div className="profile-blue-photo-wrap">
            {photoDoc ? (
              <img
                src={`/api/v1/documents/${photoDoc.id}/content?inline=true`}
                alt={employee.name}
                className="profile-blue-photo"
              />
            ) : (
              <div className="profile-blue-photo-placeholder" aria-label="No photo uploaded">
                <span>{employee.initials}</span>
              </div>
            )}
            <button
              type="button"
              className="profile-blue-upload-trigger"
              onClick={() => {
                setUploadCategory("photograph");
                setUploadTitle("Passport Photograph");
                setUploadError("");
              }}
              aria-label="Upload profile photo"
              title="Upload profile photo"
            >
              <Camera size={13} weight="bold" />
              <span>Upload</span>
            </button>
          </div>

          {/* Beside Photo: Name (no icon, large size) and below it Designation */}
          <div className="profile-blue-details">
            <h1 className="profile-blue-name">{employee.name}</h1>
            <p className="profile-blue-designation">{employee.title}</p>
          </div>
        </div>
      </section>

      {/* Tab Navigation */}
      <section className="profile-tabs-wrapper">
        <UTabs
          selectedKey={activeTab}
          onSelectionChange={(key) => setActiveTab(String(key))}
        >
          <UTabs.List type="underline" aria-label="Profile Sections">
            <UTabs.Item id="work">
              <span className="profile-tab-item-content">
                <Briefcase size={16} />
                Work &amp; Organization
              </span>
            </UTabs.Item>
            <UTabs.Item id="personal">
              <span className="profile-tab-item-content">
                <User size={16} />
                Personal &amp; Contact
              </span>
            </UTabs.Item>
            <UTabs.Item id="education">
              <span className="profile-tab-item-content">
                <GraduationCap size={16} />
                Education &amp; Experience
              </span>
            </UTabs.Item>
            <UTabs.Item id="documents">
              <span className="profile-tab-item-content">
                <FileText size={16} />
                Documents &amp; Statutory
              </span>
            </UTabs.Item>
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
                    <IdentificationCard size={22} weight="bold" />
                  </span>
                  <div className="profile-card-header-text">
                    <h3 className="profile-card-title">Employment &amp; Identification</h3>
                    <p>Official system identifiers, tenure, and status</p>
                  </div>
                </header>
                <dl className="profile-data-list">
                  <div>
                    <dt>Employee ID</dt>
                    <dd>
                      <span className="profile-code-badge">
                        <span>{employee.code}</span>
                        <button
                          type="button"
                          className="profile-copy-btn"
                          onClick={() => void navigator.clipboard.writeText(employee.code)}
                          title="Copy employee ID"
                          aria-label="Copy employee ID"
                        >
                          <Copy size={13} />
                        </button>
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
                </dl>
              </article>

              {/* Card 2: Position & Department */}
              <article className="profile-card">
                <header className="profile-card-header">
                  <span className="profile-card-icon" aria-hidden="true">
                    <Briefcase size={22} weight="bold" />
                  </span>
                  <div className="profile-card-header-text">
                    <h3 className="profile-card-title">Position &amp; Department</h3>
                    <p>Role assignment, business unit, and workplace location</p>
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
                          <dt>Official Designation</dt>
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

            {/* Card 3: Reporting Hierarchy */}
            <article className="profile-manager-card">
              <header className="profile-card-header">
                <span className="profile-card-icon" aria-hidden="true">
                  <TreeStructure size={22} weight="bold" />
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
                    <GraduationCap size={20} weight="bold" style={{ color: "var(--brand-ink)" }} />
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
                    <Briefcase size={20} weight="bold" style={{ color: "var(--brand-ink)" }} />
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
                    <IdentificationCard size={20} weight="bold" style={{ color: "var(--brand-ink)" }} />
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
                    <ShieldCheck size={20} weight="bold" style={{ color: "var(--brand-ink)" }} />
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
                    <Bank size={20} weight="bold" style={{ color: "var(--brand-ink)" }} />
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

            {/* Candidate Intake Documents Section */}
            <div className="profile-section-header" style={{ marginTop: "24px", marginBottom: "16px" }}>
              <h2>Onboarding &amp; Intake Documents</h2>
              <p>
                Required candidate intake documents. Upload missing documents to complete your file; verified records are permanent and cannot be modified.
              </p>
            </div>

            <div className="profile-intake-docs-list">
              {INTAKE_DOC_SPECS.map((spec) => {
                const doc = (docsQuery.data?.items ?? []).find(spec.match);

                if (doc) {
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
                    <article key={spec.id} className="profile-doc-card doc-uploaded">
                      <div className="profile-doc-card-top">
                        <div className="profile-doc-icon-wrap" aria-hidden="true">
                          {isPdf ? (
                            <FilePdf size={22} weight="bold" />
                          ) : (
                            <FileImage size={22} weight="bold" />
                          )}
                        </div>
                        <div className="profile-doc-badges">
                          <StatusBadge color={statusColor} size="sm" type="pill-color">
                            {doc.status === "verified" ? "Verified" : "Pending review"}
                          </StatusBadge>
                          <span className="profile-doc-locked-pill">
                            <Lock size={12} weight="bold" />
                            Locked
                          </span>
                        </div>
                      </div>
                      <div className="profile-doc-info">
                        <strong className="profile-doc-title">{spec.title}</strong>
                        <p className="profile-doc-meta" title={doc.fileName}>
                          {doc.fileName} · {formattedSize}
                        </p>
                        <p className="profile-doc-subtext">
                          Uploaded {uploadDate}
                        </p>
                        {doc.reviewNote && (
                          <p className="profile-doc-note">HR Note: {doc.reviewNote}</p>
                        )}
                      </div>
                      <div className="profile-doc-actions">
                        <a
                          href={`/api/v1/documents/${doc.id}/content`}
                          download={doc.fileName}
                          className="button button-secondary profile-doc-btn"
                        >
                          <DownloadSimple size={16} />
                          Download
                        </a>
                      </div>
                    </article>
                  );
                }

                // Empty / Not uploaded slot: allow employee to upload
                return (
                  <article key={spec.id} className="profile-doc-card doc-empty">
                    <div className="profile-doc-card-top">
                      <div className="profile-doc-icon-wrap empty" aria-hidden="true">
                        <IdentificationCard size={22} weight="bold" />
                      </div>
                      <span className="profile-doc-missing-pill">Not uploaded</span>
                    </div>
                    <div className="profile-doc-info">
                      <strong className="profile-doc-title">{spec.title}</strong>
                      <p className="profile-doc-meta muted">{spec.description}</p>
                    </div>
                    <div className="profile-doc-actions">
                      <Button
                        variant="secondary"
                        className="profile-doc-btn"
                        onPress={() => {
                          setUploadCategory(spec.category);
                          setUploadTitle(spec.title);
                          setUploadError("");
                        }}
                      >
                        <UploadSimple size={16} weight="bold" />
                        Upload Document
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Additional Documents if any */}
            {(() => {
              const otherDocs = (docsQuery.data?.items ?? []).filter(
                (d) => !INTAKE_DOC_SPECS.some((spec) => spec.match(d)),
              );
              if (otherDocs.length === 0) return null;
              return (
                <div style={{ marginTop: "32px" }}>
                  <div className="profile-section-header" style={{ marginBottom: "16px" }}>
                    <h2>Additional Documents</h2>
                    <p>Other records filed under your employee profile.</p>
                  </div>
                  <div className="profile-intake-docs-list">
                    {otherDocs.map((doc) => {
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
                      return (
                        <article key={doc.id} className="profile-doc-card doc-uploaded">
                          <div className="profile-doc-card-top">
                            <div className="profile-doc-icon-wrap" aria-hidden="true">
                              {isPdf ? (
                                <FilePdf size={22} weight="bold" />
                              ) : (
                                <FileImage size={22} weight="bold" />
                              )}
                            </div>
                            <span className="profile-doc-locked-pill">
                              <Lock size={12} weight="bold" />
                              Locked
                            </span>
                          </div>
                          <div className="profile-doc-info">
                            <strong className="profile-doc-title">{doc.title}</strong>
                            <p className="profile-doc-meta" title={doc.fileName}>
                              {doc.fileName} · {formattedSize}
                            </p>
                            <p className="profile-doc-subtext">
                              Uploaded {uploadDate}
                            </p>
                          </div>
                          <div className="profile-doc-actions">
                            <a
                              href={`/api/v1/documents/${doc.id}/content`}
                              download={doc.fileName}
                              className="button button-secondary profile-doc-btn"
                            >
                              <DownloadSimple size={16} />
                              Download
                            </a>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </UTabs.Panel>
        </UTabs>
      </section>

      {/* Upload Dialog Modal */}
      <DialogPanel
        open={Boolean(uploadCategory)}
        onOpenChange={(open) => {
          if (!open && !uploadBusy) {
            setUploadCategory(null);
            setUploadError("");
          }
        }}
        title={`Upload ${uploadTitle || "Document"}`}
      >
        <form
          className="leave-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!uploadCategory) return;
            const form = new FormData(e.currentTarget);
            const file = form.get("file");
            if (!(file instanceof File) || file.size === 0) {
              setUploadError("Please choose a file to upload.");
              return;
            }
            if (file.size > 5 * 1024 * 1024) {
              setUploadError("Files must be 5 MB or smaller.");
              return;
            }
            setUploadBusy(true);
            setUploadError("");
            try {
              form.set("category", uploadCategory);
              form.set("title", uploadTitle || "Employee Document");
              const res = await fetch("/api/v1/documents", {
                method: "POST",
                credentials: "same-origin",
                headers: { "X-CSRF-Token": me.csrfToken },
                body: form,
              });
              if (!res.ok) {
                const problem = (await res.json().catch(() => null)) as {
                  title?: string;
                  message?: string;
                } | null;
                throw new Error(
                  problem?.message || problem?.title || "Failed to upload document.",
                );
              }
              await Promise.all([
                client.invalidateQueries({ queryKey: ["documents"] }),
                client.invalidateQueries({ queryKey: ["employee"] }),
              ]);
              setUploadCategory(null);
            } catch (err) {
              setUploadError(
                err instanceof Error ? err.message : "Failed to upload document.",
              );
            } finally {
              setUploadBusy(false);
            }
          }}
        >
          <p style={{ margin: "0 0 16px", fontSize: "14px", color: "var(--muted)" }}>
            Upload your official <strong>{uploadTitle}</strong> file (.pdf, .png, .jpg up to 5 MB). Once uploaded, documents are permanently archived for HR compliance and cannot be altered.
          </p>
          <Input
            label="Document Title"
            name="title"
            value={uploadTitle}
            onChange={(val) => setUploadTitle(val)}
            isRequired
            hideRequiredIndicator
            minLength={2}
            maxLength={80}
          />
          <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "14px", fontWeight: 500, marginTop: "12px" }}>
            <span>Choose File</span>
            <input
              type="file"
              name="file"
              required
              accept={
                uploadCategory === "photograph"
                  ? ".png,.jpg,.jpeg,image/png,image/jpeg"
                  : ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              }
              style={{
                padding: "8px",
                border: "1px solid var(--line)",
                borderRadius: "8px",
                background: "var(--surface)",
              }}
            />
          </label>
          {uploadError && (
            <p role="alert" className="inline-error" style={{ color: "#d92d20", fontSize: "13px", marginTop: "10px" }}>
              {uploadError}
            </p>
          )}
          <div className="leave-actions" style={{ marginTop: "20px", display: "flex", justifyContent: "flex-end", gap: "10px" }}>
            <Button
              variant="secondary"
              isDisabled={uploadBusy}
              onPress={() => {
                setUploadCategory(null);
                setUploadError("");
              }}
            >
              Cancel
            </Button>
            <Button type="submit" isDisabled={uploadBusy}>
              {uploadBusy ? "Uploading..." : "Upload & Save"}
            </Button>
          </div>
        </form>
      </DialogPanel>
    </div>
  );
}
