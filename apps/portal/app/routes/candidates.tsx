import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "@phosphor-icons/react/dist/csr/UserPlus";
import { MagnifyingGlass } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { ArrowUpRight } from "@phosphor-icons/react/dist/csr/ArrowUpRight";
import { PaperPlaneTilt } from "@phosphor-icons/react/dist/csr/PaperPlaneTilt";
import { ShieldCheck } from "@phosphor-icons/react/dist/csr/ShieldCheck";
import {
  Button,
  CollectionView,
  DialogPanel,
  EmptyBlock,
  ErrorState,
  LoadingState,
  PageHeader,
  StatCard,
  StatusBadge,
  Input,
  Select,
  TextArea,
} from "@anvi/ui";
import { CheckCircle } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { ClipboardText } from "@phosphor-icons/react/dist/csr/ClipboardText";
import { Users } from "@phosphor-icons/react/dist/csr/Users";
import { WarningCircle } from "@phosphor-icons/react/dist/csr/WarningCircle";
import {
  candidateListSchema,
  candidateOptionsSchema,
  candidateDetailSchema,
  candidateSchema,
  candidateCreateSchema,
  candidateDeliverySchema,
  type Candidate,
} from "@anvi/contracts";
import { api } from "../lib/api";
import { useWorkspace } from "./workspace";
import { usePreferences } from "../lib/preferences";
import "./onboarding.css";
import {
  ActivationReadiness,
  OnboardingChecklist,
  SubmissionComparison,
} from "../components/onboarding-checklist";
import { LocalReadinessReview } from "../components/local-readiness-review";
import { CandidateDocumentReview } from "../components/candidate-documents";
import { EmployeeActivation } from "../components/employee-activation";
import { candidatesCopy as text } from "../lib/copy/onboarding";
const labels: Record<Candidate["state"], string> = text.states;
const stateColor = (state: Candidate["state"]) =>
  state === "approved"
    ? "success"
    : state === "submitted"
      ? "brand"
      : state === "changes_requested"
        ? "warning"
        : state === "cancelled" || state === "rejected"
          ? "error"
          : "gray";
export default function Candidates() {
  const { me } = useWorkspace();
  return me.permissions.includes("onboarding.manage") ? (
    <Intake />
  ) : (
    <ErrorState message={text.denied} />
  );
}
function Intake() {
  const { me } = useWorkspace(),
    client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { reduceMotion } = usePreferences();
  const [creating, setCreating] = useState(false),
    [error, setError] = useState("");
  const q = params.get("q") ?? "",
    selected = params.get("case") ?? "";
  const list = useQuery({
    queryKey: ["candidates", q],
    queryFn: ({ signal }) =>
      api(`/candidates?q=${encodeURIComponent(q)}`, candidateListSchema, {
        signal,
      }),
  });
  const detail = useQuery({
    queryKey: ["candidate", selected],
    enabled: Boolean(selected),
    queryFn: ({ signal }) =>
      api(`/candidates/${selected}`, candidateDetailSchema, { signal }),
  });
  const count = (state: Candidate["state"]) =>
    list.data?.items.filter((c) => c.state === state).length ?? 0;
  async function refresh(id?: string) {
    await client.invalidateQueries({ queryKey: ["candidates"] });
    await client.invalidateQueries({ queryKey: ["candidate"] });
    if (id) {
      const next = new URLSearchParams(params);
      next.set("case", id);
      setParams(next);
    }
  }
  return (
    <div className="page-enter intake-page">
      <PageHeader
        eyebrow={text.eyebrow}
        title={text.heading}
        description={text.intro}
        actions={
          <Button onPress={() => setCreating(true)}>
            <UserPlus size={19} />
            {text.newIntake}
          </Button>
        }
      ></PageHeader>
      <div className="intake-stats">
        <StatCard
          label={text.stats.total}
          value={list.data?.items.length ?? 0}
          hint={text.stats.totalHint}
          icon={Users}
          animate={!reduceMotion}
        />
        <StatCard
          label={text.stats.review}
          value={count("submitted")}
          hint={text.stats.reviewHint}
          icon={ClipboardText}
          animate={!reduceMotion}
        />
        <StatCard
          label={text.stats.changes}
          value={count("changes_requested")}
          hint={text.stats.changesHint}
          icon={WarningCircle}
          animate={!reduceMotion}
        />
        <StatCard
          label={text.stats.approved}
          value={count("approved")}
          hint={text.stats.approvedHint}
          icon={CheckCircle}
          animate={!reduceMotion}
        />
      </div>
      <div className="intake-notice">
        <ShieldCheck size={22} />
        <p>
          <strong>{text.noticeTitle}</strong>
          {text.noticeBody}
        </p>
      </div>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <div className="intake-layout">
        <section className="panel intake-ledger">
          <div className="panel-heading">
            <div>
              <h2>{text.ledgerTitle}</h2>
              <p>{text.ledgerSubtitle}</p>
            </div>
            <StatusBadge color="gray" size="sm" type="pill-color">
              {text.shown(list.data?.items.length ?? "…")}
            </StatusBadge>
          </div>
          <Input
            aria-label={text.searchLabel}
            placeholder={text.searchPlaceholder}
            maxLength={80}
            icon={MagnifyingGlass}
            value={q}
            onChange={(value) => {
              const next = new URLSearchParams(params);
              next.set("q", value);
              setParams(next, { replace: true });
            }}
            className="intake-search"
          />
          {list.error ? (
            <ErrorState
              message={list.error.message}
              onRetry={() => void list.refetch()}
            />
          ) : !list.data ? (
            <LoadingState />
          ) : !list.data.items.length ? (
            <EmptyBlock
              icon={UserPlus}
              title={text.emptyTitle}
              description={text.emptyBody}
            />
          ) : (
            <CollectionView
              id="candidates-intake"
              label={text.ledgerTitle}
              noun="candidates"
              items={list.data.items}
              getKey={(c) => c.id}
              views={["cards"]}
              cardClassName="!p-0 !shadow-none !ring-0"
              columns={[]}
              onOpen={(c) => {
                const next = new URLSearchParams(params);
                next.set("case", c.id);
                setParams(next);
              }}
              renderCard={(c) => (
                <button
                  className={`intake-row ${selected === c.id ? "selected" : ""}`}
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    next.set("case", c.id);
                    setParams(next);
                  }}
                >
                  <span className="intake-initial">
                    {c.name
                      .split(" ")
                      .map((n) => n[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                  <span>
                    <strong>{c.name}</strong>
                    <small>
                      <span className="font-mono font-semibold text-brand-600">
                        {c.code}
                      </span>
                      {" · "}
                      {c.title}
                      {" · "}
                      {c.mobile}
                    </small>
                    <span className="intake-row-state">{labels[c.state]}</span>
                  </span>
                  <ArrowUpRight size={18} />
                </button>
              )}
            />
          )}
        </section>
        <section className="panel intake-detail">
          {!selected ? (
            <div className="state-card">
              <PaperPlaneTilt size={36} />
              <h2>{text.noSelectionTitle}</h2>
              <p>{text.noSelectionBody}</p>
            </div>
          ) : detail.error ? (
            <ErrorState
              message={detail.error.message}
              onRetry={() => void detail.refetch()}
            />
          ) : !detail.data ? (
            <LoadingState />
          ) : (
            <CaseReview
              key={selected}
              value={detail.data}
              onSaved={() => void refresh()}
              onError={setError}
            />
          )}
        </section>
      </div>
      {creating && (
        <CreateIntake
          onClose={() => setCreating(false)}
          onCreated={(c) => {
            setCreating(false);
            void refresh(c.id);
          }}
          csrf={me.csrfToken}
        />
      )}
    </div>
  );
}
function CreateIntake({
  onClose,
  onCreated,
  csrf,
}: {
  onClose: () => void;
  onCreated: (c: Candidate) => void;
  csrf: string;
}) {
  const options = useQuery({
    queryKey: ["candidate-options"],
    queryFn: ({ signal }) =>
      api("/candidates/options", candidateOptionsSchema, { signal }),
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget));
    const parsed = candidateCreateSchema.safeParse(input);
    if (!parsed.success) {
      setError(text.create.reviewFields);
      return;
    }
    setBusy(true);
    setError("");
    try {
      onCreated(
        await api("/candidates", candidateSchema, {
          method: "POST",
          headers: { "X-CSRF-Token": csrf },
          body: JSON.stringify(parsed.data),
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : text.create.failed);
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
      title={text.create.title}
      className="intake-create"
    >
      <form className="intake-form" onSubmit={(e) => void submit(e)}>
        <p>{text.create.intro}</p>
        <Input
          label={text.create.fullName}
          name="name"
          isRequired
          hideRequiredIndicator
          minLength={2}
          maxLength={120}
        />
        <Input
          label="Mobile number"
          name="mobile"
          type="tel"
          isRequired
          hideRequiredIndicator
          placeholder="+91 98765 43210"
        />
        <Input
          label={text.create.email}
          name="email"
          type="email"
          isRequired
          hideRequiredIndicator
          placeholder={text.create.emailPlaceholder}
        />
        <Input
          label={text.create.role}
          name="title"
          isRequired
          hideRequiredIndicator
          minLength={2}
          maxLength={80}
        />
        <Input
          label={text.create.joiningDate}
          name="joinedOn"
          type="date"
          isRequired
          hideRequiredIndicator
        />
        {options.error ? (
          <ErrorState message={options.error.message} />
        ) : !options.data ? (
          <LoadingState />
        ) : (
          <div className="intake-form-grid">
            {[
              {
                name: "departmentId",
                label: text.create.department,
                items: options.data.departments,
              },
              {
                name: "locationId",
                label: text.create.location,
                items: options.data.locations,
              },
              {
                name: "managerId",
                label: text.create.manager,
                items: options.data.managers,
              },
            ].map((field) => (
              <Select
                key={field.name}
                label={field.label}
                name={field.name}
                isRequired
                placeholder={text.create.select}
              >
                {field.items.map((o) => (
                  <Select.Item key={o.id} id={o.id} label={o.name} />
                ))}
              </Select>
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="inline-error">
            {error}
          </p>
        )}
        <div className="intake-actions">
          <Button variant="secondary" onPress={onClose} isDisabled={busy}>
            {text.create.cancel}
          </Button>
          <Button type="submit" isDisabled={busy || !options.data}>
            {busy ? text.create.creating : text.create.submit}
          </Button>
        </div>
      </form>
    </DialogPanel>
  );
}
type Detail = ReturnType<typeof candidateDetailSchema.parse>;
function CaseReview({
  value,
  onSaved,
  onError,
}: {
  value: Detail;
  onSaved: () => void;
  onError: (s: string) => void;
}) {
  const { me } = useWorkspace();
  const c = value.candidate;
  const [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [delivery, setDelivery] = useState<ReturnType<
      typeof candidateDeliverySchema.parse
    > | null>(null),
    [deliveryOpen, setDeliveryOpen] = useState(false);
  async function action(
    kind: "invitation" | "revoke" | "review",
    decision?: string,
  ) {
    if (reason.trim().length < 10) {
      onError(text.review.reasonTooShort);
      return;
    }
    setBusy(true);
    onError("");
    try {
      await api(`/candidates/${c.id}/${kind}`, candidateSchema, {
        method: "POST",
        headers: { "X-CSRF-Token": me.csrfToken },
        body: JSON.stringify({
          version: c.version,
          reason,
          ...(decision ? { decision } : {}),
        }),
      });
      setReason("");
      onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : text.review.updateFailed);
    } finally {
      setBusy(false);
    }
  }
  async function preview() {
    setBusy(true);
    try {
      setDelivery(
        await api(
          `/candidates/${c.id}/delivery-preview`,
          candidateDeliverySchema,
        ),
      );
      setDeliveryOpen(true);
    } catch (err) {
      onError(
        err instanceof Error ? err.message : text.review.previewUnavailable,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="intake-detail-header">
        <p className="eyebrow">{text.review.eyebrow}</p>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2>{c.name}</h2>
          <span
            style={{
              fontFamily: "monospace",
              fontSize: "12px",
              fontWeight: "700",
              color: "#0e7090",
              background: "#ecfeff",
              border: "1px solid #a5f3fc",
              borderRadius: "9999px",
              padding: "2px 8px",
            }}
          >
            {c.code}
          </span>
        </div>
        <p>{c.title}</p>
        <StatusBadge color={stateColor(c.state)} size="sm" type="pill-color">
          {labels[c.state]}
        </StatusBadge>
      </div>
      <dl className="intake-facts">
        <div>
          <dt>Candidate Ref</dt>
          <dd
            style={{
              fontFamily: "monospace",
              fontWeight: "700",
              color: "#0e7090",
            }}
          >
            {c.code}
          </dd>
        </div>
        <div>
          <dt>{text.review.nominatedAddress}</dt>
          <dd>{c.email}</dd>
        </div>
        <div>
          <dt>Mobile Number</dt>
          <dd>{c.mobile}</dd>
        </div>
        <div>
          <dt>{text.review.assignment}</dt>
          <dd>
            {c.department} · {c.location}
          </dd>
        </div>
        <div>
          <dt>{text.review.manager}</dt>
          <dd>{c.manager}</dd>
        </div>
        <div>
          <dt>{text.review.joiningDate}</dt>
          <dd>{c.joinedOn}</dd>
        </div>
      </dl>
      <div className="intake-submission">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "12px",
          }}
        >
          <h3 style={{ margin: 0 }}>
            {["submitted", "approved"].includes(c.state)
              ? text.review.submittedForm
              : text.review.savedDraft}
          </h3>
          <span style={{ fontSize: "12px", color: "var(--muted)" }}>
            Version {c.version}
          </span>
        </div>

        {/* Section 1: Personal & ID */}
        <details
          open
          style={{
            marginBottom: "12px",
            border: "1px solid var(--line)",
            borderRadius: "8px",
            padding: "10px 14px",
            background: "var(--surface)",
          }}
        >
          <summary
            style={{ fontWeight: 600, cursor: "pointer", color: "var(--ink)" }}
          >
            1. Personal & Documentation Details
          </summary>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "10px",
              marginTop: "10px",
              fontSize: "13px",
            }}
          >
            <div>
              <strong>Preferred Name:</strong>{" "}
              {c.draft.preferredName || "Not supplied"}
            </div>
            <div>
              <strong>Aadhaar Full Name:</strong>{" "}
              {c.draft.fullNameAsPerAadhaar || "Not supplied"}
            </div>
            <div>
              <strong>DOB (SSC):</strong>{" "}
              {c.draft.dobAsPerSsc || "Not supplied"}
            </div>
            <div>
              <strong>DOB (If Different):</strong>{" "}
              {c.draft.dobIfDifferent || "N/A"}
            </div>
            <div>
              <strong>Gender:</strong>{" "}
              {c.draft.gender ? c.draft.gender.toUpperCase() : "Not supplied"}
            </div>
            <div>
              <strong>Blood Group:</strong>{" "}
              {c.draft.bloodGroup || "Not supplied"}
            </div>
          </div>
          <div style={{ marginTop: "10px", fontSize: "13px" }}>
            <strong>Introduction:</strong>
            <p className="intake-introduction" style={{ marginTop: "4px" }}>
              {c.draft.introduction || text.review.noIntroduction}
            </p>
          </div>
        </details>

        {/* Section 2: Contact & Emergency */}
        <details
          style={{
            marginBottom: "12px",
            border: "1px solid var(--line)",
            borderRadius: "8px",
            padding: "10px 14px",
            background: "var(--surface)",
          }}
        >
          <summary
            style={{ fontWeight: 600, cursor: "pointer", color: "var(--ink)" }}
          >
            2. Contact, Family & Emergency
          </summary>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "10px",
              marginTop: "10px",
              fontSize: "13px",
            }}
          >
            <div>
              <strong>Mobile:</strong> {c.draft.mobile || c.mobile}
            </div>
            <div>
              <strong>Personal Email:</strong> {c.draft.emailId || c.email}
            </div>
            <div>
              <strong>Home Phone:</strong> {c.draft.homeNumber || "N/A"}
            </div>
            <div>
              <strong>Work Phone:</strong> {c.draft.workNumber || "N/A"}
            </div>
            <div>
              <strong>Present Address:</strong>{" "}
              {c.draft.addressPresent || "Not supplied"}
            </div>
            <div>
              <strong>Permanent Address:</strong>{" "}
              {c.draft.addressPermanent || "Not supplied"}
            </div>
            <div>
              <strong>Father:</strong>{" "}
              {c.draft.fatherName
                ? `${c.draft.fatherName} (${c.draft.fatherProfession || "N/A"})`
                : "Not supplied"}
            </div>
            <div>
              <strong>Mother:</strong>{" "}
              {c.draft.motherName
                ? `${c.draft.motherName} (${c.draft.motherProfession || "N/A"})`
                : "Not supplied"}
            </div>
            <div>
              <strong>Marital Status:</strong>{" "}
              {c.draft.maritalStatus || "Not supplied"}
            </div>
            <div>
              <strong>Anniversary (DOA):</strong>{" "}
              {c.draft.dateOfAnniversary || "N/A"}
            </div>
            {c.draft.spouseName && (
              <div>
                <strong>Spouse:</strong> {c.draft.spouseName} (
                {c.draft.spouseProfession || "N/A"}, DOB:{" "}
                {c.draft.spouseDob || "N/A"})
              </div>
            )}
            {c.draft.firstChildName && (
              <div>
                <strong>1st Child:</strong> {c.draft.firstChildName} (DOB:{" "}
                {c.draft.firstChildDob || "N/A"})
              </div>
            )}
            {c.draft.secondChildName && (
              <div>
                <strong>2nd Child:</strong> {c.draft.secondChildName} (DOB:{" "}
                {c.draft.secondChildDob || "N/A"})
              </div>
            )}
          </div>
        </details>

        {/* Section 3: Educational Details */}
        <details
          style={{
            marginBottom: "12px",
            border: "1px solid var(--line)",
            borderRadius: "8px",
            padding: "10px 14px",
            background: "var(--surface)",
          }}
        >
          <summary
            style={{ fontWeight: 600, cursor: "pointer", color: "var(--ink)" }}
          >
            3. Educational Qualifications
          </summary>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: "10px",
              marginTop: "10px",
              fontSize: "13px",
            }}
          >
            <div>
              <strong>Matric / 10th:</strong>{" "}
              {c.draft.matric10th
                ? `${c.draft.matric10th} (${c.draft.matricYearOfPassing || "Year N/A"})`
                : "Not supplied"}
            </div>
            <div>
              <strong>Intermediate / 12th:</strong>{" "}
              {c.draft.intermediate12th
                ? `${c.draft.intermediate12th} (${c.draft.intermediateYearOfPassing || "Year N/A"})`
                : "Not supplied"}
            </div>
            <div>
              <strong>Diploma:</strong>{" "}
              {c.draft.diploma
                ? `${c.draft.diploma} (${c.draft.diplomaYearOfPassing || "Year N/A"})`
                : "N/A"}
            </div>
            <div>
              <strong>Graduation:</strong>{" "}
              {c.draft.graduation
                ? `${c.draft.graduation} (${c.draft.graduationYearOfPassing || "Year N/A"})`
                : "Not supplied"}
            </div>
            <div>
              <strong>Post Graduation:</strong>{" "}
              {c.draft.postGraduation
                ? `${c.draft.postGraduation} (${c.draft.postGraduationYearOfPassing || "Year N/A"})`
                : "N/A"}
            </div>
          </div>
        </details>

        {/* Section 4: Previous Employment */}
        <details
          style={{
            marginBottom: "12px",
            border: "1px solid var(--line)",
            borderRadius: "8px",
            padding: "10px 14px",
            background: "var(--surface)",
          }}
        >
          <summary
            style={{ fontWeight: 600, cursor: "pointer", color: "var(--ink)" }}
          >
            4. Previous Employment History
          </summary>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "10px",
              marginTop: "10px",
              fontSize: "13px",
            }}
          >
            <div>
              <strong>Total Experience:</strong>{" "}
              {c.draft.totalExp || "Not supplied"}
            </div>
            <div>
              <strong>Previous Org:</strong>{" "}
              {c.draft.previousOrganisationName || "Not supplied"}
            </div>
            <div>
              <strong>Period:</strong>{" "}
              {c.draft.employmentPeriod || "Not supplied"}
            </div>
            <div>
              <strong>Current Role:</strong>{" "}
              {c.draft.designationCurrent || "Not supplied"}
            </div>
            <div>
              <strong>Initial Role:</strong>{" "}
              {c.draft.initialDesignation || "Not supplied"}
            </div>
            <div>
              <strong>Last Role:</strong>{" "}
              {c.draft.lastDesignation || "Not supplied"}
            </div>
            <div>
              <strong>Previous Role:</strong>{" "}
              {c.draft.designationPrevious || "N/A"}
            </div>
            <div>
              <strong>Earlier Role:</strong>{" "}
              {c.draft.designationBeforePrevious || "N/A"}
            </div>
          </div>
        </details>

        {/* Section 5: Banking & Statutory */}
        <details
          style={{
            marginBottom: "12px",
            border: "1px solid var(--line)",
            borderRadius: "8px",
            padding: "10px 14px",
            background: "var(--surface)",
          }}
        >
          <summary
            style={{ fontWeight: 600, cursor: "pointer", color: "var(--ink)" }}
          >
            5. Banking & Statutory Compliance
          </summary>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "10px",
              marginTop: "10px",
              fontSize: "13px",
            }}
          >
            <div>
              <strong>Bank Name:</strong> {c.draft.bankName || "Not supplied"}
            </div>
            <div>
              <strong>Account #:</strong>{" "}
              {c.draft.bankAccountNumber || "Not supplied"}
            </div>
            <div>
              <strong>IFSC Code:</strong>{" "}
              {c.draft.bankIfscCode || "Not supplied"}
            </div>
            <div>
              <strong>Branch:</strong> {c.draft.bankBranch || "Not supplied"}
            </div>
            <div>
              <strong>Account Type:</strong>{" "}
              {c.draft.bankAccountType
                ? c.draft.bankAccountType.toUpperCase()
                : "Not supplied"}
            </div>
            <div>
              <strong>Aadhaar #:</strong>{" "}
              {c.draft.aadharNumber
                ? `••••••••${c.draft.aadharNumber.slice(-4)}`
                : "Not supplied"}
            </div>
            <div>
              <strong>PAN #:</strong> {c.draft.panNumber || "Not supplied"}
            </div>
            <div>
              <strong>ESIC #:</strong> {c.draft.esicNumber || "N/A"}
            </div>
            <div>
              <strong>UAN #:</strong> {c.draft.uanNumber || "N/A"}
            </div>
            <div>
              <strong>Passport #:</strong> {c.draft.passportNumber || "N/A"}
            </div>
          </div>
        </details>

        {/* Section 6: Talent & Company Terms */}
        <details
          style={{
            marginBottom: "12px",
            border: "1px solid var(--line)",
            borderRadius: "8px",
            padding: "10px 14px",
            background: "var(--surface)",
          }}
        >
          <summary
            style={{ fontWeight: 600, cursor: "pointer", color: "var(--ink)" }}
          >
            6. Talent & Company Records
          </summary>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "10px",
              marginTop: "10px",
              fontSize: "13px",
            }}
          >
            <div>
              <strong>Skills:</strong> {c.draft.skills || "Not supplied"}
            </div>
            <div>
              <strong>Hobbies / Interests:</strong> {c.draft.hobbies || "N/A"} /{" "}
              {c.draft.interests || "N/A"}
            </div>
            <div>
              <strong>Sports:</strong> {c.draft.sports || "N/A"}
            </div>
            <div>
              <strong>Achievements:</strong> {c.draft.achievements || "N/A"}
            </div>
            <div>
              <strong>Probation Period:</strong>{" "}
              {c.draft.probationPeriod || "Standard (3-6 Months)"}
            </div>
            <div>
              <strong>Confirmation Date:</strong>{" "}
              {c.draft.dateOfConfirmation || "Scheduled post-probation"}
            </div>
            <div>
              <strong>NDA Status:</strong> {c.draft.ndaStatus || "Pending"}
            </div>
            <div>
              <strong>Client Name:</strong>{" "}
              {c.draft.clientName || "Internal HRMS"}
            </div>
            <div>
              <strong>Category:</strong>{" "}
              {c.draft.employmentCategory || "Full-Time"}
            </div>
          </div>
        </details>

        {c.reviewNote && (
          <p className="intake-feedback">
            {text.review.latestReview(c.reviewNote)}
          </p>
        )}
      </div>
      <SubmissionComparison value={value} />
      <CandidateDocumentReview
        value={value}
        csrf={me.csrfToken}
        onSaved={onSaved}
      />
      <ActivationReadiness value={value} />
      <LocalReadinessReview
        value={value}
        actorId={me.actorId}
        csrf={me.csrfToken}
        onSaved={onSaved}
      />
      <EmployeeActivation candidate={c} csrf={me.csrfToken} onSaved={onSaved} />
      <OnboardingChecklist
        value={value}
        csrf={me.csrfToken}
        onSaved={onSaved}
      />
      {value.submissions.length > 0 && (
        <details className="intake-history">
          <summary>{text.review.submissions(value.submissions.length)}</summary>
          {value.submissions.map((s) => (
            <article key={s.version}>
              <strong>{text.review.version(s.version)}</strong>
              <p>{s.payload.preferredName}</p>
              <p className="intake-introduction">{s.payload.introduction}</p>
              <small>{new Date(s.submittedAt).toLocaleString("en-IN")}</small>
            </article>
          ))}
        </details>
      )}
      {c.state !== "cancelled" && (
        <div className="intake-review-actions">
          <TextArea
            label={text.review.reasonLabel}
            rows={3}
            maxLength={300}
            value={reason}
            onChange={setReason}
            placeholder={text.review.reasonPlaceholder}
          />
          <div className="intake-actions">
            <Button
              variant="secondary"
              isDisabled={busy}
              onPress={() => void action("invitation")}
            >
              {c.invitationExpiresAt
                ? text.review.rotateInvitation
                : text.review.createInvitation}
            </Button>
            <Button
              variant="secondary"
              isDisabled={busy}
              onPress={() => void preview()}
            >
              {text.review.openTray}
            </Button>
          </div>
          {c.state === "submitted" && (
            <div className="intake-actions">
              <Button
                variant="secondary"
                isDisabled={busy}
                onPress={() => void action("review", "changes_requested")}
              >
                {text.review.requestChanges}
              </Button>
              <Button
                isDisabled={busy}
                onPress={() => void action("review", "approved")}
              >
                {text.review.approve}
              </Button>
            </div>
          )}
          <Button
            variant="ghost"
            isDisabled={busy}
            onPress={() => void action("revoke")}
          >
            {text.review.cancelIntake}
          </Button>
          <small>{text.review.approvalNote}</small>
        </div>
      )}
      <DialogPanel
        open={deliveryOpen}
        onOpenChange={setDeliveryOpen}
        title={text.delivery.title}
      >
        <div className="intake-delivery">
          <StatusBadge color="warning" size="sm" type="pill-color">
            {text.delivery.badge}
          </StatusBadge>
          <p>{text.delivery.note}</p>
          {delivery?.invitationUrl && (
            <p>
              <a
                className="text-link"
                href={delivery.invitationUrl}
                target="_blank"
                rel="noreferrer"
              >
                {text.delivery.openInvitation} <ArrowUpRight size={16} />
              </a>
            </p>
          )}
          {delivery?.code && (
            <p className="intake-code">
              {text.delivery.verificationCode} <strong>{delivery.code}</strong>
            </p>
          )}
          {!delivery?.code && !delivery?.invitationUrl && (
            <p>{text.delivery.none}</p>
          )}
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() => void preview()}
          >
            {text.delivery.refresh}
          </Button>
        </div>
      </DialogPanel>
    </>
  );
}
