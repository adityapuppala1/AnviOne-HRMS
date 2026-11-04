import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  ErrorState,
  Input,
  LoadingState,
  Select,
} from "@anvi/ui";
import {
  financeEvidenceListSchema,
  financeEvidenceUploadSchema,
  financeEvidenceResultSchema,
  evidenceCondition,
} from "@anvi/contracts";
import { api, mutate } from "../lib/api";
import { useWorkspace } from "./workspace";
import { evidenceCopy as text } from "../lib/copy/finance-evidence";
export function BeneficiaryEvidence({
  entityId,
  beneficiaryId,
  beneficiaryVersion,
  actions,
}: {
  entityId: string;
  beneficiaryId: string;
  beneficiaryVersion: number;
  actions: string[];
}) {
  const { me } = useWorkspace(),
    client = useQueryClient();
  const [page, setPage] = useState(1),
    [category, setCategory] = useState("tax_identity"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  useEffect(() => {
    const timer = setInterval(
      () => setAsOf(new Date().toISOString().slice(0, 10)),
      60000,
    );
    return () => clearInterval(timer);
  }, []);
  const intent = useRef({ fingerprint: "", id: crypto.randomUUID() });
  const prefix = [
      "finance",
      me.actorId,
      me.role,
      entityId,
      "evidence",
      beneficiaryId,
    ],
    base = `/finance/entities/${entityId}`,
    listPath = `${base}/beneficiaries/${beneficiaryId}/evidence`;
  const list = useQuery({
    queryKey: [...prefix, page],
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(`${listPath}?page=${page}&limit=10`, financeEvidenceListSchema, {
        signal,
      }),
  });
  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget),
      file = form.get("file");
    setError("");
    setNotice("");
    if (!(file instanceof File) || !file.size || file.size > 5242880) {
      setError(text.invalid);
      return;
    }
    const content = {
      beneficiaryVersion,
      title: String(form.get("title") ?? ""),
      category,
      issuedOn: String(form.get("issuedOn") ?? "") || null,
      expiresOn: String(form.get("expiresOn") ?? "") || null,
    };
    setBusy(true);
    try {
      const digest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
        ),
        (b) => b.toString(16).padStart(2, "0"),
      ).join("");
      const fingerprint = JSON.stringify({
        ...content,
        fileName: file.name,
        digest,
      });
      if (intent.current.fingerprint !== fingerprint)
        intent.current = { fingerprint, id: crypto.randomUUID() };
      const parsed = financeEvidenceUploadSchema.safeParse({
        ...content,
        requestId: intent.current.id,
      });
      if (!parsed.success) {
        setError(text.invalid);
        return;
      }
      const data = new FormData();
      data.set("metadata", JSON.stringify(parsed.data));
      data.set("file", file);
      const response = await fetch(`/api/v1${listPath}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRF-Token": me.csrfToken },
        body: data,
      });
      if (!response.ok) throw new Error();
      const result = financeEvidenceResultSchema.parse(await response.json());
      await client.invalidateQueries({ queryKey: prefix });
      setNotice(result.status === "pending" ? text.uploaded : text.updated);
    } catch {
      setError(text.failed);
    } finally {
      setBusy(false);
    }
  }
  async function decide(
    id: string,
    version: number,
    decision: string,
    evidenceReference: string,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      financeEvidenceResultSchema.parse(
        await mutate(`${base}/evidence/${id}/decision`, me.csrfToken, {
          expectedVersion: version,
          decision,
          evidenceReference,
        }),
      );
      await client.invalidateQueries({ queryKey: prefix });
      setNotice(text.updated);
    } catch {
      setError(text.failed);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="finance-evidence" aria-label={text.title}>
      <h4>{text.title}</h4>
      <p>{text.hint}</p>
      <p>{text.format}</p>
      <p>{text.asOf(asOf)}</p>
      {error && <ErrorState message={error} />}
      {notice && <p role="status">{notice}</p>}
      {actions.includes("documents.upload") && (
        <form
          className="finance-master-form"
          aria-label={text.uploadForm}
          onSubmit={(e) => void upload(e)}
        >
          <Input
            name="title"
            label={text.titleLabel}
            isRequired
            minLength={2}
            maxLength={160}
          />
          <Select
            label={text.category}
            selectedKey={category}
            items={Object.entries(text.categories).map(([id, label]) => ({
              id,
              label,
            }))}
            onSelectionChange={(key) => {
              if (key) setCategory(String(key));
            }}
          >
            {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
          </Select>
          <Input label={text.issued} type="date" name="issuedOn" />
          <Input label={text.expires} type="date" name="expiresOn" />
          <label>
            {text.file}
            <input
              type="file"
              name="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            />
          </label>
          <Button type="submit" isDisabled={busy}>
            {text.upload}
          </Button>
        </form>
      )}
      {list.error ? (
        <ErrorState message={text.failed} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <>
          <div className="finance-review-list">
            {list.data.items.map((item) => {
              const condition = evidenceCondition(
                  item,
                  beneficiaryVersion,
                  asOf,
                ),
                own = item.uploadedBy === me.actorId;
              const stale =
                item.beneficiaryVersion !== beneficiaryVersion ||
                !!(item.expiresOn && item.expiresOn < asOf);
              return (
                <article className="finance-review-card" key={item.id}>
                  <h5>{item.title}</h5>
                  <Badge tone={condition === "accepted" ? "green" : "amber"}>
                    {text.states[condition]}
                  </Badge>
                  <p>{text.categories[item.category]}</p>
                  <p>{item.fileName}</p>
                  <p>{text.bytes(item.sizeBytes)}</p>
                  <p>{text.version(item.beneficiaryVersion)}</p>
                  <dl className="finance-profile-values">
                    <dt>{text.uploadedAt}</dt>
                    <dd>{item.uploadedAt}</dd>
                    <dt>{text.issued}</dt>
                    <dd>{item.issuedOn ?? text.notSupplied}</dd>
                    <dt>{text.expires}</dt>
                    <dd>{item.expiresOn ?? text.notSupplied}</dd>
                    {item.reviewReference && (
                      <>
                        <dt>{text.prior}</dt>
                        <dd>
                          {item.reviewOutcome
                            ? text.states[item.reviewOutcome]
                            : ""}
                          : {item.reviewReference}
                        </dd>
                        <dt>{text.reviewedAt}</dt>
                        <dd>{item.reviewedAt}</dd>
                      </>
                    )}
                    {item.withdrawalReference && (
                      <>
                        <dt>{text.withdrawal}</dt>
                        <dd>{item.withdrawalReference}</dd>
                        <dt>{text.withdrawnAt}</dt>
                        <dd>{item.withdrawnAt}</dd>
                      </>
                    )}
                  </dl>
                  <a
                    className="button button-secondary"
                    href={`/api/v1${base}/evidence/${item.id}/content`}
                    download
                  >
                    {text.download}
                  </a>
                  {item.status === "pending" && own && <p>{text.own}</p>}
                  {stale && item.status === "pending" && <p>{text.blocked}</p>}
                  {((own &&
                    actions.includes("documents.upload") &&
                    item.status !== "withdrawn") ||
                    (!own &&
                      actions.includes("documents.review") &&
                      item.status === "pending")) && (
                    <EvidenceDecision
                      busy={busy}
                      canAccept={!own && !stale}
                      own={own}
                      submit={(decision, reference) =>
                        decide(item.id, item.version, decision, reference)
                      }
                    />
                  )}
                </article>
              );
            })}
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
  );
}
function EvidenceDecision({
  busy,
  canAccept,
  own,
  submit,
}: {
  busy: boolean;
  canAccept: boolean;
  own: boolean;
  submit: (decision: string, reference: string) => Promise<void>;
}) {
  const [reference, setReference] = useState("");
  return (
    <div className="finance-master-form">
      <Input
        label={text.reference}
        value={reference}
        onChange={setReference}
        maxLength={300}
      />
      {own ? (
        <Button
          variant="secondary"
          isDisabled={busy || reference.trim().length < 3}
          onPress={() => void submit("withdraw", reference)}
        >
          {text.withdraw}
        </Button>
      ) : (
        <>
          <Button
            isDisabled={busy || !canAccept || reference.trim().length < 3}
            onPress={() => void submit("accept", reference)}
          >
            {text.accept}
          </Button>
          <Button
            variant="secondary"
            isDisabled={busy || reference.trim().length < 3}
            onPress={() => void submit("reject", reference)}
          >
            {text.reject}
          </Button>
        </>
      )}
    </div>
  );
}
