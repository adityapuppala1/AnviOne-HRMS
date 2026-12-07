import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft } from "@phosphor-icons/react/dist/csr/ArrowLeft";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { Buildings } from "@phosphor-icons/react/dist/csr/Buildings";
import { MapPin } from "@phosphor-icons/react/dist/csr/MapPin";
import { CalendarBlank } from "@phosphor-icons/react/dist/csr/CalendarBlank";
import { EnvelopeSimple } from "@phosphor-icons/react/dist/csr/EnvelopeSimple";
import { Fingerprint } from "@phosphor-icons/react/dist/csr/Fingerprint";
import { LockKey } from "@phosphor-icons/react/dist/csr/LockKey";
import { Copy } from "@phosphor-icons/react/dist/csr/Copy";
import { Check } from "@phosphor-icons/react/dist/csr/Check";
import { UserCircle } from "@phosphor-icons/react/dist/csr/UserCircle";
import { Briefcase } from "@phosphor-icons/react/dist/csr/Briefcase";
import { ClockCounterClockwise } from "@phosphor-icons/react/dist/csr/ClockCounterClockwise";
import { Files } from "@phosphor-icons/react/dist/csr/Files";
import { IdentificationCard } from "@phosphor-icons/react/dist/csr/IdentificationCard";
import { FilePdf } from "@phosphor-icons/react/dist/csr/FilePdf";
import { FileImage } from "@phosphor-icons/react/dist/csr/FileImage";
import { DownloadSimple } from "@phosphor-icons/react/dist/csr/DownloadSimple";
import { Eye } from "@phosphor-icons/react/dist/csr/Eye";
import {
  Avatar,
  Button,
  EmptyBlock,
  ErrorState,
  LoadingState,
  StatusBadge,
  UTabs,
} from "@anvi/ui";
import { useEmployee, useEmployeeDocuments } from "../lib/api";
import { useWorkspace } from "./workspace";
import { ClassificationDialog } from "../components/classification-dialog";
import { classificationCopy } from "../lib/copy/classification";
import { profileCopy as text } from "../lib/copy/screens";

export default function Profile() {
  const { id = "" } = useParams();
  const { data, error, refetch } = useEmployee(id);
  const { me } = useWorkspace();
  const docsQuery = useEmployeeDocuments(id || data?.id || "", Boolean(data));
  const [copyState, setCopyState] = useState("");
  const [editing, setEditing] = useState(false);
  const [savedNote, setSavedNote] = useState("");
  useEffect(() => {
    setCopyState("");
    setSavedNote("");
  }, [id]);
  if (error)
    return (
      <ErrorState message={error.message} onRetry={() => void refetch()} />
    );
  if (!data) return <LoadingState />;
  const joined = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(`${data.joinedOn}T00:00:00Z`));
  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(data!.email);
      setCopyState(text.emailCopied);
    } catch {
      setCopyState(text.copyUnavailable);
    }
  }
  return (
    <div className="profile-page page-enter">
      <div className="profile-page-top">
        <Link className="text-link back-link" to="/people">
          <ArrowLeft size={18} />
          {text.backToPeople}
        </Link>
        <span className="muted">{text.pageLabel}</span>
      </div>
      <section className="profile-cover">
        <div className="profile-banner">
          <span>{text.banner}</span>
          <div className="profile-banner-art" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        </div>
        <div className="profile-overview">
          <Avatar initials={data.initials} size="large" />
          <div className="profile-title-block">
            <div>
              <h1>{data.name}</h1>
              <StatusBadge
                color={data.status === "active" ? "success" : "warning"}
                size="md"
              >
                {data.status === "active"
                  ? text.status.activeEmployee
                  : text.status.notice}
              </StatusBadge>
            </div>
            <p>{data.title}</p>
            <div className="profile-meta">
              <span>
                <Buildings size={16} />
                {data.department}
              </span>
              <span>
                <MapPin size={16} />
                {data.location}
              </span>
            </div>
          </div>
          <Button variant="secondary" onPress={() => void copyEmail()}>
            <Copy size={17} />
            {text.copyEmail}
          </Button>
        </div>
        <p className="copy-feedback" role="status">
          {copyState}
        </p>
      </section>
      <div className="profile-body">
        <section className="panel profile-main">
          <UTabs defaultSelectedKey="about" keyboardActivation="automatic">
            <UTabs.List type="underline" aria-label={text.sectionsLabel}>
              <UTabs.Item id="about">
                <UserCircle size={18} />
                {text.tabs.overview}
              </UTabs.Item>
              <UTabs.Item id="employment">
                <Briefcase size={18} />
                {text.tabs.employment}
              </UTabs.Item>
              {data.intake && (
                <UTabs.Item id="intake">
                  <IdentificationCard size={18} />
                  Candidate Intake
                </UTabs.Item>
              )}
              <UTabs.Item id="documents">
                <Files size={18} />
                Documents
              </UTabs.Item>
            </UTabs.List>
            <UTabs.Panel id="about" className="tab-panel">
              <h2>{text.overview.title}</h2>
              <p className="section-description">{text.overview.description}</p>
              <dl className="profile-details">
                {[
                  {
                    label: text.overview.fullName,
                    value: data.name,
                    icon: UserCircle,
                  },
                  {
                    label: text.overview.workEmail,
                    value: data.email,
                    icon: EnvelopeSimple,
                  },
                  {
                    label: text.overview.department,
                    value: data.department,
                    icon: Buildings,
                  },
                  {
                    label: text.overview.workLocation,
                    value: data.location,
                    icon: MapPin,
                  },
                ].map(({ label, value, icon: Icon }) => (
                  <div key={label}>
                    <dt>
                      <Icon size={21} weight="duotone" />
                      {label}
                    </dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </UTabs.Panel>
            <UTabs.Panel id="employment" className="tab-panel">
              <h2>{text.employment.title}</h2>
              <p className="section-description">
                {text.employment.description}
              </p>
              <dl className="profile-details">
                {[
                  {
                    label: text.employment.code,
                    value: data.code,
                    icon: Fingerprint,
                  },
                  {
                    label: text.employment.designation,
                    value: data.title,
                    icon: Briefcase,
                  },
                  {
                    label: text.employment.joiningDate,
                    value: joined,
                    icon: CalendarBlank,
                  },
                  {
                    label: text.employment.status,
                    value:
                      data.status === "active"
                        ? text.status.active
                        : text.status.notice,
                    icon: Check,
                  },
                  ...(
                    [
                      ["designation", data.designation],
                      ["grade", data.grade],
                      ["costCenter", data.costCenter],
                    ] as const
                  )
                    .filter(
                      ([key]) =>
                        !(
                          data.classificationRestricted && key !== "designation"
                        ),
                    )
                    .map(([key, ref]) => ({
                      label: classificationCopy.fields[key],
                      value: ref
                        ? `${ref.code} - ${ref.name}`
                        : classificationCopy.notSet,
                      icon: Briefcase,
                    })),
                ].map(({ label, value, icon: Icon }) => (
                  <div key={label}>
                    <dt>
                      <Icon size={21} weight="duotone" />
                      {label}
                    </dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              {data.classificationRestricted && (
                <p className="section-description">
                  {classificationCopy.restricted}
                </p>
              )}
              {me.permissions.includes("organization.write") && (
                <div className="profile-classify">
                  <Button variant="secondary" onPress={() => setEditing(true)}>
                    {classificationCopy.edit}
                  </Button>
                </div>
              )}
              <p className="copy-feedback" role="status">
                {savedNote}
              </p>
              <div className="employment-milestone">
                <ClockCounterClockwise size={22} />
                <div>
                  <strong>{text.employment.milestone}</strong>
                  <p>{joined}</p>
                </div>
                <span className="milestone-dot" />
              </div>
            </UTabs.Panel>
            {data.intake && (
              <UTabs.Panel id="intake" className="tab-panel">
                <h2>Candidate Intake Record</h2>
                <p className="section-description">
                  Verified candidate details captured during pre-boarding and
                  preserved upon employee activation.
                </p>
                <dl className="profile-details">
                  <div>
                    <dt>
                      <Fingerprint size={21} weight="duotone" />
                      Candidate Ref
                    </dt>
                    <dd
                      style={{
                        fontFamily: "monospace",
                        fontWeight: 700,
                        color: "var(--brand-ink, #0e7090)",
                      }}
                    >
                      {data.intake.candidateReferenceNumber}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <UserCircle size={21} weight="duotone" />
                      Preferred Name
                    </dt>
                    <dd>{data.intake.preferredName || "Not specified"}</dd>
                  </div>
                  <div>
                    <dt>
                      <CalendarBlank size={21} weight="duotone" />
                      Activated On
                    </dt>
                    <dd>
                      {data.intake.activatedAt
                        ? new Intl.DateTimeFormat("en-IN", {
                            dateStyle: "long",
                            timeZone: "UTC",
                          }).format(new Date(data.intake.activatedAt))
                        : joined}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <Check size={21} weight="duotone" />
                      Intake Status
                    </dt>
                    <dd>
                      <StatusBadge color="success" size="sm" type="pill-color">
                        Verified & Activated
                      </StatusBadge>
                    </dd>
                  </div>
                </dl>
                {data.intake.introduction && (
                  <div
                    style={{
                      marginTop: "24px",
                      padding: "16px",
                      borderRadius: "10px",
                      background: "var(--surface-subtle)",
                      border: "1px solid var(--line)",
                    }}
                  >
                    <strong
                      style={{
                        display: "block",
                        marginBottom: "8px",
                        fontSize: "13px",
                      }}
                    >
                      Candidate Introduction
                    </strong>
                    <p
                      style={{
                        margin: 0,
                        fontSize: "13px",
                        lineHeight: "1.6",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {data.intake.introduction}
                    </p>
                  </div>
                )}
              </UTabs.Panel>
            )}
            <UTabs.Panel id="documents" className="tab-panel">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "8px",
                }}
              >
                <h2>Employee Documents</h2>
                <Link
                  to="/documents"
                  className="text-link"
                  style={{
                    fontSize: "13px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                  }}
                >
                  Open Documents Vault <ArrowUpRight size={14} />
                </Link>
              </div>
              <p className="section-description">
                Verified personnel records and compliance documents. Deletion is
                restricted for audit and statutory preservation.
              </p>

              {docsQuery.isLoading ? (
                <LoadingState />
              ) : docsQuery.isError ? (
                <ErrorState message={docsQuery.error.message} />
              ) : !docsQuery.data?.items.length ? (
                <div style={{ padding: "32px 0" }}>
                  <EmptyBlock
                    icon={Files}
                    title="No documents on file"
                    description="No verified documents have been transferred or uploaded for this employee yet."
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
                        <div style={{ display: "flex", gap: "8px" }}>
                          <a
                            href={`/api/v1/documents/${doc.id}/content`}
                            download={doc.fileName}
                            className="button button-secondary"
                            style={{ padding: "6px 12px", fontSize: "12px" }}
                          >
                            <DownloadSimple size={15} />
                            Download
                          </a>
                          <a
                            href={`/api/v1/documents/${doc.id}/content`}
                            target="_blank"
                            rel="noreferrer"
                            className="button button-secondary"
                            style={{ padding: "6px 12px", fontSize: "12px" }}
                          >
                            <Eye size={15} />
                            View
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </UTabs.Panel>
          </UTabs>
          <div className="profile-privacy">
            <LockKey size={19} />
            <p>{text.privacy}</p>
          </div>
        </section>
        <aside className="profile-aside">
          <section className="panel">
            <span className="aside-icon">
              <Buildings size={26} weight="duotone" />
            </span>
            <p className="eyebrow">{text.aside.eyebrow}</p>
            <h2>{data.department}</h2>
            <p>{text.aside.description}</p>
            <Link
              className="text-link"
              to={`/people?department=${encodeURIComponent(data.department)}`}
            >
              {text.aside.viewDepartment} <ArrowUpRight size={17} />
            </Link>
          </section>
          <section className="profile-joining">
            <CalendarBlank size={23} weight="duotone" />
            <span>
              {text.aside.since}
              <strong>{joined}</strong>
            </span>
          </section>
        </aside>
      </div>
      {editing && (
        <ClassificationDialog
          employee={data}
          onClose={() => setEditing(false)}
          onSaved={(message) => {
            setEditing(false);
            setSavedNote(message);
          }}
        />
      )}
    </div>
  );
}
