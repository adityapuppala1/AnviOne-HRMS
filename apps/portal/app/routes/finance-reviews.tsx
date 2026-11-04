import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import {
  Button,
  Checkbox,
  ErrorState,
  Input,
  LoadingState,
  Select,
  Badge,
} from "@anvi/ui";
import {
  financeAccountingSchema,
  financeReviewListSchema,
  financeFiscalYearsSchema,
  financeMasterResultSchema,
  financeAccountHistorySchema,
  financeAccountProposalSchema,
  financeFiscalProposalSchema,
} from "@anvi/contracts";
import { api, mutate } from "../lib/api";
import { useWorkspace } from "./workspace";
import { financeReviewCopy as text } from "../lib/copy/finance-review";

type Books = z.infer<typeof financeAccountingSchema>;
type Proposal = z.infer<typeof financeReviewListSchema>["items"][number];

export function ReviewedMasters({
  entityId,
  accounts,
  periods,
  canManage,
}: {
  entityId: string;
  accounts: Books["accounts"];
  periods: Books["periods"];
  canManage: boolean;
}) {
  const { me } = useWorkspace();
  const client = useQueryClient();
  const prefix = ["finance", me.actorId, me.role, entityId];
  const [accountId, setAccountId] = useState<string | null>(null),
    [active, setActive] = useState(true);
  const [selectedPeriods, setPeriods] = useState<string[]>([]),
    [page, setPage] = useState(1),
    [historyPage, setHistoryPage] = useState(1);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const identities = useRef<Record<string, { body: string; id: string }>>({});
  const reviews = useQuery({
    queryKey: [...prefix, "reviews", page],
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(
        `/finance/entities/${entityId}/reviews?page=${page}&limit=20`,
        financeReviewListSchema,
        { signal },
      ),
  });
  const years = useQuery({
    queryKey: [...prefix, "fiscal-years"],
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(
        `/finance/entities/${entityId}/fiscal-years`,
        financeFiscalYearsSchema,
        { signal },
      ),
  });
  const history = useQuery({
    queryKey: [...prefix, "account-history", accountId, historyPage],
    enabled: Boolean(accountId),
    staleTime: 0,
    queryFn: ({ signal }) =>
      api(
        `/finance/entities/${entityId}/accounts/${accountId}/history?page=${historyPage}&limit=5`,
        financeAccountHistorySchema,
        { signal },
      ),
  });
  const account = accounts.find((a) => a.id === accountId);
  async function send(path: string, body: unknown) {
    if (busy) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      financeMasterResultSchema.parse(
        await mutate(
          `/finance/entities/${entityId}/${path}`,
          me.csrfToken,
          body,
        ),
      );
      await client.invalidateQueries({ queryKey: prefix });
      setNotice(text.sent);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.failed);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function identity(kind: string, body: unknown) {
    const serialized = JSON.stringify(body),
      last = identities.current[kind];
    if (last?.body === serialized) return last.id;
    const id = crypto.randomUUID();
    identities.current[kind] = { body: serialized, id };
    return id;
  }
  async function propose(
    event: FormEvent<HTMLFormElement>,
    kind: "account" | "fiscal",
  ) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (key: string) => String(data.get(key) ?? "");
    const common = {
      rationale: field("rationale"),
      evidenceReference: field("evidenceReference"),
    };
    const body =
      kind === "account"
        ? {
            ...common,
            accountId: account?.id,
            expectedVersion: account?.version,
            name: field("name"),
            active,
          }
        : {
            ...common,
            name: field("name"),
            startsOn: field("startsOn"),
            endsOn: field("endsOn"),
            periodIds: selectedPeriods,
          };
    const input = { ...body, requestId: identity(kind, body) };
    const parsed =
      kind === "account"
        ? financeAccountProposalSchema.safeParse(input)
        : financeFiscalProposalSchema.safeParse(input);
    if (!parsed.success) {
      setError(text.invalid);
      return;
    }
    await send(
      kind === "account" ? "account-proposals" : "fiscal-year-proposals",
      parsed.data,
    );
  }
  return (
    <div className="finance-review-area">
      {error && <ErrorState message={error} />}{" "}
      {notice && <p role="status">{notice}</p>}
      <div className="finance-grid">
        <section
          className="finance-panel"
          aria-labelledby="finance-correction-heading"
        >
          <h2 id="finance-correction-heading">{text.corrections}</h2>
          <p>{text.correctionHint}</p>
          <Select
            label={canManage ? text.account : text.inspect}
            selectedKey={accountId}
            items={accounts.map((a) => ({
              id: a.id,
              label: `${a.code} · ${a.name}`,
            }))}
            onSelectionChange={(key) => {
              const id = key ? String(key) : null;
              setAccountId(id);
              setHistoryPage(1);
              setActive(accounts.find((a) => a.id === id)?.active ?? true);
            }}
          >
            {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
          </Select>
          {account && canManage && (
            <form
              key={`${account.id}:${account.version}`}
              className="finance-form"
              onSubmit={(event) => void propose(event, "account")}
            >
              <Input
                label={text.name}
                name="name"
                defaultValue={account.name}
                isRequired
                hideRequiredIndicator
                minLength={2}
                maxLength={120}
              />
              <Checkbox
                label={text.active}
                isSelected={active}
                onChange={setActive}
              />
              <EvidenceFields />
              <Button type="submit" isDisabled={busy}>
                {text.requestAccount}
              </Button>
            </form>
          )}
          <h3>{text.history}</h3>
          {!account ? (
            <p>{text.emptyHistory}</p>
          ) : history.error ? (
            <ErrorState message={history.error.message} />
          ) : !history.data ? (
            <LoadingState />
          ) : (
            <>
              <ol>
                {history.data.items.map((item) => (
                  <li key={item.version}>
                    <strong>
                      {text.version(item.version)} · {item.name}
                    </strong>{" "}
                    · {text.activeState[item.active ? "active" : "inactive"]}
                    <p>
                      {item.provenance === "upgrade_snapshot"
                        ? text.snapshot
                        : item.provenance === "created"
                          ? text.created
                          : text.changed}
                    </p>
                  </li>
                ))}
              </ol>
              <div className="finance-controls">
                <Button
                  variant="secondary"
                  isDisabled={historyPage === 1}
                  onPress={() => setHistoryPage((p) => p - 1)}
                >
                  {text.historyPrevious}
                </Button>
                <Button
                  variant="secondary"
                  isDisabled={
                    historyPage * history.data.limit >= history.data.total
                  }
                  onPress={() => setHistoryPage((p) => p + 1)}
                >
                  {text.historyNext}
                </Button>
              </div>
            </>
          )}
        </section>
        <section
          className="finance-panel"
          aria-labelledby="finance-fiscal-heading"
        >
          <h2 id="finance-fiscal-heading">{text.fiscal}</h2>
          <p>{text.fiscalHint}</p>
          {years.error ? (
            <ErrorState message={years.error.message} />
          ) : !years.data ? (
            <LoadingState />
          ) : years.data.length ? (
            <ul>
              {years.data.map((year) => (
                <li key={year.id}>
                  <strong>{year.name}</strong> · {year.startsOn} – {year.endsOn}
                </li>
              ))}
            </ul>
          ) : (
            <p>{text.noFiscal}</p>
          )}
          {canManage &&
            (periods.length ? (
              <form
                className="finance-form"
                onSubmit={(event) => void propose(event, "fiscal")}
              >
                <Input
                  label={text.fiscalName}
                  name="name"
                  isRequired
                  hideRequiredIndicator
                  minLength={2}
                  maxLength={120}
                />
                <Input
                  label={text.fiscalStart}
                  name="startsOn"
                  type="date"
                  isRequired
                  hideRequiredIndicator
                />
                <Input
                  label={text.fiscalEnd}
                  name="endsOn"
                  type="date"
                  isRequired
                  hideRequiredIndicator
                />
                <fieldset>
                  <legend>{text.choosePeriods}</legend>
                  {periods
                    .filter(
                      (p) =>
                        p.state === "open" &&
                        !years.data?.some((y) => y.periodIds.includes(p.id)),
                    )
                    .map((period) => (
                      <Checkbox
                        key={period.id}
                        label={`${period.name} · ${period.startsOn} – ${period.endsOn}`}
                        isSelected={selectedPeriods.includes(period.id)}
                        onChange={(selected) =>
                          setPeriods((values) =>
                            selected
                              ? [...values, period.id]
                              : values.filter((id) => id !== period.id),
                          )
                        }
                      />
                    ))}
                </fieldset>
                <EvidenceFields />
                <Button
                  type="submit"
                  isDisabled={busy || !selectedPeriods.length}
                >
                  {text.requestFiscal}
                </Button>
              </form>
            ) : (
              <p>{text.noPeriods}</p>
            ))}
        </section>
      </div>
      <section
        className="finance-panel"
        aria-labelledby="finance-reviews-heading"
      >
        <h2 id="finance-reviews-heading">{text.proposals}</h2>
        {reviews.error ? (
          <ErrorState message={reviews.error.message} />
        ) : !reviews.data ? (
          <LoadingState />
        ) : (
          <>
            {reviews.data.items.length ? (
              <div className="finance-review-list">
                {reviews.data.items.map((item) => (
                  <ProposalCard
                    key={item.id}
                    item={item}
                    canReview={canManage && item.proposedBy !== me.actorId}
                    own={item.proposedBy === me.actorId}
                    busy={busy}
                    send={send}
                  />
                ))}
              </div>
            ) : (
              <p>{text.empty}</p>
            )}
            <p>{text.range(page, reviews.data.limit, reviews.data.total)}</p>
            <div className="finance-controls">
              <Button
                variant="secondary"
                isDisabled={page === 1}
                onPress={() => setPage((p) => p - 1)}
              >
                {text.previous}
              </Button>
              <Button
                variant="secondary"
                isDisabled={page * reviews.data.limit >= reviews.data.total}
                onPress={() => setPage((p) => p + 1)}
              >
                {text.next}
              </Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
function EvidenceFields() {
  return (
    <>
      <Input
        label={text.rationale}
        name="rationale"
        isRequired
        hideRequiredIndicator
        minLength={3}
        maxLength={500}
      />
      <Input
        label={text.evidence}
        name="evidenceReference"
        isRequired
        hideRequiredIndicator
        minLength={3}
        maxLength={300}
      />
    </>
  );
}
function ProposalCard({
  item,
  canReview,
  own,
  busy,
  send,
}: {
  item: Proposal;
  canReview: boolean;
  own: boolean;
  busy: boolean;
  send: (path: string, body: unknown) => Promise<boolean>;
}) {
  const [reference, setReference] = useState("");
  return (
    <article className="finance-review-card">
      <h3>
        {item.accountCode ? `${item.accountCode} · ` : ""}
        {item.name}
      </h3>
      <Badge tone={item.state === "applied" ? "green" : "amber"}>
        {text.states[item.state]}
      </Badge>
      <p>
        {own ? text.byYou : text.another} ·{" "}
        {new Date(item.createdAt).toLocaleString()}
      </p>
      {item.startsOn && (
        <p>
          {item.startsOn} – {item.endsOn}
        </p>
      )}
      {item.active !== null && (
        <p>{text.activeState[item.active ? "active" : "inactive"]}</p>
      )}
      <p>{item.rationale}</p>
      <p>
        {text.evidence}: {item.evidenceReference}
      </p>
      {item.decisionReference && (
        <p>
          {text.decisionEvidence}: {item.decisionReference}
        </p>
      )}
      {item.state === "pending" &&
        (canReview ? (
          <form
            className="finance-form"
            onSubmit={(event) => {
              event.preventDefault();
              void send(`proposals/${item.id}/decision`, {
                expectedVersion: item.version,
                approve: true,
                evidenceReference: reference,
              });
            }}
          >
            <Input
              label={text.decisionEvidence}
              value={reference}
              onChange={setReference}
              isRequired
              hideRequiredIndicator
              minLength={3}
              maxLength={300}
            />
            <div className="finance-controls">
              <Button
                type="submit"
                isDisabled={busy || reference.trim().length < 3}
              >
                {text.approve}
              </Button>
              <Button
                variant="secondary"
                isDisabled={busy || reference.trim().length < 3}
                onPress={() =>
                  void send(`proposals/${item.id}/decision`, {
                    expectedVersion: item.version,
                    approve: false,
                    evidenceReference: reference,
                  })
                }
              >
                {text.reject}
              </Button>
            </div>
          </form>
        ) : (
          <p>{text.own}</p>
        ))}
    </article>
  );
}
