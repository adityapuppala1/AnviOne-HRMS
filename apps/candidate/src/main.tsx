import React, { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  candidatePortalSchema,
  type CandidateDraft,
  type CandidateDocumentCategory,
  MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES,
} from "@anvi/contracts";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/public-sans";
import "@anvi/ui/theme.css";
import "./style.css";
type Portal = ReturnType<typeof candidatePortalSchema.parse>;
const invitation =
  new URLSearchParams(location.hash.slice(1)).get("invite") ?? "";
if (location.hash)
  history.replaceState(null, "", location.pathname + location.search);
async function request(
  path: string,
  body?: unknown,
  csrf?: string,
  method = "POST",
) {
  const isFormData =
    typeof FormData !== "undefined" && body instanceof FormData;
  const response = await fetch(`/api/candidate/${path}`, {
    method: body === undefined && method === "POST" ? "GET" : method,
    credentials: "same-origin",
    headers: {
      ...(body !== undefined && !isFormData
        ? { "Content-Type": "application/json" }
        : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    ...(body !== undefined
      ? { body: isFormData ? body : JSON.stringify(body) }
      : {}),
  });
  const value = (await response.json().catch(() => null)) as {
    title?: string;
  } | null;
  if (!response.ok)
    throw new Error(
      value?.title ??
        "The onboarding service is unavailable. Try again shortly.",
    );
  return value;
}
const DOCUMENT_CATEGORIES: {
  category: CandidateDocumentCategory;
  label: string;
  description: string;
  required: boolean;
}[] = [
  {
    category: "government_id",
    label: "Government ID",
    description: "Passport, national identity card or driving license.",
    required: true,
  },
  {
    category: "proof_of_address",
    label: "Proof of Address",
    description:
      "Utility bill or bank statement dated within the last 3 months.",
    required: true,
  },
  {
    category: "education_certificate",
    label: "Highest Education Certificate",
    description: "Degree certificate, diploma or highest qualification award.",
    required: true,
  },
  {
    category: "previous_employment",
    label: "Previous Employment Records",
    description: "Relieving letter, experience certificate or recent payslips.",
    required: false,
  },
  {
    category: "bank_document",
    label: "Bank Account Proof (Bank Copy)",
    description:
      "Cancelled cheque or bank passbook front copy showing account details and IFSC.",
    required: false,
  },
];

function Welcome() {
  const [phase, setPhase] = useState<"loading" | "entry" | "code" | "form">(
      invitation ? "entry" : "loading",
    ),
    [challenge, setChallenge] = useState(""),
    [code, setCode] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [portal, setPortal] = useState<Portal | null>(null);
  const [formPending, setFormPending] = useState(false);
  useEffect(() => {
    if (invitation) return;
    let active = true;
    void request("session")
      .then((data) => {
        if (active) {
          setPortal(candidatePortalSchema.parse(data));
          setPhase("form");
        }
      })
      .catch(() => {
        if (active) setPhase("entry");
      });
    return () => {
      active = false;
    };
  }, []);
  async function begin() {
    setError("");
    setBusy(true);
    try {
      const result = (await request("challenge", {
        token: invitation,
      })) as unknown as { challengeId: string };
      setChallenge(result.challengeId);
      setPhase("code");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to request code.");
    } finally {
      setBusy(false);
    }
  }
  async function verify(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await request("exchange", {
        token: invitation,
        challengeId: challenge,
        code,
      });
      setPortal(candidatePortalSchema.parse(await request("session")));
      setCode("");
      setPhase("form");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to verify.");
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    if (!portal) return;
    setBusy(true);
    try {
      await request("logout", {}, portal.csrfToken);
      setPortal(null);
      setPhase("entry");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="candidate-shell">
      <header className="candidate-top">
        <a className="candidate-logo" href="/">
          MyAnvi<span>.</span>
        </a>
        <span>Your first chapter</span>
        {portal && (
          <button
            className="button button-secondary"
            disabled={busy}
            onClick={() => void logout()}
          >
            Sign out
          </button>
        )}
      </header>
      <main className="candidate-main">
        <aside className="candidate-story">
          <p className="candidate-eyebrow">A place for your perspective</p>
          <h1>
            A little about you.
            <br />
            <span>A good beginning.</span>
          </h1>
          <p>
            Take a moment to introduce yourself. Your HR team will help with
            each next step.
          </p>
          <div className="candidate-rings" aria-hidden="true">
            <i />
            <i />
          </div>
          <ol className="candidate-progress">
            <li
              className={
                phase !== "entry" && phase !== "loading" ? "complete" : ""
              }
            >
              <span>01</span>Verify your invitation
            </li>
            <li
              className={
                portal?.candidate.state === "submitted" ||
                portal?.candidate.state === "approved"
                  ? "complete"
                  : phase === "form"
                    ? ""
                    : ""
              }
            >
              <span>02</span>Your introduction
            </li>
            <li
              className={
                MANDATORY_CANDIDATE_DOCUMENT_CATEGORIES.every((cat) =>
                  portal?.documents.some(
                    (d) => d.category === cat && d.status === "verified",
                  ),
                )
                  ? "complete"
                  : ""
              }
            >
              <span>03</span>Verification documents
            </li>
            <li
              className={
                portal?.candidate.state === "approved" ? "complete" : ""
              }
            >
              <span>04</span>HR review & activation
            </li>
          </ol>
          {portal?.candidate?.code && (
            <div className="candidate-sidebar-ref">
              <span>Candidate Reference</span>
              <strong>{portal.candidate.code}</strong>
            </div>
          )}
          <p className="candidate-preview">
            Synthetic preview · no real email delivery.
            <br />
            Use only fictional information.
          </p>
        </aside>
        <section className="candidate-panel" aria-label="Your onboarding">
          <div className="candidate-card">
            {error && (
              <p className="candidate-error" role="alert">
                {error}
              </p>
            )}
            {phase === "loading" ? (
              <p role="status">Opening your onboarding…</p>
            ) : phase === "form" && portal ? (
              <>
                <Introduction
                  portal={portal}
                  onSaved={setPortal}
                  onPendingChange={setFormPending}
                />
                <CandidateDocuments portal={portal} onSaved={setPortal} />
                <CandidateChecklist
                  portal={portal}
                  onSaved={setPortal}
                  formPending={formPending}
                />
              </>
            ) : phase === "code" ? (
              <>
                <p className="candidate-eyebrow">Step 01 · Verify</p>
                <h2>A quick check, then you’re in.</h2>
                <p>
                  Use the six-digit code from the local delivery tray. HR can
                  refresh that tray in the employee preview.
                </p>
                <form onSubmit={(e) => void verify(e)}>
                  <label htmlFor="candidate-code">Verification code</label>
                  <input
                    id="candidate-code"
                    className="candidate-otp"
                    value={code}
                    onChange={(e) =>
                      setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    autoFocus
                  />
                  <button
                    className="button button-primary"
                    disabled={busy || code.length !== 6}
                  >
                    {busy ? "Verifying…" : "Verify and continue"}
                  </button>
                </form>
                <p className="candidate-small">
                  Codes expire after 10 minutes. For an expired or replaced
                  link, contact HR for the latest invitation.
                </p>
              </>
            ) : (
              <>
                <p className="candidate-eyebrow">Welcome to MyAnvi</p>
                <h2>Your next chapter starts here.</h2>
                <p>
                  {invitation
                    ? "This invitation opens your own introduction form. Choose Continue to request a verification code."
                    : "Open the latest invitation from your HR team to begin. If your session expired, ask HR for a fresh invitation."}
                </p>
                {invitation && (
                  <button
                    className="button button-primary"
                    disabled={busy}
                    onClick={() => void begin()}
                  >
                    {busy
                      ? "Preparing verification…"
                      : "Continue with invitation"}
                  </button>
                )}
                <div className="candidate-privacy">
                  <strong>Private by design</strong>
                  <p>
                    This workspace opens only your candidate form. Employee
                    sign-in starts after a separate approved activation.
                  </p>
                </div>
              </>
            )}
          </div>
        </section>
      </main>
      <footer>
        MyAnvi · People, connected.
        <span>
          Need help? Contact HR and quote{" "}
          {portal?.candidate?.code
            ? `reference ${portal.candidate.code}`
            : "your invitation details"}
          .
        </span>
      </footer>
    </div>
  );
}
function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function CandidateDocuments({
  portal,
  onSaved,
}: {
  portal: Portal;
  onSaved: (p: Portal) => void;
}) {
  const [uploadingCategory, setUploadingCategory] = useState<string | null>(
    null,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  function setCategoryError(cat: string, msg: string) {
    setErrors((prev) => ({ ...prev, [cat]: msg }));
  }

  async function handleUpload(
    e: FormEvent<HTMLFormElement>,
    category: CandidateDocumentCategory,
    title: string,
  ) {
    e.preventDefault();
    const form = e.currentTarget;
    const fileInput = form.elements.namedItem(
      "file",
    ) as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setCategoryError(category, "Files must be 5 MB or smaller.");
      return;
    }

    setUploadingCategory(category);
    setCategoryError(category, "");

    const formData = new FormData();
    formData.append("category", category);
    formData.append("title", title);
    formData.append("file", file);

    try {
      await request("documents", formData, portal.csrfToken);
      const updated = candidatePortalSchema.parse(await request("session"));
      onSaved(updated);
      form.reset();
    } catch (err) {
      setCategoryError(
        category,
        err instanceof Error ? err.message : "Upload failed. Please try again.",
      );
    } finally {
      setUploadingCategory(null);
    }
  }

  return (
    <section
      className="candidate-documents"
      aria-label="Verification documents"
    >
      <p className="candidate-eyebrow">Step 03 · Verification documents</p>
      <h2>Documents for verification.</h2>
      <p>
        Upload clear copies in PDF, JPEG or PNG format (up to 5 MB each). Active
        content in PDFs is rejected. Documents are reviewed and verified by HR.
      </p>
      <div className="candidate-document-list">
        {DOCUMENT_CATEGORIES.map((cat) => {
          const doc = portal.documents.find((d) => d.category === cat.category);
          const status = doc?.status ?? "missing";
          const isSubmitted = ["submitted", "approved", "cancelled"].includes(
            portal.candidate.state,
          );
          // Before final submit: candidate can upload missing docs or replace pending/rejected docs.
          // After final submit: candidate can ONLY re-upload documents that HR rejected.
          const canUpload =
            !["approved", "cancelled"].includes(portal.candidate.state) &&
            (isSubmitted ? status === "rejected" : status !== "verified");

          return (
            <div
              key={cat.category}
              className={`candidate-doc-card doc-${status}`}
            >
              <div className="candidate-doc-header">
                <div>
                  <h3>{cat.label}</h3>
                  <span className="candidate-doc-req">
                    {cat.required ? "Required" : "Optional"}
                  </span>
                </div>
                <span className={`candidate-badge badge-${status}`}>
                  {status === "verified"
                    ? "✓ Verified & Locked"
                    : status === "pending"
                      ? isSubmitted
                        ? "⏳ Under HR review (Locked)"
                        : "⏳ Pending (Can replace)"
                      : status === "rejected"
                        ? "⚠ Changes requested (Re-upload allowed)"
                        : "Not uploaded"}
                </span>
              </div>
              <p className="candidate-small">{cat.description}</p>
              {doc && (
                <div className="candidate-doc-meta">
                  <span className="candidate-doc-filename">{doc.fileName}</span>
                  <span className="candidate-doc-size">
                    ({formatSize(doc.sizeBytes)})
                  </span>
                  <a
                    href={`/api/candidate/documents/${doc.id}/content?inline=true`}
                    className="candidate-doc-download"
                    target="_blank"
                    rel="noreferrer"
                  >
                    View / Download
                  </a>
                </div>
              )}
              {status === "verified" && (
                <p className="candidate-small candidate-locked-hint">
                  ✓ This document has been verified by HR and cannot be
                  modified.
                </p>
              )}
              {status === "pending" && (
                <p className="candidate-small candidate-pending-hint">
                  {isSubmitted
                    ? "HR is reviewing this document. Documents are locked after final submission."
                    : "Document uploaded. You can re-upload or replace it as many times as needed before clicking Final Submit."}
                </p>
              )}
              {status === "rejected" && (
                <div className="candidate-rejection-note" role="alert">
                  <strong>HR feedback / Rejection reason:</strong>{" "}
                  {doc?.reviewNote || "Please provide an updated document."}
                </div>
              )}
              {status === "missing" && isSubmitted && (
                <p className="candidate-small candidate-locked-hint">
                  Application submitted. Document uploads are locked unless HR
                  requests changes.
                </p>
              )}
              {canUpload && (
                <form
                  onSubmit={(e) =>
                    void handleUpload(e, cat.category, cat.label)
                  }
                  className="candidate-upload-form"
                >
                  <input
                    type="file"
                    name="file"
                    accept=".pdf,image/png,image/jpeg"
                    required
                    disabled={uploadingCategory === cat.category}
                  />
                  <button
                    type="submit"
                    className="button button-secondary candidate-upload-btn"
                    disabled={uploadingCategory === cat.category}
                  >
                    {uploadingCategory === cat.category
                      ? "Uploading…"
                      : status === "rejected"
                        ? "Upload replacement"
                        : status === "pending"
                          ? "Replace document"
                          : "Upload document"}
                  </button>
                </form>
              )}
              {errors[cat.category] && (
                <p className="candidate-error" role="alert">
                  {errors[cat.category]}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CandidateChecklist({
  portal,
  onSaved,
  formPending,
}: {
  portal: Portal;
  onSaved: (p: Portal) => void;
  formPending: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const mounted = useRef(true),
    lastEdited = useRef<string | null>(null),
    taskButtons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!editing && lastEdited.current)
      taskButtons.current.get(lastEdited.current)?.focus();
  }, [editing]);
  if (!portal.tasks.length) return null;
  const required = portal.tasks.filter((t) => t.required),
    complete = required.filter((t) => t.state === "completed").length;
  async function update(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const task = portal.tasks.find((t) => t.id === editing);
    if (!task || formPending) return;
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError("");
    try {
      const result = candidatePortalSchema.parse(
        await request(
          `tasks/${task.id}`,
          {
            caseVersion: portal.candidate.version,
            version: task.version,
            state: data.state,
            reason: data.reason,
          },
          portal.csrfToken,
        ),
      );
      if (mounted.current) {
        onSaved(result);
        setEditing(null);
      }
    } catch (err) {
      if (mounted.current)
        setError(
          err instanceof Error
            ? err.message
            : "Unable to save task. Reload to review the current status.",
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <section className="candidate-checklist" aria-label="Your checklist">
      <p className="candidate-eyebrow">A welcome, shared</p>
      <h2>Your part of the welcome.</h2>
      <p>
        {complete} of {required.length} required tasks complete. These tasks are
        separate from your introduction form.
      </p>
      <progress
        aria-label="Your required checklist completion"
        value={complete}
        max={Math.max(required.length, 1)}
      />
      <p className="candidate-small">
        Use fictional notes only. Task completion does not activate employment
        or verify identity.
      </p>
      {formPending && (
        <p className="candidate-small" role="status">
          Finish saving your introduction before updating a task.
        </p>
      )}
      {error && (
        <p className="candidate-error" role="alert">
          {error} Reload to review the latest status.
        </p>
      )}
      <ul>
        {portal.tasks.map((task) => (
          <li
            key={task.id}
            className={`candidate-task candidate-task-${task.state}`}
          >
            <div className="candidate-task-heading">
              <span aria-hidden="true">
                {task.state === "completed" ? "✓" : "○"}
              </span>
              <h3>{task.label}</h3>
            </div>
            <p className="candidate-small">
              {task.required ? "Required" : "Optional"} · Due {task.dueOn} ·{" "}
              {task.state === "completed"
                ? "Completed"
                : task.state === "blocked"
                  ? "Blocked"
                  : "To do"}
              {task.overdue ? " · Overdue" : ""}
            </p>
            {task.waitingOn && (
              <p className="candidate-task-waiting">
                Waiting for a prerequisite. Your HR team can help.
              </p>
            )}
            {task.note && (
              <details>
                <summary>Latest task note</summary>
                <p>{task.note}</p>
              </details>
            )}
            {editing === task.id ? (
              <form onSubmit={(e) => void update(e)}>
                <label htmlFor={`task-state-${task.id}`}>New task status</label>
                <select
                  id={`task-state-${task.id}`}
                  name="state"
                  autoFocus
                  defaultValue={
                    task.state === "completed"
                      ? "pending"
                      : task.waitingOn
                        ? "blocked"
                        : "completed"
                  }
                >
                  {[
                    ["pending", "To do"],
                    ["blocked", "Blocked"],
                    ["completed", "Completed"],
                  ].map(([value, label]) => (
                    <option
                      key={value}
                      value={value}
                      disabled={
                        value === task.state ||
                        (value === "completed" && task.waitingOn)
                      }
                    >
                      {label}
                    </option>
                  ))}
                </select>
                <label htmlFor={`task-note-${task.id}`}>
                  Completion / change note
                </label>
                <textarea
                  id={`task-note-${task.id}`}
                  name="reason"
                  required
                  minLength={10}
                  maxLength={300}
                  rows={3}
                />
                <div className="candidate-task-actions">
                  <button
                    className="button button-secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing(null)}
                  >
                    Cancel task update
                  </button>
                  <button
                    className="button button-primary"
                    disabled={busy || formPending}
                  >
                    {busy ? "Saving task…" : "Save task status"}
                  </button>
                </div>
              </form>
            ) : (
              <button
                className="button button-secondary"
                disabled={busy || formPending}
                onClick={() => {
                  setError("");
                  lastEdited.current = task.id;
                  setEditing(task.id);
                }}
                aria-label={`Update ${task.label}`}
                ref={(node) => {
                  if (node) taskButtons.current.set(task.id, node);
                  else taskButtons.current.delete(task.id);
                }}
              >
                Update task
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
function Introduction({
  portal,
  onSaved,
  onPendingChange,
}: {
  portal: Portal;
  onSaved: (value: Portal) => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const c = portal.candidate;
  const [draft, setDraft] = useState<CandidateDraft>(c.draft),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState("All changes saved"),
    [submitting, setSubmitting] = useState(false);
  const current = useRef(portal),
    dirty =
      JSON.stringify(draft) !== JSON.stringify(current.current.candidate.draft);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const editable = ["invited", "in_progress", "changes_requested"].includes(
    c.state,
  );
  useEffect(() => {
    onPendingChange(dirty || saving || submitting || Boolean(error));
  }, [dirty, saving, submitting, error, onPendingChange]);
  useEffect(() => {
    current.current = portal;
  }, [portal]);
  useEffect(() => {
    if (!dirty || !editable || saving || error) return;
    const timer = setTimeout(() => {
      setSaving(true);
      setError("");
      setSaved("Saving…");
      void request(
        "draft",
        { version: current.current.candidate.version, draft },
        current.current.csrfToken,
        "PUT",
      )
        .then((data) => {
          if (mounted.current) {
            const result = candidatePortalSchema.parse(data);
            current.current = result;
            onSaved(result);
            setSaved("All changes saved");
          }
        })
        .catch((err) => {
          if (mounted.current) {
            setError(err instanceof Error ? err.message : "Could not save.");
            setSaved("Changes need attention");
          }
        })
        .finally(() => {
          if (mounted.current) setSaving(false);
        });
    }, 800);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, dirty, editable, onSaved, saving, error]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (dirty || saving) return;
    setSubmitting(true);
    setError("");
    try {
      const result = candidatePortalSchema.parse(
        await request(
          "submit",
          { version: current.current.candidate.version },
          current.current.csrfToken,
        ),
      );
      current.current = result;
      onSaved(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit.");
    } finally {
      setSubmitting(false);
    }
  }
  const [activeTab, setActiveTab] = useState<
    | "personal"
    | "contact"
    | "education"
    | "experience"
    | "banking"
    | "talent"
    | "company"
  >("personal");

  const FORM_TABS = [
    { id: "personal", label: "1. Personal & ID" },
    { id: "contact", label: "2. Contact & Family" },
    { id: "education", label: "3. Education" },
    { id: "experience", label: "4. Experience" },
    { id: "banking", label: "5. Bank & Statutory" },
    { id: "talent", label: "6. Skills & Extra" },
    { id: "company", label: "7. Company Info" },
  ] as const;

  if (!editable)
    return (
      <div className="candidate-finish">
        <span className="candidate-finish-mark" aria-hidden="true">
          ✓
        </span>
        <p className="candidate-eyebrow">Your onboarding submission</p>
        <h2>
          {c.state === "approved"
            ? "Your form is approved."
            : "Thank you. Over to HR."}
        </h2>
        <p>
          {c.state === "approved"
            ? "HR has reviewed this form. Employment activation and its required checks are separate; your team will guide you."
            : "Your submitted onboarding dossier is saved. HR will review your information and documents and let you know if anything needs updating."}
        </p>
        <div className="candidate-receipt">
          <div className="candidate-reference-box">
            <span className="candidate-reference-label">
              Candidate Reference Number
            </span>
            <strong className="candidate-reference-code">{c.code}</strong>
            <small>
              Quote this reference number in all communications with HR.
            </small>
          </div>
          <div
            style={{
              marginTop: "16px",
              display: "grid",
              gap: "10px",
              textAlign: "left",
              fontSize: "13px",
            }}
          >
            <div>
              <strong>Preferred Name:</strong>{" "}
              {draft.preferredName || "Not supplied"}
            </div>
            <div>
              <strong>Aadhaar Full Name:</strong>{" "}
              {draft.fullNameAsPerAadhaar || c.name}
            </div>
            <div>
              <strong>DOB (SSC):</strong> {draft.dobAsPerSsc || "Not supplied"}
            </div>
            <div>
              <strong>Gender / Blood Group:</strong>{" "}
              {draft.gender || "Not supplied"} /{" "}
              {draft.bloodGroup || "Not supplied"}
            </div>
            <div>
              <strong>Mobile / Email:</strong> {draft.mobile || c.mobile} /{" "}
              {draft.emailId || c.email}
            </div>
            <div>
              <strong>Total Experience:</strong>{" "}
              {draft.totalExp || "Not supplied"}
            </div>
            <div>
              <strong>Bank & Account:</strong>{" "}
              {draft.bankName
                ? `${draft.bankName} (${draft.bankAccountNumber || "N/A"})`
                : "Not supplied"}
            </div>
            <div>
              <strong>Aadhaar / PAN:</strong>{" "}
              {draft.aadharNumber
                ? `••••${draft.aadharNumber.slice(-4)}`
                : "Not supplied"}{" "}
              / {draft.panNumber || "Not supplied"}
            </div>
          </div>
        </div>
        {c.reviewNote && (
          <p className="candidate-review-note">HR note: {c.reviewNote}</p>
        )}
        <button
          className="button button-secondary"
          onClick={() => location.reload()}
        >
          Check review status
        </button>
      </div>
    );

  return (
    <>
      <div className="candidate-header-ref">
        <p className="candidate-eyebrow">Step 02 · Candidate Intake Form</p>
        <span className="candidate-ref-pill">Ref: {c.code}</span>
      </div>
      <h2>Welcome, {c.name.split(" ")[0]}.</h2>
      <p>
        Candidate Reference: <strong>{c.code}</strong> · Proposed role:{" "}
        {c.title} · Joining {c.joinedOn}
      </p>
      {c.reviewNote && (
        <div className="candidate-review-note">
          <strong>HR requested an update</strong>
          <p>{c.reviewNote}</p>
        </div>
      )}

      {/* Navigation Tabs */}
      <nav className="candidate-form-tabs" aria-label="Candidate Form Sections">
        {FORM_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`candidate-tab-pill ${activeTab === tab.id ? "active" : ""}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <form onSubmit={(e) => void submit(e)}>
        {/* 1. PERSONAL & ID DETAILS */}
        {activeTab === "personal" && (
          <div className="candidate-form-section">
            <h3 className="candidate-section-heading">
              Personal & Identification Details
            </h3>
            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="preferred-name">
                  What should we call you? *
                </label>
                <input
                  id="preferred-name"
                  value={draft.preferredName}
                  maxLength={120}
                  minLength={2}
                  required
                  placeholder="Preferred First Name"
                  onChange={(e) =>
                    setDraft({ ...draft, preferredName: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="fullname-aadhaar">
                  Name in Full (As per Aadhaar)
                </label>
                <input
                  id="fullname-aadhaar"
                  value={draft.fullNameAsPerAadhaar}
                  maxLength={120}
                  placeholder="Full name as printed on Aadhaar card"
                  onChange={(e) =>
                    setDraft({ ...draft, fullNameAsPerAadhaar: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-3">
              <div className="candidate-field-group">
                <label htmlFor="dob-ssc">DOB (As Per SSC Certificate)</label>
                <input
                  id="dob-ssc"
                  type="date"
                  value={draft.dobAsPerSsc}
                  onChange={(e) =>
                    setDraft({ ...draft, dobAsPerSsc: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="dob-different">DOB (If Different)</label>
                <input
                  id="dob-different"
                  type="date"
                  value={draft.dobIfDifferent}
                  onChange={(e) =>
                    setDraft({ ...draft, dobIfDifferent: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="gender">Gender</label>
                <select
                  id="gender"
                  value={draft.gender}
                  onChange={(e) =>
                    setDraft({ ...draft, gender: e.target.value })
                  }
                  disabled={submitting}
                >
                  <option value="">Select Gender</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="blood-group">Blood Group</label>
                <select
                  id="blood-group"
                  value={draft.bloodGroup}
                  onChange={(e) =>
                    setDraft({ ...draft, bloodGroup: e.target.value })
                  }
                  disabled={submitting}
                >
                  <option value="">Select Blood Group</option>
                  <option value="A+">A+</option>
                  <option value="A-">A-</option>
                  <option value="B+">B+</option>
                  <option value="B-">B-</option>
                  <option value="O+">O+</option>
                  <option value="O-">O-</option>
                  <option value="AB+">AB+</option>
                  <option value="AB-">AB-</option>
                </select>
              </div>
            </div>

            <div className="candidate-field-group">
              <label htmlFor="candidate-introduction">
                A professional introduction *
              </label>
              <textarea
                id="candidate-introduction"
                rows={4}
                minLength={20}
                maxLength={2000}
                required
                placeholder="Briefly introduce your career background and professional focus (at least 20 characters)..."
                value={draft.introduction}
                onChange={(e) =>
                  setDraft({ ...draft, introduction: e.target.value })
                }
                disabled={submitting}
              />
              <small>
                At least 20 characters. Highlight key experiences and skills.
              </small>
            </div>

            <div className="candidate-section-nav">
              <span />
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("contact")}
              >
                Next: Contact & Family →
              </button>
            </div>
          </div>
        )}

        {/* 2. CONTACT & EMERGENCY PURPOSE */}
        {activeTab === "contact" && (
          <div className="candidate-form-section">
            <h3 className="candidate-section-heading">
              Contact, Organisational & Emergency Details
            </h3>
            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="mobile">Mobile Number</label>
                <input
                  id="mobile"
                  type="tel"
                  value={draft.mobile}
                  placeholder="+91 98765 43210"
                  onChange={(e) =>
                    setDraft({ ...draft, mobile: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="email-id">Personal Email ID</label>
                <input
                  id="email-id"
                  type="email"
                  value={draft.emailId}
                  placeholder="personal.email@example.com"
                  onChange={(e) =>
                    setDraft({ ...draft, emailId: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="home-number">Home Contact Number</label>
                <input
                  id="home-number"
                  type="tel"
                  value={draft.homeNumber}
                  placeholder="Residence / Landline #"
                  onChange={(e) =>
                    setDraft({ ...draft, homeNumber: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="work-number">Work Number</label>
                <input
                  id="work-number"
                  type="tel"
                  value={draft.workNumber}
                  placeholder="Previous Work Number"
                  onChange={(e) =>
                    setDraft({ ...draft, workNumber: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-field-group">
              <label htmlFor="present-address">Present Address</label>
              <textarea
                id="present-address"
                rows={2}
                value={draft.addressPresent}
                placeholder="Current residential address with city, state, and pincode"
                onChange={(e) =>
                  setDraft({ ...draft, addressPresent: e.target.value })
                }
                disabled={submitting}
              />
            </div>

            <div className="candidate-field-group">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <label htmlFor="permanent-address">Permanent Address</label>
                <button
                  type="button"
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--brand)",
                    fontSize: "11px",
                    cursor: "pointer",
                    textDecoration: "underline",
                  }}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      addressPermanent: draft.addressPresent,
                    })
                  }
                >
                  Same as Present Address
                </button>
              </div>
              <textarea
                id="permanent-address"
                rows={2}
                value={draft.addressPermanent}
                placeholder="Permanent address as per government documents"
                onChange={(e) =>
                  setDraft({ ...draft, addressPermanent: e.target.value })
                }
                disabled={submitting}
              />
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="father-name">Father's Name</label>
                <input
                  id="father-name"
                  value={draft.fatherName}
                  placeholder="Father's Full Name"
                  onChange={(e) =>
                    setDraft({ ...draft, fatherName: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="father-profession">Father's Profession</label>
                <input
                  id="father-profession"
                  value={draft.fatherProfession}
                  placeholder="Occupation / Profession"
                  onChange={(e) =>
                    setDraft({ ...draft, fatherProfession: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="mother-name">Mother's Name</label>
                <input
                  id="mother-name"
                  value={draft.motherName}
                  placeholder="Mother's Full Name"
                  onChange={(e) =>
                    setDraft({ ...draft, motherName: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="mother-profession">Mother's Profession</label>
                <input
                  id="mother-profession"
                  value={draft.motherProfession}
                  placeholder="Occupation / Profession"
                  onChange={(e) =>
                    setDraft({ ...draft, motherProfession: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="marital-status">Marital Status</label>
                <select
                  id="marital-status"
                  value={draft.maritalStatus}
                  onChange={(e) =>
                    setDraft({ ...draft, maritalStatus: e.target.value })
                  }
                  disabled={submitting}
                >
                  <option value="">Select Status</option>
                  <option value="single">Single</option>
                  <option value="married">Married</option>
                  <option value="divorced">Divorced</option>
                  <option value="widowed">Widowed</option>
                </select>
              </div>
              <div className="candidate-field-group">
                <label htmlFor="doa">Date of Anniversary (DOA)</label>
                <input
                  id="doa"
                  type="date"
                  value={draft.dateOfAnniversary}
                  onChange={(e) =>
                    setDraft({ ...draft, dateOfAnniversary: e.target.value })
                  }
                  disabled={submitting || draft.maritalStatus !== "married"}
                />
              </div>
            </div>

            {draft.maritalStatus === "married" && (
              <>
                <div className="candidate-grid-3">
                  <div className="candidate-field-group">
                    <label htmlFor="spouse-name">Spouse Name</label>
                    <input
                      id="spouse-name"
                      value={draft.spouseName}
                      placeholder="Spouse Full Name"
                      onChange={(e) =>
                        setDraft({ ...draft, spouseName: e.target.value })
                      }
                      disabled={submitting}
                    />
                  </div>
                  <div className="candidate-field-group">
                    <label htmlFor="spouse-profession">Spouse Profession</label>
                    <input
                      id="spouse-profession"
                      value={draft.spouseProfession}
                      placeholder="Occupation"
                      onChange={(e) =>
                        setDraft({ ...draft, spouseProfession: e.target.value })
                      }
                      disabled={submitting}
                    />
                  </div>
                  <div className="candidate-field-group">
                    <label htmlFor="spouse-dob">Spouse DOB</label>
                    <input
                      id="spouse-dob"
                      type="date"
                      value={draft.spouseDob}
                      onChange={(e) =>
                        setDraft({ ...draft, spouseDob: e.target.value })
                      }
                      disabled={submitting}
                    />
                  </div>
                </div>

                <div className="candidate-grid-2">
                  <div className="candidate-field-group">
                    <label htmlFor="child1-name">1st Child Name</label>
                    <input
                      id="child1-name"
                      value={draft.firstChildName}
                      placeholder="First Child Name"
                      onChange={(e) =>
                        setDraft({ ...draft, firstChildName: e.target.value })
                      }
                      disabled={submitting}
                    />
                  </div>
                  <div className="candidate-field-group">
                    <label htmlFor="child1-dob">1st Child DOB</label>
                    <input
                      id="child1-dob"
                      type="date"
                      value={draft.firstChildDob}
                      onChange={(e) =>
                        setDraft({ ...draft, firstChildDob: e.target.value })
                      }
                      disabled={submitting}
                    />
                  </div>
                </div>

                <div className="candidate-grid-2">
                  <div className="candidate-field-group">
                    <label htmlFor="child2-name">2nd Child Name</label>
                    <input
                      id="child2-name"
                      value={draft.secondChildName}
                      placeholder="Second Child Name"
                      onChange={(e) =>
                        setDraft({ ...draft, secondChildName: e.target.value })
                      }
                      disabled={submitting}
                    />
                  </div>
                  <div className="candidate-field-group">
                    <label htmlFor="child2-dob">2nd Child DOB</label>
                    <input
                      id="child2-dob"
                      type="date"
                      value={draft.secondChildDob}
                      onChange={(e) =>
                        setDraft({ ...draft, secondChildDob: e.target.value })
                      }
                      disabled={submitting}
                    />
                  </div>
                </div>
              </>
            )}

            <div className="candidate-section-nav">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("personal")}
              >
                ← Back: Personal
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("education")}
              >
                Next: Education →
              </button>
            </div>
          </div>
        )}

        {/* 3. EDUCATIONAL DETAILS */}
        {activeTab === "education" && (
          <div className="candidate-form-section">
            <h3 className="candidate-section-heading">Educational Details</h3>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="matric">
                  Matriculation / 10th (School/Board)
                </label>
                <input
                  id="matric"
                  value={draft.matric10th}
                  placeholder="e.g. CBSE / State Board / ICSE"
                  onChange={(e) =>
                    setDraft({ ...draft, matric10th: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="matric-year">10th Passing Year</label>
                <input
                  id="matric-year"
                  value={draft.matricYearOfPassing}
                  maxLength={4}
                  placeholder="e.g. 2014"
                  onChange={(e) =>
                    setDraft({ ...draft, matricYearOfPassing: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="intermediate">
                  Intermediate / 12th (College/Board)
                </label>
                <input
                  id="intermediate"
                  value={draft.intermediate12th}
                  placeholder="e.g. Higher Secondary / Junior College"
                  onChange={(e) =>
                    setDraft({ ...draft, intermediate12th: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="intermediate-year">12th Passing Year</label>
                <input
                  id="intermediate-year"
                  value={draft.intermediateYearOfPassing}
                  maxLength={4}
                  placeholder="e.g. 2016"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      intermediateYearOfPassing: e.target.value,
                    })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="diploma">Diploma (Institute/Branch)</label>
                <input
                  id="diploma"
                  value={draft.diploma}
                  placeholder="e.g. Polytechnic / Vocational"
                  onChange={(e) =>
                    setDraft({ ...draft, diploma: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="diploma-year">Diploma Passing Year</label>
                <input
                  id="diploma-year"
                  value={draft.diplomaYearOfPassing}
                  maxLength={4}
                  placeholder="e.g. 2018"
                  onChange={(e) =>
                    setDraft({ ...draft, diplomaYearOfPassing: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="graduation">
                  Graduation (Degree & University)
                </label>
                <input
                  id="graduation"
                  value={draft.graduation}
                  placeholder="e.g. B.Tech in Computer Science, University of Delhi"
                  onChange={(e) =>
                    setDraft({ ...draft, graduation: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="grad-year">Graduation Passing Year</label>
                <input
                  id="grad-year"
                  value={draft.graduationYearOfPassing}
                  maxLength={4}
                  placeholder="e.g. 2020"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      graduationYearOfPassing: e.target.value,
                    })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="post-graduation">
                  Post Graduation (Degree & University)
                </label>
                <input
                  id="post-graduation"
                  value={draft.postGraduation}
                  placeholder="e.g. M.Tech / MBA / M.Sc"
                  onChange={(e) =>
                    setDraft({ ...draft, postGraduation: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="post-grad-year">
                  Post Graduation Passing Year
                </label>
                <input
                  id="post-grad-year"
                  value={draft.postGraduationYearOfPassing}
                  maxLength={4}
                  placeholder="e.g. 2022"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      postGraduationYearOfPassing: e.target.value,
                    })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-section-nav">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("contact")}
              >
                ← Back: Contact
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("experience")}
              >
                Next: Experience →
              </button>
            </div>
          </div>
        )}

        {/* 4. PREVIOUS EMPLOYMENT DETAILS */}
        {activeTab === "experience" && (
          <div className="candidate-form-section">
            <h3 className="candidate-section-heading">
              Previous Employments Details
            </h3>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="total-exp">Total Experience</label>
                <input
                  id="total-exp"
                  value={draft.totalExp}
                  placeholder="e.g. 3 Years 6 Months"
                  onChange={(e) =>
                    setDraft({ ...draft, totalExp: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="prev-org">Previous Organisation Name</label>
                <input
                  id="prev-org"
                  value={draft.previousOrganisationName}
                  placeholder="e.g. Acme Corp Technologies Pvt Ltd"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      previousOrganisationName: e.target.value,
                    })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-3">
              <div className="candidate-field-group">
                <label htmlFor="emp-period">Employment Period</label>
                <input
                  id="emp-period"
                  value={draft.employmentPeriod}
                  placeholder="e.g. Aug 2021 – Oct 2024"
                  onChange={(e) =>
                    setDraft({ ...draft, employmentPeriod: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="init-desig">Initial Designation</label>
                <input
                  id="init-desig"
                  value={draft.initialDesignation}
                  placeholder="e.g. Associate Engineer"
                  onChange={(e) =>
                    setDraft({ ...draft, initialDesignation: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="last-desig">Last Designation</label>
                <input
                  id="last-desig"
                  value={draft.lastDesignation}
                  placeholder="e.g. Senior Software Engineer"
                  onChange={(e) =>
                    setDraft({ ...draft, lastDesignation: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-3">
              <div className="candidate-field-group">
                <label htmlFor="curr-desig">Current Designation</label>
                <input
                  id="curr-desig"
                  value={draft.designationCurrent}
                  placeholder="Current Role"
                  onChange={(e) =>
                    setDraft({ ...draft, designationCurrent: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="prev-desig">Designation Previous</label>
                <input
                  id="prev-desig"
                  value={draft.designationPrevious}
                  placeholder="Previous Role"
                  onChange={(e) =>
                    setDraft({ ...draft, designationPrevious: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="before-prev-desig">
                  Designation Before Previous
                </label>
                <input
                  id="before-prev-desig"
                  value={draft.designationBeforePrevious}
                  placeholder="Earlier Role"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      designationBeforePrevious: e.target.value,
                    })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-section-nav">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("education")}
              >
                ← Back: Education
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("banking")}
              >
                Next: Banking & Statutory →
              </button>
            </div>
          </div>
        )}

        {/* 5. TRANSACTIONAL & STATUTORY DETAILS */}
        {activeTab === "banking" && (
          <div className="candidate-form-section">
            <h3 className="candidate-section-heading">
              Banking & Statutory Compliance Details
            </h3>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="bank-name">Bank Name</label>
                <input
                  id="bank-name"
                  value={draft.bankName}
                  placeholder="e.g. HDFC Bank, ICICI Bank, SBI"
                  onChange={(e) =>
                    setDraft({ ...draft, bankName: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="bank-ac-num">Bank Account #</label>
                <input
                  id="bank-ac-num"
                  value={draft.bankAccountNumber}
                  placeholder="Full Account Number"
                  onChange={(e) =>
                    setDraft({ ...draft, bankAccountNumber: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-3">
              <div className="candidate-field-group">
                <label htmlFor="bank-ifsc">IFSC Code</label>
                <input
                  id="bank-ifsc"
                  value={draft.bankIfscCode}
                  placeholder="e.g. HDFC0001234"
                  maxLength={11}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      bankIfscCode: e.target.value.toUpperCase(),
                    })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="bank-branch">Branch</label>
                <input
                  id="bank-branch"
                  value={draft.bankBranch}
                  placeholder="Branch location"
                  onChange={(e) =>
                    setDraft({ ...draft, bankBranch: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="bank-ac-type">Account Type</label>
                <select
                  id="bank-ac-type"
                  value={draft.bankAccountType}
                  onChange={(e) =>
                    setDraft({ ...draft, bankAccountType: e.target.value })
                  }
                  disabled={submitting}
                >
                  <option value="">Select Account Type</option>
                  <option value="savings">Savings</option>
                  <option value="salary">Salary</option>
                  <option value="current">Current</option>
                </select>
              </div>
            </div>

            <p
              className="candidate-small"
              style={{ marginBottom: "16px", color: "var(--brand)" }}
            >
              ℹ You can upload a cancelled cheque or passbook copy in the
              Verification Documents section below.
            </p>

            <h4
              style={{
                margin: "20px 0 12px",
                fontSize: "14px",
                fontWeight: "600",
                color: "var(--ink)",
              }}
            >
              Statutory Identifiers (For Insurance, PF & Tax Purpose)
            </h4>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="aadhar-num">Aadhaar #</label>
                <input
                  id="aadhar-num"
                  value={draft.aadharNumber}
                  maxLength={12}
                  placeholder="12-digit Aadhaar Number"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      aadharNumber: e.target.value.replace(/\D/g, ""),
                    })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="pan-num">PAN #</label>
                <input
                  id="pan-num"
                  value={draft.panNumber}
                  maxLength={10}
                  placeholder="e.g. ABCDE1234F"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      panNumber: e.target.value.toUpperCase(),
                    })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-3">
              <div className="candidate-field-group">
                <label htmlFor="esic-num">ESIC #</label>
                <input
                  id="esic-num"
                  value={draft.esicNumber}
                  placeholder="17-digit ESIC # (if applicable)"
                  onChange={(e) =>
                    setDraft({ ...draft, esicNumber: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="uan-num">UAN #</label>
                <input
                  id="uan-num"
                  value={draft.uanNumber}
                  maxLength={12}
                  placeholder="12-digit Universal Account #"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      uanNumber: e.target.value.replace(/\D/g, ""),
                    })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="passport-num">Passport #</label>
                <input
                  id="passport-num"
                  value={draft.passportNumber}
                  placeholder="Passport Number"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      passportNumber: e.target.value.toUpperCase(),
                    })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-section-nav">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("experience")}
              >
                ← Back: Experience
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("talent")}
              >
                Next: Skills & Extra →
              </button>
            </div>
          </div>
        )}

        {/* 6. SKILLS, TALENTS & EXTRA */}
        {activeTab === "talent" && (
          <div className="candidate-form-section">
            <h3 className="candidate-section-heading">
              Talent, Activities & Achievements
            </h3>

            <div className="candidate-field-group">
              <label htmlFor="skills">Professional Skills</label>
              <input
                id="skills"
                value={draft.skills}
                placeholder="e.g. TypeScript, React, Node.js, Project Management, Agile"
                onChange={(e) => setDraft({ ...draft, skills: e.target.value })}
                disabled={submitting}
              />
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="hobbies">Hobbies</label>
                <input
                  id="hobbies"
                  value={draft.hobbies}
                  placeholder="e.g. Reading, Photography, Gardening"
                  onChange={(e) =>
                    setDraft({ ...draft, hobbies: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="interests">Interests</label>
                <input
                  id="interests"
                  value={draft.interests}
                  placeholder="e.g. Open Source, Cloud Architecture, AI"
                  onChange={(e) =>
                    setDraft({ ...draft, interests: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="sports">Sports</label>
                <input
                  id="sports"
                  value={draft.sports}
                  placeholder="e.g. Badminton, Cricket, Marathon Running"
                  onChange={(e) =>
                    setDraft({ ...draft, sports: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="achievements">Achievements</label>
                <textarea
                  id="achievements"
                  rows={2}
                  value={draft.achievements}
                  placeholder="Notable certifications, patents, hackathons, or organizational awards..."
                  onChange={(e) =>
                    setDraft({ ...draft, achievements: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-section-nav">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("banking")}
              >
                ← Back: Banking
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("company")}
              >
                Next: Company Records →
              </button>
            </div>
          </div>
        )}

        {/* 7. COMPANY RECORDS */}
        {activeTab === "company" && (
          <div className="candidate-form-section">
            <h3 className="candidate-section-heading">
              Company Records & Terms
            </h3>

            <div className="candidate-grid-2">
              <div className="candidate-field-group">
                <label htmlFor="probation-period">Probation Period</label>
                <select
                  id="probation-period"
                  value={draft.probationPeriod}
                  onChange={(e) =>
                    setDraft({ ...draft, probationPeriod: e.target.value })
                  }
                  disabled={submitting}
                >
                  <option value="">Standard Period</option>
                  <option value="3 months">3 Months</option>
                  <option value="6 months">6 Months</option>
                </select>
              </div>
              <div className="candidate-field-group">
                <label htmlFor="date-confirmation">Date of Confirmation</label>
                <input
                  id="date-confirmation"
                  type="date"
                  value={draft.dateOfConfirmation}
                  onChange={(e) =>
                    setDraft({ ...draft, dateOfConfirmation: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="candidate-grid-3">
              <div className="candidate-field-group">
                <label htmlFor="nda-status">NDA Status</label>
                <select
                  id="nda-status"
                  value={draft.ndaStatus}
                  onChange={(e) =>
                    setDraft({ ...draft, ndaStatus: e.target.value })
                  }
                  disabled={submitting}
                >
                  <option value="">Select NDA Status</option>
                  <option value="pending">Pending</option>
                  <option value="signed">Signed</option>
                  <option value="waived">Waived</option>
                </select>
              </div>
              <div className="candidate-field-group">
                <label htmlFor="client-name">Client Name</label>
                <input
                  id="client-name"
                  value={draft.clientName}
                  placeholder="Client / Project Allocation"
                  onChange={(e) =>
                    setDraft({ ...draft, clientName: e.target.value })
                  }
                  disabled={submitting}
                />
              </div>
              <div className="candidate-field-group">
                <label htmlFor="emp-category">Employment Category</label>
                <select
                  id="emp-category"
                  value={draft.employmentCategory}
                  onChange={(e) =>
                    setDraft({ ...draft, employmentCategory: e.target.value })
                  }
                  disabled={submitting}
                >
                  <option value="">Select Category</option>
                  <option value="full_time">Full-Time</option>
                  <option value="contract">Contract</option>
                  <option value="intern">Intern</option>
                  <option value="part_time">Part-Time</option>
                </select>
              </div>
            </div>

            <div className="candidate-section-nav">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("talent")}
              >
                ← Back: Skills
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setActiveTab("personal")}
              >
                Back to Section 1
              </button>
            </div>
          </div>
        )}

        {/* Global Acknowledgement and Submission */}
        <label className="candidate-check">
          <input
            type="checkbox"
            checked={draft.acknowledged}
            required
            onChange={(e) =>
              setDraft({ ...draft, acknowledged: e.target.checked })
            }
            disabled={submitting}
          />
          <span>
            I understand this is a synthetic preview and confirm all submitted
            information is accurate and fictional.
          </span>
        </label>

        <p role="status" className="candidate-save">
          {dirty && !saving
            ? "Changes will save automatically…"
            : saved === "All changes saved"
              ? "✓ Draft auto-saved (not submitted yet)"
              : saved}
        </p>
        <div className="candidate-submit-info">
          <p className="candidate-small">
            <strong>Ready for review?</strong> Clicking{" "}
            <em>Final Submit Application</em> locks your introduction and
            uploaded documents for HR verification. Make sure you have uploaded
            all required documents in Step 03 below before final submission.
          </p>
        </div>
        {error && (
          <p role="alert" className="candidate-error">
            {error} Reload to review the current saved version.
          </p>
        )}
        <button
          className="button button-primary candidate-final-submit-btn"
          disabled={saving || dirty || submitting || !draft.acknowledged}
        >
          {submitting ? "Submitting Application…" : "Final Submit Application"}
        </button>
      </form>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Welcome />
  </React.StrictMode>,
);
