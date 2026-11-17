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
import {
  candidateActivationDossierSchema,
  candidateActivationResultSchema,
  type Candidate,
  type CandidateActivationResult,
} from "@anvi/contracts";
import { api } from "../lib/api";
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
        <div className="activation-actions">
          <Link to="/people" className="no-underline">
            <Button variant="secondary">
              {text.viewDirectory}
              <ArrowRight size={16} />
            </Button>
          </Link>
        </div>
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
