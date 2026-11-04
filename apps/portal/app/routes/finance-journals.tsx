import { useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import {
  Badge,
  Button,
  Checkbox,
  ErrorState,
  Input,
  LoadingState,
  DialogPanel as Modal,
  Select,
  Table,
} from "@anvi/ui";
import {
  financeAccountingSchema,
  financeFiscalYearsSchema,
  financeJournalListSchema,
  financeJournalSchema,
  financeJournalPrepareSchema,
  financeJournalResultSchema,
  financePeriodResultSchema,
  financeTrialBalanceSchema,
  toMinorUnits,
  fromMinorUnits,
} from "@anvi/contracts";
import { api, mutate } from "../lib/api";
import { useWorkspace } from "./workspace";
import { financeLedgerCopy as text } from "../lib/copy/finance-ledger";
import { financeCopy } from "../lib/copy/finance";

type Books = z.infer<typeof financeAccountingSchema>;
type Line = {
  id: string;
  accountId: string | null;
  debit: string;
  credit: string;
};
const newLines = (): Line[] =>
  Array.from({ length: 2 }, () => ({
    id: crypto.randomUUID(),
    accountId: null,
    debit: "0",
    credit: "0",
  }));
const today = () => new Intl.DateTimeFormat("en-CA").format(new Date());
const money = (currency: string, value: string, precision: number) => {
  const [whole, fraction = ""] = value.split(".");
  return `${currency} ${whole}${precision ? `.${fraction.padEnd(precision, "0")}` : ""}`;
};

export function JournalWorkspace({
  books,
  actions,
}: {
  books: Books;
  actions: string[];
}) {
  const { me } = useWorkspace(),
    client = useQueryClient();
  const entityId = books.entityId;
  const prefix = ["finance", me.actorId, me.role, entityId];
  const [page, setPage] = useState(1),
    [status, setStatus] = useState("all"),
    [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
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
  const list = useQuery({
    queryKey: [...prefix, "journals", page, status],
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(
        `/finance/entities/${entityId}/journals?page=${page}&limit=10&status=${status}`,
        financeJournalListSchema,
        { signal },
      ),
  });
  const detail = useQuery({
    queryKey: [...prefix, "journal", selected],
    enabled: Boolean(selected),
    staleTime: 0,
    queryFn: ({ signal }) =>
      api(
        `/finance/entities/${entityId}/journals/${selected}`,
        financeJournalSchema,
        { signal },
      ),
  });
  const periods = books.periods.filter(
    (p) =>
      p.state === "open" && years.data?.some((y) => y.periodIds.includes(p.id)),
  );
  async function send(
    path: string,
    body: unknown,
    kind: "prepare" | "post" | "withdraw" | "reverse" | "close",
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await mutate(
        `/finance/entities/${entityId}/${path}`,
        me.csrfToken,
        body,
      );
      if (kind === "close") financePeriodResultSchema.parse(response);
      else {
        const result = financeJournalResultSchema.parse(response);
        setSelected(result.id);
      }
      await client.invalidateQueries({ queryKey: prefix });
      setNotice(
        kind === "prepare"
          ? text.prepared
          : kind === "post"
            ? text.posted
            : kind === "withdraw"
              ? text.withdrawn
              : kind === "reverse"
                ? text.reversed
                : text.closed,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.failed);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="finance-ledger-area">
      {error && <ErrorState message={error} />}{" "}
      {notice && <p role="status">{notice}</p>}
      {years.error && (
        <ErrorState
          message={years.error.message}
          onRetry={() => void years.refetch()}
        />
      )}
      {actions.includes("journal.prepare") && (
        <JournalComposer
          books={books}
          periods={periods}
          busy={busy}
          send={(body) => send("journals", body, "prepare")}
        />
      )}
      <section
        className="finance-panel"
        aria-labelledby="finance-journal-register-heading"
      >
        <h2 id="finance-journal-register-heading">{text.register}</h2>
        <Select
          label={text.status}
          selectedKey={status}
          items={[
            { id: "all", label: text.all },
            ...Object.entries(text.states).map(([id, label]) => ({
              id,
              label,
            })),
          ]}
          onSelectionChange={(key) => {
            if (key) {
              setStatus(String(key));
              setPage(1);
            }
          }}
        >
          {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
        </Select>
        {list.error ? (
          <ErrorState
            message={list.error.message}
            onRetry={() => void list.refetch()}
          />
        ) : !list.data ? (
          <LoadingState />
        ) : (
          <>
            {list.data.items.length ? (
              <div className="finance-review-list">
                {list.data.items.map((journal) => (
                  <article className="finance-review-card" key={journal.id}>
                    <h3>
                      {text.sources[journal.source.type]} ·{" "}
                      {journal.postingDate}
                    </h3>
                    <Badge
                      tone={journal.status === "posted" ? "green" : "amber"}
                    >
                      {text.states[journal.status]}
                    </Badge>
                    <p>
                      {journal.periodName} · {text.version(journal.version)}
                    </p>
                    <p>{journal.evidenceReference}</p>
                    <p>
                      {text.totalDebit}:{" "}
                      {money(
                        journal.currency,
                        journal.totalDebit,
                        books.config?.precision ?? 2,
                      )}{" "}
                      · {text.totalCredit}:{" "}
                      {money(
                        journal.currency,
                        journal.totalCredit,
                        books.config?.precision ?? 2,
                      )}
                    </p>
                    <Button
                      variant="secondary"
                      onPress={() => setSelected(journal.id)}
                    >
                      {text.inspect}
                    </Button>
                  </article>
                ))}
              </div>
            ) : (
              <p>{text.empty}</p>
            )}
            <p>{text.range(page, list.data.limit, list.data.total)}</p>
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
                isDisabled={page * list.data.limit >= list.data.total}
                onPress={() => setPage((p) => p + 1)}
              >
                {text.next}
              </Button>
            </div>
          </>
        )}
      </section>
      {actions.includes("period.close") && (
        <ClosePeriod
          periods={periods}
          busy={busy}
          send={(id, body) => send(`periods/${id}/close`, body, "close")}
        />
      )}
      <Modal
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={text.detail}
      >
        {detail.error ? (
          <ErrorState message={detail.error.message} />
        ) : !detail.data ? (
          <LoadingState />
        ) : (
          <JournalDetail
            key={detail.data.id}
            journal={detail.data}
            periods={periods}
            busy={busy}
            send={send}
          />
        )}
      </Modal>
    </div>
  );
}

function JournalComposer({
  books,
  periods,
  busy,
  send,
}: {
  books: Books;
  periods: Books["periods"];
  busy: boolean;
  send: (body: z.infer<typeof financeJournalPrepareSchema>) => Promise<void>;
}) {
  const [source, setSource] = useState<"manual_journal" | "opening_balance">(
    "manual_journal",
  );
  const [periodId, setPeriodId] = useState<string | null>(null),
    [date, setDate] = useState(today),
    [reference, setReference] = useState(""),
    [zero, setZero] = useState(false),
    [lines, setLines] = useState(newLines);
  const [error, setError] = useState("");
  const identity = useRef<{ signature: string; id: string } | null>(null);
  const period = periods.find((p) => p.id === periodId),
    precision = books.config?.precision ?? 2;
  const totals = useMemo(() => {
    try {
      let debit = 0n,
        credit = 0n,
        valid = true;
      for (const line of lines) {
        const d = toMinorUnits(line.debit, precision),
          c = toMinorUnits(line.credit, precision);
        debit += d;
        credit += c;
        valid &&= d > 0n !== c > 0n && Boolean(line.accountId);
      }
      return {
        debit: fromMinorUnits(debit, precision),
        credit: fromMinorUnits(credit, precision),
        balanced: valid && lines.length >= 2 && debit === credit,
      };
    } catch {
      return {
        debit: fromMinorUnits(0n, precision),
        credit: fromMinorUnits(0n, precision),
        balanced: false,
      };
    }
  }, [lines, precision]);
  const accounts = books.accounts
    .filter((a) => a.active && a.postable)
    .map((a) => ({ id: a.id, label: `${a.code} · ${a.name}` }));
  function change(
    id: string,
    field: "accountId" | "debit" | "credit",
    value: string,
  ) {
    setLines((values) =>
      values.map((line) =>
        line.id === id ? { ...line, [field]: value } : line,
      ),
    );
  }
  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!books.config || !period) return;
    const body = {
      entityId: books.entityId,
      periodId: period.id,
      currency: books.config.currency,
      postingDate: date,
      evidenceReference: reference,
      zeroOpening: zero,
      lines: zero
        ? []
        : lines.map(({ accountId, debit, credit }) => ({
            accountId,
            debit,
            credit,
          })),
    };
    const signature = JSON.stringify({ ...body, sourceType: source });
    if (identity.current?.signature !== signature)
      identity.current = { signature, id: crypto.randomUUID() };
    const parsed = financeJournalPrepareSchema.safeParse({
      ...body,
      source: { type: source, id: identity.current.id, version: 1 },
    });
    if (!parsed.success) {
      setError(text.invalid);
      return;
    }
    await send(parsed.data);
  }
  return (
    <section
      className="finance-panel"
      aria-labelledby="finance-journal-prepare-heading"
    >
      <h2 id="finance-journal-prepare-heading">{text.prepare}</h2>
      <p>{text.prepareHint}</p>
      {!books.config ? (
        <p>{text.setupNeeded}</p>
      ) : (
        <form
          className="finance-form"
          onSubmit={(event) => void prepare(event)}
        >
          {error && <ErrorState message={error} />}
          <div className="finance-grid">
            <Select
              label={text.source}
              selectedKey={source}
              items={(["manual_journal", "opening_balance"] as const).map(
                (id) => ({ id, label: text.sources[id] }),
              )}
              onSelectionChange={(key) => {
                if (key) {
                  setSource(key as typeof source);
                  setZero(false);
                }
              }}
            >
              {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
            </Select>
            <Select
              label={text.period}
              selectedKey={period?.id ?? null}
              items={periods.map((p) => ({
                id: p.id,
                label: `${p.name} · ${p.startsOn} – ${p.endsOn}`,
              }))}
              onSelectionChange={(key) => {
                if (key) {
                  setPeriodId(String(key));
                  const p = periods.find((p) => p.id === key);
                  if (p && (date < p.startsOn || date > p.endsOn))
                    setDate(p.startsOn);
                }
              }}
            >
              {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
            </Select>
          </div>
          {!periods.length && <p>{text.noPeriod}</p>}
          <Input
            label={text.postingDate}
            type="date"
            value={date}
            onChange={setDate}
            isRequired
            hideRequiredIndicator
          />
          {source === "opening_balance" && (
            <>
              <Checkbox
                label={text.zero}
                isSelected={zero}
                onChange={setZero}
              />
              {books.openingBalances === "reviewed" && (
                <p>{text.alreadyOpened}</p>
              )}
            </>
          )}
          {zero ? (
            <p>{text.zeroHint}</p>
          ) : (
            <>
              <p>{text.amountHint}</p>
              {lines.map((line, index) => (
                <div className="finance-journal-line" key={line.id}>
                  <Select
                    label={text.accountLabel(index + 1)}
                    selectedKey={line.accountId}
                    items={accounts}
                    onSelectionChange={(key) => {
                      if (key) change(line.id, "accountId", String(key));
                    }}
                  >
                    {(item) => (
                      <Select.Item id={item.id}>{item.label}</Select.Item>
                    )}
                  </Select>
                  <Input
                    label={text.debit(index + 1)}
                    value={line.debit}
                    onChange={(value) => change(line.id, "debit", value)}
                    inputMode="decimal"
                    isRequired
                    hideRequiredIndicator
                  />
                  <Input
                    label={text.credit(index + 1)}
                    value={line.credit}
                    onChange={(value) => change(line.id, "credit", value)}
                    inputMode="decimal"
                    isRequired
                    hideRequiredIndicator
                  />
                  <Button
                    variant="secondary"
                    isDisabled={lines.length <= 2 || busy}
                    onPress={() =>
                      setLines((values) =>
                        values.filter((item) => item.id !== line.id),
                      )
                    }
                  >
                    {text.remove(index + 1)}
                  </Button>
                </div>
              ))}
              <Button
                variant="secondary"
                isDisabled={busy || lines.length >= 1000}
                onPress={() =>
                  setLines((values) => [
                    ...values,
                    {
                      id: crypto.randomUUID(),
                      accountId: null,
                      debit: "0",
                      credit: "0",
                    },
                  ])
                }
              >
                {text.add}
              </Button>
              <dl className="finance-ledger-totals">
                <dt>{text.totalDebit}</dt>
                <dd>{money(books.config.currency, totals.debit, precision)}</dd>
                <dt>{text.totalCredit}</dt>
                <dd>
                  {money(books.config.currency, totals.credit, precision)}
                </dd>
              </dl>
              <Badge tone={totals.balanced ? "green" : "amber"}>
                {totals.balanced ? text.balanced : text.unbalanced}
              </Badge>
            </>
          )}
          <Input
            label={text.evidence}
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
              isDisabled={
                busy ||
                !period ||
                (!zero && !totals.balanced) ||
                (source === "opening_balance" &&
                  books.openingBalances === "reviewed")
              }
            >
              {text.prepareButton}
            </Button>
            <Button
              variant="secondary"
              isDisabled={busy}
              onPress={() => {
                setLines(newLines());
                setReference("");
                setZero(false);
                setSource("manual_journal");
                identity.current = null;
              }}
            >
              {text.newDraft}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function JournalDetail({
  journal,
  periods,
  busy,
  send,
}: {
  journal: z.infer<typeof financeJournalSchema>;
  periods: Books["periods"];
  busy: boolean;
  send: (
    path: string,
    body: unknown,
    kind: "prepare" | "post" | "withdraw" | "reverse" | "close",
  ) => Promise<void>;
}) {
  const { me } = useWorkspace();
  const [reference, setReference] = useState(""),
    [periodId, setPeriodId] = useState<string | null>(null),
    [date, setDate] = useState(today),
    [reversalReference, setReversalReference] = useState("");
  const period = periods.find((p) => p.id === periodId);
  return (
    <div className="finance-ledger-detail">
      <h3>
        {text.sources[journal.source.type]} · {journal.postingDate}
      </h3>
      <Badge tone={journal.status === "posted" ? "green" : "amber"}>
        {text.states[journal.status]}
      </Badge>
      <p>
        {journal.periodName} · {text.version(journal.version)}
      </p>
      <p>{journal.evidenceReference}</p>
      <p>{text.fixed}</p>
      {journal.zeroOpening ? (
        <p>{text.zeroHint}</p>
      ) : (
        <FinancialTable
          label={text.table}
          columns={[
            { id: "account", label: text.lineAccount },
            { id: "debit", label: text.lineDebit },
            { id: "credit", label: text.lineCredit },
          ]}
          rows={journal.lines.map((line) => ({
            id: String(line.position),
            cells: [
              `${line.accountCode} · ${line.accountName} · ${text.version(line.accountVersion)}`,
              line.debit,
              line.credit,
            ],
          }))}
        />
      )}
      {journal.decisionReference && (
        <p>
          {text.reviewEvidence}: {journal.decisionReference}
        </p>
      )}
      {journal.status === "draft" && !journal.canPost && (
        <p>{journal.preparedBy === me.actorId ? text.own : text.postGrant}</p>
      )}
      {(journal.canPost || journal.canWithdraw) && (
        <form
          className="finance-form"
          onSubmit={(event) => {
            event.preventDefault();
            void send(
              `journals/${journal.id}/${journal.canPost ? "post" : "withdraw"}`,
              {
                expectedVersion: journal.version,
                evidenceReference: reference,
              },
              journal.canPost ? "post" : "withdraw",
            );
          }}
        >
          <Input
            label={text.reviewEvidence}
            value={reference}
            onChange={setReference}
            isRequired
            hideRequiredIndicator
            minLength={3}
            maxLength={300}
          />
          <Button
            type="submit"
            isDisabled={busy || reference.trim().length < 3}
          >
            {journal.canPost ? text.post : text.withdraw}
          </Button>
        </form>
      )}
      {journal.canReverse && (
        <form
          className="finance-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (period)
              void send(
                `journals/${journal.id}/reversal`,
                {
                  periodId: period.id,
                  postingDate: date,
                  evidenceReference: reversalReference,
                },
                "reverse",
              );
          }}
        >
          <Select
            label={text.reversalPeriod}
            selectedKey={period?.id ?? null}
            items={periods.map((p) => ({
              id: p.id,
              label: `${p.name} · ${p.startsOn} – ${p.endsOn}`,
            }))}
            onSelectionChange={(key) => {
              if (key) {
                setPeriodId(String(key));
                const p = periods.find((p) => p.id === key);
                if (p && (date < p.startsOn || date > p.endsOn))
                  setDate(p.startsOn);
              }
            }}
          >
            {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
          </Select>
          <Input
            label={text.reversalDate}
            value={date}
            onChange={setDate}
            type="date"
            isRequired
            hideRequiredIndicator
          />
          <Input
            label={text.reversalEvidence}
            value={reversalReference}
            onChange={setReversalReference}
            isRequired
            hideRequiredIndicator
            minLength={3}
            maxLength={300}
          />
          <Button
            type="submit"
            isDisabled={busy || !period || reversalReference.trim().length < 3}
          >
            {text.reverse}
          </Button>
        </form>
      )}
    </div>
  );
}

function ClosePeriod({
  periods,
  busy,
  send,
}: {
  periods: Books["periods"];
  busy: boolean;
  send: (id: string, body: unknown) => Promise<void>;
}) {
  const [id, setId] = useState<string | null>(null),
    [reference, setReference] = useState("");
  const period = periods.find((p) => p.id === id);
  return (
    <section className="finance-panel" aria-labelledby="finance-close-heading">
      <h2 id="finance-close-heading">{text.close}</h2>
      <p>{text.closeHint}</p>
      {!periods.length ? (
        <p>{text.noPeriod}</p>
      ) : (
        <form
          className="finance-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (period)
              void send(period.id, {
                expectedVersion: period.version,
                evidenceReference: reference,
              });
          }}
        >
          <Select
            label={text.closePeriod}
            selectedKey={period?.id ?? null}
            items={periods.map((p) => ({
              id: p.id,
              label: `${p.name} · ${p.startsOn} – ${p.endsOn}`,
            }))}
            onSelectionChange={(key) => setId(key ? String(key) : null)}
          >
            {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
          </Select>
          <Input
            label={text.closeEvidence}
            value={reference}
            onChange={setReference}
            isRequired
            hideRequiredIndicator
            minLength={3}
            maxLength={300}
          />
          <Button
            type="submit"
            isDisabled={busy || !period || reference.trim().length < 3}
          >
            {text.closeButton}
          </Button>
        </form>
      )}
    </section>
  );
}

export function TrialBalance({ books }: { books: Books }) {
  const { me } = useWorkspace();
  const [date, setDate] = useState(today),
    [asOf, setAsOf] = useState(today),
    [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: [
      "finance",
      me.actorId,
      me.role,
      books.entityId,
      "trial-balance",
      asOf,
      page,
    ],
    enabled: Boolean(books.config),
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(
        `/finance/entities/${books.entityId}/trial-balance?asOf=${asOf}&page=${page}&limit=20`,
        financeTrialBalanceSchema,
        { signal },
      ),
  });
  return (
    <section className="finance-panel" aria-labelledby="finance-trial-heading">
      <h2 id="finance-trial-heading">{text.trial}</h2>
      <p>{text.trialHint}</p>
      {!books.config ? (
        <p>{text.setupNeeded}</p>
      ) : (
        <>
          <form
            className="finance-form"
            onSubmit={(event) => {
              event.preventDefault();
              setAsOf(date);
              setPage(1);
            }}
          >
            <Input
              label={text.asOf}
              value={date}
              onChange={setDate}
              type="date"
              isRequired
              hideRequiredIndicator
            />
            <Button type="submit">{text.view}</Button>
          </form>
          {query.error ? (
            <ErrorState
              message={query.error.message}
              onRetry={() => void query.refetch()}
            />
          ) : !query.data ? (
            <LoadingState />
          ) : (
            <>
              <Badge
                tone={
                  query.data.openingBalances === "reviewed" ? "green" : "amber"
                }
              >
                {query.data.openingBalances === "reviewed"
                  ? text.openingReviewed
                  : text.openingPending}
              </Badge>
              {query.data.openingBalances !== "reviewed" && (
                <p>{text.pendingHint}</p>
              )}
              <dl className="finance-ledger-totals">
                {(
                  [
                    "totalDebit",
                    "totalCredit",
                    "debitBalance",
                    "creditBalance",
                  ] as const
                ).map((key, index) => (
                  <div key={key}>
                    <dt>
                      {
                        [
                          text.grossDebit,
                          text.grossCredit,
                          text.debitBalance,
                          text.creditBalance,
                        ][index]
                      }
                    </dt>
                    <dd>
                      {money(
                        query.data!.currency,
                        query.data![key],
                        query.data!.precision,
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              {query.data.items.length ? (
                <FinancialTable
                  label={text.trial}
                  columns={[
                    { id: "account", label: text.account },
                    { id: "type", label: text.type },
                    { id: "debit", label: text.debitBalance },
                    { id: "credit", label: text.creditBalance },
                  ]}
                  rows={query.data.items.map((row) => ({
                    id: row.accountId,
                    cells: [
                      `${row.code} · ${row.name}`,
                      financeCopy.accountTypes[row.type],
                      money(
                        query.data!.currency,
                        row.debitBalance,
                        query.data!.precision,
                      ),
                      money(
                        query.data!.currency,
                        row.creditBalance,
                        query.data!.precision,
                      ),
                    ],
                  }))}
                />
              ) : (
                <p>{text.noRows}</p>
              )}
              <p>{text.range(page, query.data.limit, query.data.total)}</p>
              <div className="finance-controls">
                <Button
                  variant="secondary"
                  isDisabled={page === 1}
                  onPress={() => setPage((p) => p - 1)}
                >
                  {text.balancePrevious}
                </Button>
                <Button
                  variant="secondary"
                  isDisabled={page * query.data.limit >= query.data.total}
                  onPress={() => setPage((p) => p + 1)}
                >
                  {text.balanceNext}
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function FinancialTable({
  label,
  columns,
  rows,
}: {
  label: string;
  columns: { id: string; label: string }[];
  rows: { id: string; cells: string[] }[];
}) {
  return (
    <div
      className="finance-table-scroll"
      role="region"
      aria-label={text.tableScroll}
      tabIndex={0}
    >
      <Table aria-label={label}>
        <Table.Header columns={columns}>
          {(column) => (
            <Table.Head
              id={column.id}
              label={column.label}
              isRowHeader={column.id === columns[0]?.id}
            />
          )}
        </Table.Header>
        <Table.Body items={rows}>
          {(row) => (
            <Table.Row id={row.id} columns={columns}>
              {(column) => (
                <Table.Cell>
                  {row.cells[columns.findIndex((c) => c.id === column.id)] ??
                    ""}
                </Table.Cell>
              )}
            </Table.Row>
          )}
        </Table.Body>
      </Table>
    </div>
  );
}
