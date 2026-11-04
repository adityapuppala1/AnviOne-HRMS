import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  Checkbox,
  DialogPanel,
  ErrorState,
  Input,
  LoadingState,
  Select,
} from "@anvi/ui";
import {
  beneficiaryEligibility,
  financeBeneficiarySchema,
  financeBeneficiaryListSchema,
  financeBeneficiaryReviewsSchema,
  financeBeneficiaryProposalSchema,
  financeBeneficiaryDecisionSchema,
  financeBeneficiaryResultSchema,
  type financeBeneficiaryProfileSchema,
} from "@anvi/contracts";
import type { z } from "zod";
import { api, mutate } from "../lib/api";
import { useWorkspace } from "./workspace";
import { beneficiaryCopy as text } from "../lib/copy/finance-beneficiaries";
import { BeneficiaryEvidence } from "./finance-evidence";
type Profile = z.infer<typeof financeBeneficiaryProfileSchema>;
type Party = z.infer<typeof financeBeneficiarySchema>;
export function Beneficiaries({
  entityId,
  canManage,
  actions,
}: {
  entityId: string;
  canManage: boolean;
  actions: string[];
}) {
  const { me } = useWorkspace(),
    client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = params.get("beneficiary");
  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  useEffect(() => {
    const timer = setInterval(
      () => setAsOf(new Date().toISOString().slice(0, 10)),
      60000,
    );
    return () => clearInterval(timer);
  }, []);
  const [detailOpen, setDetailOpen] = useState(!!selected);
  useEffect(() => setDetailOpen(!!selected), [selected]);
  const [page, setPage] = useState(1),
    [reviewPage, setReviewPage] = useState(1),
    [editing, setEditing] = useState<Party | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const prefix = ["finance", me.actorId, me.role, entityId, "beneficiaries"],
    base = `/finance/entities/${entityId}`;
  const list = useQuery({
    queryKey: [...prefix, "list", page],
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(
        `${base}/beneficiaries?page=${page}&limit=10`,
        financeBeneficiaryListSchema,
        { signal },
      ),
  });
  const reviews = useQuery({
    queryKey: [...prefix, "reviews", reviewPage, selected],
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(
        `${base}/beneficiary-proposals?page=${reviewPage}&limit=10${selected ? `&beneficiaryId=${encodeURIComponent(selected)}` : ""}`,
        financeBeneficiaryReviewsSchema,
        { signal },
      ),
  });
  const detail = useQuery({
    queryKey: [...prefix, "detail", selected],
    enabled: !!selected,
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(
        `${base}/beneficiaries/${encodeURIComponent(selected ?? "")}`,
        financeBeneficiarySchema,
        { signal },
      ),
  });
  function select(id: string | null) {
    const next = new URLSearchParams(params);
    next.set("entity", entityId);
    setDetailOpen(!!id);
    if (id) next.set("beneficiary", id);
    else next.delete("beneficiary");
    setParams(next);
    setReviewPage(1);
  }
  async function send(path: string, body: unknown, decision = false) {
    if (busy) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      financeBeneficiaryResultSchema.parse(
        await mutate(`${base}/${path}`, me.csrfToken, body),
      );
      await client.invalidateQueries({ queryKey: prefix });
      setNotice(decision ? text.decided : text.saved);
      return true;
    } catch {
      setError(text.failed);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="finance-ledger-area"
      aria-labelledby="finance-beneficiaries-title"
    >
      <h2 id="finance-beneficiaries-title">{text.title}</h2>
      <p>{text.hint}</p>
      <p className="finance-panel">{text.limit}</p>
      {error && <ErrorState message={error} />}
      {notice && <p role="status">{notice}</p>}
      {canManage && (
        <ProfileForm
          key={editing ? `${editing.id}:${editing.version}` : "new"}
          party={editing}
          busy={busy}
          cancel={() => setEditing(null)}
          send={(body) => send("beneficiary-proposals", body)}
        />
      )}
      <section className="finance-panel" aria-label={text.register}>
        <h3>{text.register}</h3>
        <p>{text.asOf(asOf)}</p>
        {list.error ? (
          <ErrorState
            message={text.failed}
            onRetry={() => void list.refetch()}
          />
        ) : !list.data ? (
          <LoadingState />
        ) : (
          <>
            <div className="finance-review-list">
              {list.data.items.map((p) => (
                <article className="finance-review-card" key={p.id}>
                  <h4>{p.profile.displayName}</h4>
                  <p>{text.summary(text.types[p.profile.type], p.version)}</p>
                  <Badge
                    tone={
                      beneficiaryEligibility(p.profile, asOf) === "eligible"
                        ? "green"
                        : "amber"
                    }
                  >
                    {text.eligibility[beneficiaryEligibility(p.profile, asOf)]}
                  </Badge>
                  <Button variant="secondary" onPress={() => select(p.id)}>
                    {text.inspect}
                  </Button>
                </article>
              ))}
            </div>
            {!list.data.items.length && <p>{text.empty}</p>}
            <p>{text.page(page, list.data.total)}</p>
            <Button
              variant="secondary"
              isDisabled={page === 1}
              onPress={() => setPage(page - 1)}
            >
              {text.previous}
            </Button>
            <Button
              variant="secondary"
              isDisabled={page * 10 >= list.data.total}
              onPress={() => setPage(page + 1)}
            >
              {text.next}
            </Button>
          </>
        )}
      </section>
      <section className="finance-panel" aria-label={text.reviews}>
        <h3>{selected ? text.history : text.reviews}</h3>
        {selected && (
          <Button variant="secondary" onPress={() => select(null)}>
            {text.allReviews}
          </Button>
        )}
        {reviews.error ? (
          <ErrorState
            message={text.failed}
            onRetry={() => void reviews.refetch()}
          />
        ) : !reviews.data ? (
          <LoadingState />
        ) : (
          <>
            <div className="finance-review-list">
              {reviews.data.items.map((p) => (
                <article className="finance-review-card" key={p.id}>
                  <h4>{p.profile.displayName}</h4>
                  <Badge tone={p.state === "applied" ? "green" : "amber"}>
                    {text.states[p.state]}
                  </Badge>
                  <ProfileValues profile={p.profile} asOf={asOf} />
                  <p>
                    {text.rationale}: {p.rationale}
                  </p>
                  <p>
                    {text.evidence}: {p.evidenceReference}
                  </p>
                  {p.decisionReference && (
                    <p>
                      {text.reviewEvidence}: {p.decisionReference}
                    </p>
                  )}
                  {p.state === "pending" &&
                    canManage &&
                    (p.proposedBy === me.actorId ? (
                      <p>{text.own}</p>
                    ) : (
                      <Decision
                        key={p.id}
                        busy={busy}
                        send={(approve, evidence) =>
                          send(
                            `beneficiary-proposals/${p.id}/decision`,
                            financeBeneficiaryDecisionSchema.parse({
                              approve,
                              expectedVersion: p.version,
                              evidenceReference: evidence,
                            }),
                            true,
                          )
                        }
                      />
                    ))}
                </article>
              ))}
            </div>
            {!reviews.data.items.length && <p>{text.emptyReviews}</p>}
            <p>{text.page(reviewPage, reviews.data.total)}</p>
            <Button
              variant="secondary"
              isDisabled={reviewPage === 1}
              onPress={() => setReviewPage(reviewPage - 1)}
            >
              {text.previousReviews}
            </Button>
            <Button
              variant="secondary"
              isDisabled={reviewPage * 10 >= reviews.data.total}
              onPress={() => setReviewPage(reviewPage + 1)}
            >
              {text.nextReviews}
            </Button>
          </>
        )}
      </section>
      <DialogPanel
        open={!!selected && detailOpen}
        title={text.detail}
        onOpenChange={(open) => {
          if (!open) setDetailOpen(false);
        }}
      >
        {detail.error ? (
          <ErrorState message={text.failed} />
        ) : !detail.data ? (
          <LoadingState />
        ) : (
          <>
            <h3>{detail.data.profile.displayName}</h3>
            <p>{text.version(detail.data.version)}</p>
            <ProfileValues profile={detail.data.profile} asOf={asOf} />
            <p>{text.limit}</p>
            {actions.includes("documents.read") && (
              <BeneficiaryEvidence
                key={`${detail.data.id}:${detail.data.version}`}
                entityId={entityId}
                beneficiaryId={detail.data.id}
                beneficiaryVersion={detail.data.version}
                actions={actions}
              />
            )}
            {canManage && (
              <Button
                onPress={() => {
                  setEditing(detail.data!);
                  select(null);
                }}
              >
                {text.change}
              </Button>
            )}
          </>
        )}
      </DialogPanel>
    </section>
  );
}
function ProfileValues({ profile, asOf }: { profile: Profile; asOf: string }) {
  return (
    <dl className="finance-profile-values">
      <dt>{text.asOf(asOf)}</dt>
      <dd>{text.eligibility[beneficiaryEligibility(profile, asOf)]}</dd>
      <dt>{text.type}</dt>
      <dd>{text.types[profile.type]}</dd>
      {Object.entries(text.fields).map(([key, label]) => (
        <div key={key}>
          <dt>{label}</dt>
          <dd>{String(profile[key as keyof Profile] ?? "") || text.notSet}</dd>
        </div>
      ))}
      <dt>{text.active}</dt>
      <dd>{profile.active ? text.activeState : text.inactiveState}</dd>
    </dl>
  );
}
function ProfileForm({
  party,
  busy,
  cancel,
  send,
}: {
  party: Party | null;
  busy: boolean;
  cancel: () => void;
  send: (body: unknown) => Promise<boolean>;
}) {
  const [type, setType] = useState<Profile["type"]>(
      party?.profile.type ?? "vendor",
    ),
    [active, setActive] = useState(party?.profile.active ?? true),
    [invalid, setInvalid] = useState(false);
  const request = useRef({ fingerprint: "", id: crypto.randomUUID() });
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form),
      fields = Object.fromEntries(data);
    const profile = {
      ...fields,
      type,
      active,
      validUntil: fields.validUntil || null,
    };
    delete (profile as Record<string, unknown>).rationale;
    delete (profile as Record<string, unknown>).evidenceReference;
    const content = {
      beneficiaryId: party?.id ?? null,
      expectedVersion: party?.version ?? null,
      profile,
      rationale: fields.rationale,
      evidenceReference: fields.evidenceReference,
    };
    const fingerprint = JSON.stringify(content);
    if (request.current.fingerprint !== fingerprint)
      request.current = { fingerprint, id: crypto.randomUUID() };
    const parsed = financeBeneficiaryProposalSchema.safeParse({
      ...content,
      requestId: request.current.id,
    });
    setInvalid(!parsed.success);
    if (parsed.success) await send(parsed.data);
  }
  return (
    <form
      className="finance-panel finance-master-form"
      aria-label={party ? text.change : text.prepare}
      onSubmit={(e) => void submit(e)}
    >
      <h3>{party ? text.change : text.prepare}</h3>
      {invalid && <ErrorState message={text.invalid} />}
      <Select
        label={text.type}
        selectedKey={type}
        items={Object.entries(text.types).map(([id, label]) => ({ id, label }))}
        onSelectionChange={(key) => {
          if (key) setType(String(key) as Profile["type"]);
        }}
      >
        {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
      </Select>
      {Object.entries(text.fields).map(([key, label]) => (
        <Input
          key={key}
          label={label}
          name={key}
          type={
            key === "email"
              ? "email"
              : key.startsWith("valid")
                ? "date"
                : "text"
          }
          defaultValue={String(party?.profile[key as keyof Profile] ?? "")}
          isRequired={["legalName", "displayName", "validFrom"].includes(key)}
          maxLength={
            key === "address"
              ? 1000
              : key === "paymentTerms"
                ? 300
                : key === "legalName"
                  ? 200
                  : key === "email"
                    ? 254
                    : key === "phone"
                      ? 40
                      : 120
          }
        />
      ))}
      <Checkbox label={text.active} isSelected={active} onChange={setActive} />
      <Input
        name="rationale"
        label={text.rationale}
        isRequired
        maxLength={500}
      />
      <Input
        name="evidenceReference"
        label={text.evidence}
        isRequired
        maxLength={300}
      />
      <Button type="submit" isDisabled={busy}>
        {text.submit}
      </Button>
      {party && (
        <Button variant="secondary" onPress={cancel}>
          {text.cancel}
        </Button>
      )}
    </form>
  );
}
function Decision({
  busy,
  send,
}: {
  busy: boolean;
  send: (approve: boolean, evidence: string) => Promise<boolean>;
}) {
  const [evidence, setEvidence] = useState("");
  return (
    <div className="finance-master-form">
      <Input
        label={text.reviewEvidence}
        value={evidence}
        onChange={setEvidence}
        maxLength={300}
      />
      <Button
        isDisabled={busy || evidence.trim().length < 3}
        onPress={() => void send(true, evidence)}
      >
        {text.approve}
      </Button>
      <Button
        variant="secondary"
        isDisabled={busy || evidence.trim().length < 3}
        onPress={() => void send(false, evidence)}
      >
        {text.reject}
      </Button>
    </div>
  );
}
