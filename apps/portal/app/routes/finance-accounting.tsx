import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  ErrorState,
  Input,
  LoadingState,
  Select,
  UTabs,
} from "@anvi/ui";
import {
  financeAccountingSchema,
  financeConfigInputSchema,
  financeAccountInputSchema,
  financePeriodInputSchema,
} from "@anvi/contracts";
import { api, mutate } from "../lib/api";
import { useWorkspace } from "./workspace";
import { financeCopy as text } from "../lib/copy/finance";
import { ReviewedMasters } from "./finance-reviews";
import { JournalWorkspace, TrialBalance } from "./finance-journals";
import { financeLedgerCopy } from "../lib/copy/finance-ledger";

export function AccountingSetup({
  entityId,
  canManage,
  actions,
}: {
  entityId: string;
  canManage: boolean;
  actions: string[];
}) {
  const { me } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const tabs = ["books", "masters", "journals", "trial"] as const;
  const section = tabs.find((tab) => tab === params.get("section")) ?? "books";
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [type, setType] = useState("asset");
  const key = ["finance", me.actorId, me.role, entityId, "accounting"];
  const query = useQuery({
    queryKey: key,
    staleTime: 0,
    refetchInterval: 30000,
    queryFn: ({ signal }) =>
      api(`/finance/entities/${entityId}/accounting`, financeAccountingSchema, {
        signal,
      }),
  });
  async function save(
    event: FormEvent<HTMLFormElement>,
    kind: "config" | "accounts" | "periods",
  ) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? "");
    const parsed =
      kind === "config"
        ? financeConfigInputSchema.safeParse({
            currency: field("currency"),
            precision: Number(field("precision")),
          })
        : kind === "accounts"
          ? financeAccountInputSchema.safeParse({
              code: field("code"),
              name: field("name"),
              type,
              postable: true,
            })
          : financePeriodInputSchema.safeParse({
              name: field("name"),
              startsOn: field("startsOn"),
              endsOn: field("endsOn"),
            });
    setError("");
    setNotice("");
    if (!parsed.success) {
      setError(text.invalidSetup);
      return;
    }
    setBusy(true);
    try {
      const result = financeAccountingSchema.parse(
        await mutate(
          `/finance/entities/${entityId}/accounting/${kind}`,
          me.csrfToken,
          parsed.data,
        ),
      );
      client.setQueryData(key, result);
      void client.invalidateQueries({
        queryKey: ["finance", me.actorId, me.role, entityId, "readiness"],
      });
      // Preserve a next entry typed while the previous save was in flight.
      if (
        JSON.stringify([...new FormData(form).entries()]) ===
        JSON.stringify([...data.entries()])
      )
        form.reset();
      setNotice(text.saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : text.failed);
    } finally {
      setBusy(false);
    }
  }
  if (query.error)
    return (
      <ErrorState
        message={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data) return <LoadingState />;
  const { config, accounts, periods } = query.data;
  return (
    <UTabs
      className="finance-tabs"
      selectedKey={section}
      onSelectionChange={(key) => {
        const next = new URLSearchParams(params);
        next.set("section", String(key));
        setParams(next);
      }}
      keyboardActivation="automatic"
    >
      <UTabs.List type="underline" aria-label={financeLedgerCopy.tabs.label}>
        {tabs.map((tab) => (
          <UTabs.Item key={tab} id={tab}>
            {financeLedgerCopy.tabs[tab]}
          </UTabs.Item>
        ))}
      </UTabs.List>
      <UTabs.Panel id="books">
        <section
          className="finance-panel finance-accounting"
          aria-labelledby="finance-masters-heading"
        >
          <h2 id="finance-masters-heading">{text.masters}</h2>
          <p>{text.immutableSetup}</p>
          <Badge
            tone={query.data.openingBalances === "reviewed" ? "green" : "amber"}
          >
            {query.data.openingBalances === "reviewed"
              ? financeLedgerCopy.openingReviewed
              : text.openingPending}
          </Badge>
          {error && <ErrorState message={error} />}
          {notice && <p role="status">{notice}</p>}
          {!canManage && <p>{text.readOnly}</p>}
          <h3>{text.currency}</h3>
          {config ? (
            <p>
              {config.currency} · {text.precision}: {config.precision}
            </p>
          ) : canManage ? (
            <form
              className="finance-form"
              onSubmit={(event) => void save(event, "config")}
            >
              <Input
                label={text.currencyCode}
                name="currency"
                isRequired
                minLength={3}
                maxLength={3}
                pattern="[A-Z]{3}"
                autoComplete="off"
              />
              <Input
                label={text.precision}
                name="precision"
                inputMode="numeric"
                isRequired
                pattern="[0-6]"
                maxLength={1}
              />
              <Button type="submit" isDisabled={busy}>
                {text.adoptCurrency}
              </Button>
            </form>
          ) : (
            <p>{text.notConfigured}</p>
          )}
          <div className="finance-grid">
            <div>
              <h3>{text.accounts}</h3>
              {accounts.length ? (
                <ul>
                  {accounts.map((account) => (
                    <li key={account.id}>
                      <strong>{account.code}</strong> {account.name} ·{" "}
                      {text.accountTypes[account.type]}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{text.noAccounts}</p>
              )}
              {canManage && config && (
                <form
                  className="finance-form"
                  onSubmit={(event) => void save(event, "accounts")}
                >
                  <Input
                    label={text.accountCode}
                    name="code"
                    isRequired
                    maxLength={30}
                    pattern="[A-Za-z0-9._-]+"
                  />
                  <Input
                    label={text.accountName}
                    name="name"
                    isRequired
                    minLength={2}
                    maxLength={120}
                  />
                  <Select
                    label={text.accountType}
                    selectedKey={type}
                    onSelectionChange={(value) => {
                      if (value) setType(String(value));
                    }}
                    items={Object.entries(text.accountTypes).map(
                      ([id, label]) => ({
                        id,
                        label,
                      }),
                    )}
                  >
                    {(item) => (
                      <Select.Item id={item.id}>{item.label}</Select.Item>
                    )}
                  </Select>
                  <Button type="submit" isDisabled={busy}>
                    {text.addAccount}
                  </Button>
                </form>
              )}
            </div>
            <div>
              <h3>{text.periods}</h3>
              <p>{text.periodHint}</p>
              {periods.length ? (
                <ul>
                  {periods.map((period) => (
                    <li key={period.id}>
                      <strong>{period.name}</strong> · {period.startsOn} –{" "}
                      {period.endsOn} · {text.periodStates[period.state]}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{text.noPeriods}</p>
              )}
              {canManage && config && (
                <form
                  className="finance-form"
                  onSubmit={(event) => void save(event, "periods")}
                >
                  <Input
                    label={text.periodName}
                    name="name"
                    isRequired
                    minLength={2}
                    maxLength={80}
                  />
                  <Input
                    label={text.periodStart}
                    name="startsOn"
                    type="date"
                    isRequired
                  />
                  <Input
                    label={text.periodEnd}
                    name="endsOn"
                    type="date"
                    isRequired
                  />
                  <Button type="submit" isDisabled={busy}>
                    {text.addPeriod}
                  </Button>
                </form>
              )}
            </div>
          </div>
        </section>
      </UTabs.Panel>
      <UTabs.Panel id="masters">
        <ReviewedMasters
          entityId={entityId}
          accounts={accounts}
          periods={periods}
          canManage={canManage}
        />
      </UTabs.Panel>
      <UTabs.Panel id="journals">
        <JournalWorkspace books={query.data} actions={actions} />
      </UTabs.Panel>
      <UTabs.Panel id="trial">
        <TrialBalance books={query.data} />
      </UTabs.Panel>
    </UTabs>
  );
}
