import { useSearchParams } from "react-router";
import { Badge, ErrorState, LoadingState, PageHeader, Select } from "@anvi/ui";
import { useWorkspace } from "./workspace";
import { useFinanceWorkspace, useFinanceReadiness } from "../lib/finance-api";
import { financeCopy as text } from "../lib/copy/finance";
import "./finance.css";
import { Beneficiaries } from "./finance-beneficiaries";
import { AccountingSetup } from "./finance-accounting";

export default function Finance() {
  const { me } = useWorkspace();
  return me.permissions.includes("finance.enter") ? (
    <FinanceWorkspace />
  ) : (
    <ErrorState message={text.denied} />
  );
}
function FinanceWorkspace() {
  const { me } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const query = useFinanceWorkspace(true, me.actorId, me.role);
  const selected = params.get("entity") ?? query.data?.entities[0]?.id;
  const entity = query.data?.entities.find((item) => item.id === selected);
  const readiness = useFinanceReadiness(
    query.error ? null : (entity?.id ?? null),
    me.actorId,
    me.role,
  );
  if (query.error)
    return (
      <ErrorState
        message={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data) return <LoadingState />;
  if (!entity) return <ErrorState message={text.entityDenied} />;
  return (
    <div className="finance-page page-enter">
      <PageHeader title={text.title} description={text.subtitle} />
      <Select
        label={text.entity}
        selectedKey={entity.id}
        items={query.data.entities.map((item) => ({
          id: item.id,
          label: item.name,
        }))}
        onSelectionChange={(key) => {
          if (key) setParams({ entity: String(key) });
        }}
      >
        {(item) => <Select.Item id={item.id}>{item.label}</Select.Item>}
      </Select>
      <div className="finance-grid">
        <section
          className="finance-panel"
          aria-labelledby="finance-setup-heading"
        >
          <h2 id="finance-setup-heading">{text.setup}</h2>
          <p>{text.setupDescription}</p>
          <p className="finance-cutover">{text.cutover}</p>
          {readiness.error ? (
            <ErrorState
              message={readiness.error.message}
              onRetry={() => void readiness.refetch()}
            />
          ) : readiness.data ? (
            <div className="finance-status">
              <Badge tone="green">{text.verified}</Badge>
              <Badge tone="amber">
                {readiness.data.accounting === "masters_configured"
                  ? text.mastersConfigured
                  : readiness.data.accounting === "not_permitted"
                    ? text.readinessNotPermitted
                    : text.notConfigured}
              </Badge>
            </div>
          ) : (
            <LoadingState />
          )}
        </section>
        <section
          className="finance-panel"
          aria-labelledby="finance-access-heading"
        >
          <h2 id="finance-access-heading">{text.access}</h2>
          <p>{text.accessDescription}</p>
          <ul>
            {entity.actions.map((action) => (
              <li key={action}>{text.actions[action]}</li>
            ))}
          </ul>
          <dl>
            <dt>{text.version}</dt>
            <dd>{entity.version}</dd>
            <dt>{text.expires}</dt>
            <dd>
              {entity.expiresAt
                ? new Date(entity.expiresAt).toLocaleString()
                : text.noExpiry}
            </dd>
          </dl>
        </section>
      </div>
      {entity.actions.includes("accounting.read") && (
        <AccountingSetup
          key={`${me.actorId}:${me.role}:${entity.id}`}
          entityId={entity.id}
          canManage={entity.actions.includes("accounting.manage")}
          actions={entity.actions}
        />
      )}
      {entity.actions.includes("beneficiaries.read") && (
        <Beneficiaries
          key={`beneficiaries:${me.actorId}:${me.role}:${entity.id}`}
          entityId={entity.id}
          canManage={entity.actions.includes("beneficiaries.manage")}
          actions={entity.actions}
        />
      )}
    </div>
  );
}
