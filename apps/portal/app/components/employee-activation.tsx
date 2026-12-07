import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Button,
  DialogPanel,
  Input,
  Select,
  StatusBadge,
  TextArea,
  LoadingState,
  ErrorState,
} from "@anvi/ui";
import { CheckCircle } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { ShieldCheck } from "@phosphor-icons/react/dist/csr/ShieldCheck";
import { UserPlus } from "@phosphor-icons/react/dist/csr/UserPlus";
import { ArrowRight } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { LockKey } from "@phosphor-icons/react/dist/csr/LockKey";
import { Key } from "@phosphor-icons/react/dist/csr/Key";
import { ArrowsClockwise } from "@phosphor-icons/react/dist/csr/ArrowsClockwise";
import {
  candidateActivationDossierSchema,
  candidateActivationResultSchema,
  employeeDeliveryPreviewSchema,
  type Candidate,
  type CandidateActivationResult,
  type EmployeeDeliveryPreview,
  type EmployeeDeliveryMessage,
} from "@anvi/contracts";
import { api, rotateEmployeeCredential } from "../lib/api";
import { activationCopy as text } from "../lib/copy/onboarding";

export function EmployeeActivation({
  candidate,
  csrf,
  onSaved,
}: {
  candidate: Candidate;
  csrf: string;
  onSaved: () => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [result, setResult] = useState<CandidateActivationResult | null>(null);
  const [rotating, setRotating] = useState(false);
  const [rotatedMsg, setRotatedMsg] = useState("");

  const deliveryPreview = useQuery({
    queryKey: ["employee-delivery-preview", candidate.employeeId],
    queryFn: ({ signal }) =>
      api<EmployeeDeliveryPreview>(
        `/employees/${candidate.employeeId}/delivery-preview`,
        employeeDeliveryPreviewSchema,
        { signal },
      ),
    enabled: Boolean(candidate.employeeId),
  });

  async function handleRotate() {
    if (!candidate.employeeId) return;
    setRotating(true);
    setRotatedMsg("");
    try {
      const res = await rotateEmployeeCredential(candidate.employeeId, csrf);
      if (res.emailDelivery.status === "failed") {
        setRotatedMsg(
          `Temporary credential rotated, but email delivery failed (${res.emailDelivery.errorCode ?? "EMAIL_ERROR"}). Verify Microsoft Graph email settings and retry.`,
        );
      } else if (res.emailDelivery.status === "sent") {
        setRotatedMsg(
          "New temporary credential issued and emailed to the employee via Microsoft Graph.",
        );
      } else {
        setRotatedMsg("New temporary credential issued (local preview mode).");
      }
      await deliveryPreview.refetch();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to rotate credential");
    } finally {
      setRotating(false);
    }
  }

  const dossier = useQuery({
    queryKey: ["candidate-activation-dossier", candidate.id],
    queryFn: ({ signal }) =>
      api(
        `/candidates/${candidate.id}/activation-dossier`,
        candidateActivationDossierSchema,
        { signal },
      ),
    enabled: candidate.state === "approved" && !candidate.employeeId,
  });

  if (candidate.employeeId) {
    return (
      <section className="intake-section activation-card activated">
        <div className="activation-header">
          <div className="activation-badge-row">
            <StatusBadge color="success" size="md" type="pill-color">
              <CheckCircle size={16} />
              {candidate.employeeCode || "Activated"}
            </StatusBadge>
            <span className="activation-meta">
              {candidate.activatedAt
                ? `Activated on ${new Date(candidate.activatedAt).toLocaleDateString("en-IN")}`
                : "Active Employee"}
            </span>
          </div>
          <h3>{text.activatedTitle}</h3>
          <p>{text.activatedDescription(candidate.employeeCode || "")}</p>
        </div>
        <div
          className="activation-actions"
          style={{
            display: "flex",
            gap: "8px",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <Link to="/people" className="no-underline">
            <Button variant="secondary">
              {text.viewDirectory}
              <ArrowRight size={16} />
            </Button>
          </Link>
          <Button
            variant="secondary"
            isDisabled={rotating}
            onPress={() => void handleRotate()}
          >
            <ArrowsClockwise size={16} />
            {rotating ? "Issuing..." : "Rotate Login Credential"}
          </Button>
        </div>
        {rotatedMsg && (
          <p
            style={{
              color: "var(--forest, #2e7d32)",
              fontSize: "12px",
              marginTop: "8px",
            }}
          >
            {rotatedMsg}
          </p>
        )}
        {deliveryPreview.data?.messages &&
          deliveryPreview.data.messages.length > 0 && (
            <div
              style={{
                marginTop: "16px",
                padding: "12px",
                background: "var(--surface-subtle)",
                borderRadius: "8px",
                border: "1px solid var(--line)",
              }}
            >
              <h4
                style={{
                  margin: "0 0 8px",
                  fontSize: "13px",
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <Key size={16} /> Onboarding Delivery Tray (Latest Credentials)
              </h4>
              <div
                style={{ display: "flex", flexDirection: "column", gap: "8px" }}
              >
                {deliveryPreview.data.messages.map(
                  (msg: EmployeeDeliveryMessage, i: number) => (
                    <div
                      key={i}
                      style={{
                        fontSize: "12px",
                        padding: "8px",
                        background: "var(--surface)",
                        borderRadius: "6px",
                        border: "1px solid var(--line)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          marginBottom: "4px",
                        }}
                      >
                        <strong>
                          {msg.kind === "first_login_credential"
                            ? "Initial Temporary Password"
                            : msg.kind === "password_reset"
                              ? "Password Reset Link (15 min)"
                              : "Credential Update"}
                        </strong>
                        <span
                          style={{ color: "var(--muted)", fontSize: "11px" }}
                        >
                          Expires:{" "}
                          {new Date(msg.expiresAt).toLocaleTimeString()}
                        </span>
                      </div>
                      {msg.temporaryPassword && (
                        <p style={{ margin: "2px 0" }}>
                          Temporary Password:{" "}
                          <code
                            style={{
                              background: "var(--surface-subtle)",
                              padding: "2px 6px",
                              borderRadius: "4px",
                              fontWeight: "bold",
                            }}
                          >
                            {msg.temporaryPassword}
                          </code>
                        </p>
                      )}
                      {msg.resetUrl && (
                        <p style={{ margin: "2px 0", wordBreak: "break-all" }}>
                          Reset Link:{" "}
                          <a
                            href={msg.resetUrl}
                            style={{
                              color: "var(--brand)",
                              textDecoration: "underline",
                              fontWeight: 500,
                            }}
                          >
                            {msg.resetUrl}
                          </a>
                        </p>
                      )}
                      {msg.officialEmail && (
                        <p style={{ margin: "2px 0", color: "var(--muted)" }}>
                          Login Email: {msg.officialEmail}
                        </p>
                      )}
                    </div>
                  ),
                )}
              </div>
            </div>
          )}
      </section>
    );
  }

  if (candidate.state !== "approved") {
    return null;
  }

  if (dossier.isLoading) {
    return (
      <section className="intake-section activation-card">
        <LoadingState />
      </section>
    );
  }

  if (dossier.isError) {
    return (
      <section className="intake-section activation-card">
        <ErrorState
          message={
            dossier.error?.message || "Failed to load activation dossier"
          }
        />
      </section>
    );
  }

  const eligible = dossier.data?.eligible ?? false;
  const blockers = dossier.data?.blockers ?? [];

  return (
    <>
      <section
        className={`intake-section activation-card ${eligible ? "ready" : "blocked"}`}
      >
        <div className="activation-header">
          <div className="activation-badge-row">
            <StatusBadge
              color={eligible ? "success" : "warning"}
              size="sm"
              type="pill-color"
            >
              {eligible ? <ShieldCheck size={14} /> : <LockKey size={14} />}
              {eligible ? "Eligible for Activation" : "Activation Blocked"}
            </StatusBadge>
          </div>
          <h3>{eligible ? text.readyTitle : text.blockedTitle}</h3>
          <p>{eligible ? text.readyDescription : text.blockedDescription}</p>

          {!eligible && blockers.length > 0 && (
            <ul className="activation-blockers-list">
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
        </div>

        {eligible && (
          <div className="activation-actions">
            <Button variant="primary" onPress={() => setModalOpen(true)}>
              <UserPlus size={16} />
              {text.activateCTA}
            </Button>
          </div>
        )}
      </section>

      {modalOpen && dossier.data && (
        <ActivateEmployeeModal
          candidate={candidate}
          dossier={dossier.data}
          csrf={csrf}
          result={result}
          onClose={() => {
            setModalOpen(false);
            setResult(null);
          }}
          onSuccess={(res) => {
            setResult(res);
            onSaved();
          }}
        />
      )}
    </>
  );
}

function ActivateEmployeeModal({
  candidate,
  dossier,
  csrf,
  result,
  onClose,
  onSuccess,
}: {
  candidate: Candidate;
  dossier: ReturnType<typeof candidateActivationDossierSchema.parse>;
  csrf: string;
  result: CandidateActivationResult | null;
  onClose: () => void;
  onSuccess: (res: CandidateActivationResult) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = dossier.preview;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const reason = String(data.get("reason") ?? "").trim();
    const officialEmail = String(data.get("officialEmail") ?? "").trim();
    const joinedOn = String(data.get("joinedOn") ?? "").trim();
    const shiftTemplateId =
      String(data.get("shiftTemplateId") ?? "").trim() || undefined;

    if (!officialEmail.toLowerCase().endsWith("@anvi.co")) {
      setError(text.errors.invalidDomain);
      return;
    }

    if (reason.length < 10) {
      setError(text.errors.minReason);
      return;
    }

    setBusy(true);
    setError("");

    try {
      const res = await api(
        `/candidates/${candidate.id}/activate`,
        candidateActivationResultSchema,
        {
          method: "POST",
          headers: { "X-CSRF-Token": csrf },
          body: JSON.stringify({
            caseVersion: candidate.version,
            officialEmail,
            joinedOn,
            shiftTemplateId,
            reason,
          }),
        },
      );
      onSuccess(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : text.errors.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogPanel
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={result ? text.dialog.successTitle : text.dialog.title}
      className="activation-modal"
    >
      {result ? (
        <div className="activation-success-view">
          <div className="success-icon-badge">
            <CheckCircle size={40} className="text-emerald-500" />
          </div>
          <h4>{candidate.name} is now an Active Employee!</h4>
          <dl className="activation-result-stats">
            <div>
              <dt>{text.dialog.issuedCode}</dt>
              <dd className="font-mono text-lg font-bold text-brand-600">
                {result.employeeCode}
              </dd>
            </div>
            <div>
              <dt>{text.dialog.transferredDocs}</dt>
              <dd className="font-semibold">
                {result.transferredDocumentsCount} files verified & transferred
              </dd>
            </div>
            {result.emailDelivery && (
              <div>
                <dt>Welcome Email Delivery</dt>
                <dd className="font-semibold">
                  {result.emailDelivery.status === "sent"
                    ? "Sent via Microsoft Graph"
                    : result.emailDelivery.status === "failed"
                      ? `Delivery failed (${result.emailDelivery.errorCode ?? "EMAIL_ERROR"}) — employee is active; use Rotate Login Credential to resend.`
                      : "Stored in local delivery preview"}
                </dd>
              </div>
            )}
          </dl>
          <div className="intake-actions">
            <Button variant="primary" onPress={onClose}>
              {text.dialog.done}
            </Button>
          </div>
        </div>
      ) : (
        <form className="intake-form" onSubmit={(e) => void submit(e)}>
          <p>{text.dialog.intro}</p>

          <div className="intake-form-grid">
            <Input
              label="Candidate Reference"
              name="candidateCode"
              defaultValue={candidate.code}
              isDisabled
            />
            <Input
              label={text.dialog.candidateName}
              name="candidateName"
              defaultValue={candidate.name}
              isDisabled
            />
            <Input
              label={text.dialog.officialEmail}
              name="officialEmail"
              type="email"
              isRequired
              hideRequiredIndicator
              defaultValue={preview.suggestedEmail}
              placeholder={text.dialog.emailPlaceholder}
            />
            <Input
              label={text.dialog.joiningDate}
              name="joinedOn"
              type="date"
              isRequired
              hideRequiredIndicator
              defaultValue={preview.joinedOn}
            />
            {preview.shiftTemplates.length > 0 && (
              <Select
                label={text.dialog.shiftTemplate}
                name="shiftTemplateId"
                placeholder={text.dialog.noShift}
              >
                {preview.shiftTemplates.map((tmpl) => (
                  <Select.Item
                    key={tmpl.id}
                    id={tmpl.id}
                    label={`${tmpl.code} — ${tmpl.name}`}
                  />
                ))}
              </Select>
            )}
          </div>

          <TextArea
            label={text.dialog.auditReason}
            name="reason"
            isRequired
            hideRequiredIndicator
            minLength={10}
            maxLength={300}
            rows={3}
            placeholder={text.dialog.auditReasonPlaceholder}
          />

          {error && (
            <p role="alert" className="inline-error">
              {error}
            </p>
          )}

          <div className="intake-actions">
            <Button variant="secondary" onPress={onClose} isDisabled={busy}>
              {text.dialog.cancel}
            </Button>
            <Button type="submit" isDisabled={busy}>
              {busy ? text.dialog.activating : text.dialog.confirm}
            </Button>
          </div>
        </form>
      )}
    </DialogPanel>
  );
}
