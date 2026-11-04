import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  makePool,
  scoped,
  setContext,
  type PoolClient,
} from "../packages/database/src/index";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";

import type { Principal } from "../packages/authz/src/index";

if (process.env.NODE_ENV !== "development" || process.env.AUTH_MODE !== "demo")
  throw new Error("Synthetic development database required");
for (const name of [
  "DATABASE_URL",
  "MIGRATION_DATABASE_URL",
  "FINANCE_OPERATOR_DATABASE_URL",
  "FINANCE_REVIEWER_DATABASE_URL",
]) {
  const url = new URL(process.env[name] ?? "");
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "55432" ||
    url.pathname !== "/anvione"
  )
    throw new Error("Local Compose database required");
}

await test(
  "Reviewed private beneficiary profiles",
  { timeout: 120000 },
  async (t) => {
    const { app, store } = await createApp(
      readConfig({ ...process.env, API_PORT: "4543" }),
    );
    const admin = makePool(process.env.MIGRATION_DATABASE_URL!);
    const maker = makePool(process.env.FINANCE_OPERATOR_DATABASE_URL!);
    const checker = makePool(process.env.FINANCE_REVIEWER_DATABASE_URL!);
    const maya = await store.resolveIdentity(
      "urn:anvione:local-demo",
      "maya-demo",
    );
    const entityId = randomUUID(),
      otherEntity = randomUUID();
    const grants: string[] = [];
    async function grant(
      actions = [
        "workspace.read",
        "accounting.read",
        "beneficiaries.read",
        "beneficiaries.manage",
      ],
      targetEntity = entityId,
    ) {
      const id = randomUUID(),
        subject = randomUUID(),
        issuer = "urn:anvione:synthetic-beneficiary";
      await maker.query(
        "SELECT request_finance_access($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [
          id,
          maya.tenantId,
          targetEntity,
          issuer,
          subject,
          "Synthetic ledger user",
          "founder",
          actions,
          null,
          "synthetic identity reference",
          "synthetic grant reference",
        ],
      );
      grants.push(
        (
          await checker.query(
            "SELECT review_finance_access($1,true) AS result",
            [id],
          )
        ).rows[0].result.membershipId,
      );
      return store.resolveIdentity(issuer, subject, { allowExternal: true });
    }
    const run = <T>(
      actor: Principal,
      work: (client: PoolClient) => Promise<T>,
    ) =>
      scoped(store.pool, actor, async (client) => {
        await client.query("SELECT set_config('app.request_id',$1,true)", [
          randomUUID(),
        ]);
        return work(client);
      });

    const profile = {
      type: "vendor",
      legalName: "Synthetic Private Supplier",
      displayName: "Synthetic Supplier",
      address: "Synthetic address",
      contactName: "Synthetic contact",
      email: "supplier@example.test",
      phone: "",
      taxReference: "Synthetic tax reference",
      paymentTerms: "Net30",
      validFrom: "2026-01-01",
      validUntil: null,
      active: true,
    };
    const propose = (
      actor: Principal,
      id: string,
      party: string | null = null,
      version: number | null = null,
      body: Record<string, unknown> = profile,
    ) =>
      run(actor, (c) =>
        c.query(
          "SELECT finance_propose_beneficiary($1,$2,$3,$4,$5,$6,$7) AS result",
          [
            id,
            entityId,
            party,
            version,
            body,
            "Synthetic reason",
            "Synthetic private evidence",
          ],
        ),
      );
    const decide = (
      actor: Principal,
      id: string,
      approve = true,
      version = 1,
    ) =>
      run(actor, (c) =>
        c.query("SELECT finance_review_beneficiary($1,$2,$3,$4) AS result", [
          id,
          version,
          approve,
          "Synthetic independent evidence",
        ]),
      );
    try {
      await admin.query(
        "INSERT INTO legal_entity(id,tenant_id,name) VALUES($1,$3,'Synthetic beneficiaries'),($2,$3,'Other synthetic beneficiaries')",
        [entityId, otherEntity, maya.tenantId],
      );
      const preparer = await grant(),
        reviewer = await grant(),
        reader = await grant([
          "workspace.read",
          "accounting.read",
          "beneficiaries.read",
        ]),
        oldReader = await grant(["workspace.read", "accounting.read"]);
      const id = randomUUID();
      await t.test(
        "creates a private proposal; only a different explicitly authorised identity can apply",
        async () => {
          await propose(preparer, id);
          await assert.rejects(decide(preparer, id), { code: "42501" });
          await assert.rejects(decide(reader, id), { code: "42501" });
          assert.equal(
            (
              await run(reader, (c) =>
                c.query("SELECT * FROM finance_beneficiary"),
              )
            ).rowCount,
            0,
          );
          await decide(reviewer, id);
          const current = (
            await run(reader, (c) =>
              c.query("SELECT * FROM finance_beneficiary WHERE id=$1", [id]),
            )
          ).rows[0];
          assert.equal(current.profile.legalName, profile.legalName);
          assert.equal(current.version, 1);
        },
      );
      await t.test(
        "replays unchanged intent and decisions once, rejects changed request identity",
        async () => {
          await propose(preparer, id);
          await decide(reviewer, id);
          await assert.rejects(
            propose(preparer, id, null, null, {
              ...profile,
              displayName: "Changed",
            }),
            { code: "40001" },
          );
          const events = await admin.query(
            "SELECT event_type FROM outbox_event WHERE aggregate_id=$1",
            [id],
          );
          assert.equal(events.rowCount, 2);
        },
      );
      await t.test(
        "preserves stable identity and history; stale competing proposals cannot overwrite",
        async () => {
          const first = randomUUID(),
            stale = randomUUID();
          await propose(preparer, first, id, 1, { ...profile, active: false });
          await propose(preparer, stale, id, 1, {
            ...profile,
            displayName: "Stale name",
          });
          await decide(reviewer, first);
          await assert.rejects(decide(reviewer, stale), { code: "40001" });
          await decide(reviewer, stale, false);
          assert.equal(
            (
              await run(reader, (c) =>
                c.query(
                  "SELECT state FROM finance_beneficiary_proposal WHERE id=$1",
                  [stale],
                ),
              )
            ).rows[0].state,
            "rejected",
          );
          const row = (
            await run(reader, (c) =>
              c.query("SELECT * FROM finance_beneficiary WHERE id=$1", [id]),
            )
          ).rows[0];
          assert.equal(row.version, 2);
          assert.equal(row.profile.active, false);
          assert.equal(
            (
              await run(reader, (c) =>
                c.query(
                  "SELECT * FROM finance_beneficiary_proposal WHERE beneficiary_id=$1 AND state='applied'",
                  [id],
                ),
              )
            ).rowCount,
            2,
          );
        },
      );
      await t.test(
        "refuses unsupported fields, missing versions, invalid dates and employee impersonation in database",
        async () => {
          for (const extra of [
            { bankAccount: "123" },
            { type: "employee" },
            { validUntil: "2025-01-01" },
            { verified: true },
            { email: "bad" },
          ])
            await assert.rejects(
              propose(preparer, randomUUID(), null, null, {
                ...profile,
                ...extra,
              }),
              { code: "22023" },
            );
          await assert.rejects(propose(preparer, randomUUID(), id, null), {
            code: "22023",
          });
        },
      );
      await t.test(
        "RLS denies accounting-only, wrong tenant/entity and direct mutation",
        async () => {
          for (const table of [
            "finance_beneficiary",
            "finance_beneficiary_proposal",
          ]) {
            assert.equal(
              (await run(oldReader, (c) => c.query(`SELECT * FROM ${table}`)))
                .rowCount,
              0,
            );
            assert.equal(
              (
                await run({ ...reader, tenantId: randomUUID() }, (c) =>
                  c.query(`SELECT * FROM ${table}`),
                )
              ).rowCount,
              0,
            );
            assert.equal(
              (
                await run(reader, (c) =>
                  c.query(`SELECT * FROM ${table} WHERE entity_id=$1`, [
                    otherEntity,
                  ]),
                )
              ).rowCount,
              0,
            );
            for (const command of [
              `UPDATE ${table} SET tenant_id=tenant_id`,
              `DELETE FROM ${table}`,
            ])
              await assert.rejects(
                run(preparer, (c) => c.query(command)),
                { code: "42501" },
              );
          }
        },
      );
      await t.test(
        "rejection preserves current profile; finalized history cannot change even via writer",
        async () => {
          const request = randomUUID();
          await propose(preparer, request, id, 2, { ...profile, active: true });
          await decide(reviewer, request, false);
          const c = await admin.connect();
          try {
            await c.query("BEGIN");
            await setContext(c, reviewer);
            await c.query("SET LOCAL ROLE anvione_finance_writer");
            await assert.rejects(
              c.query(
                "UPDATE finance_beneficiary_proposal SET state='pending' WHERE id=$1",
                [request],
              ),
              { code: "23514" },
            );
          } finally {
            await c.query("ROLLBACK");
            c.release();
          }
        },
      );
      await t.test(
        "missing event correlation rolls back profile and decision atomically",
        async () => {
          const request = randomUUID();
          await propose(preparer, request, id, 2, { ...profile, active: true });
          await assert.rejects(
            scoped(store.pool, reviewer, (c) =>
              c.query("SELECT finance_review_beneficiary($1,1,true,$2)", [
                request,
                "Synthetic evidence",
              ]),
            ),
            { code: "42501" },
          );
          assert.equal(
            (
              await run(reader, (c) =>
                c.query(
                  "SELECT state FROM finance_beneficiary_proposal WHERE id=$1",
                  [request],
                ),
              )
            ).rows[0].state,
            "pending",
          );
        },
      );
      await t.test(
        "HTTP validates profiles, isolates grants, paginates and binds detail routes to entity",
        async () => {
          await app.listen(4543, "127.0.0.1");
          async function headers(actor: Principal) {
            const token = await store.createSession(actor, randomUUID()),
              cookie = `anvi_dev_session=${token}`;
            const me = await (
              await fetch("http://127.0.0.1:4543/api/v1/me", {
                headers: { Cookie: cookie },
              })
            ).json();
            return {
              Cookie: cookie,
              Origin: store.config.APP_ORIGIN,
              "Content-Type": "application/json",
              "X-CSRF-Token": me.csrfToken,
            };
          }
          const makerHeaders = await headers(preparer),
            checkerHeaders = await headers(reviewer),
            readHeaders = await headers(reader),
            oldHeaders = await headers(oldReader);
          const url = `http://127.0.0.1:4543/api/v1/finance/entities/${entityId}`,
            request = randomUUID();
          const input = {
            requestId: request,
            beneficiaryId: null,
            expectedVersion: null,
            profile: { ...profile, displayName: "HTTP supplier" },
            rationale: "Synthetic HTTP reason",
            evidenceReference: "Synthetic HTTP evidence",
          };
          assert.equal(
            (await fetch(`${url}/beneficiaries`, { headers: oldHeaders }))
              .status,
            403,
          );
          assert.equal(
            (
              await fetch(`${url}/beneficiary-proposals`, {
                method: "POST",
                headers: readHeaders,
                body: JSON.stringify(input),
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${url}/beneficiary-proposals`, {
                method: "POST",
                headers: makerHeaders,
                body: JSON.stringify({ ...input, verified: true }),
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await fetch(`${url}/beneficiary-proposals`, {
                method: "POST",
                headers: makerHeaders,
                body: JSON.stringify(input),
              })
            ).status,
            201,
          );
          const decision = {
            expectedVersion: 1,
            approve: true,
            evidenceReference: "Synthetic HTTP review",
          };
          assert.equal(
            (
              await fetch(`${url}/beneficiary-proposals/${request}/decision`, {
                method: "POST",
                headers: makerHeaders,
                body: JSON.stringify(decision),
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${url}/beneficiary-proposals/${request}/decision`, {
                method: "POST",
                headers: checkerHeaders,
                body: JSON.stringify(decision),
              })
            ).status,
            201,
          );
          const first = await (
            await fetch(`${url}/beneficiaries?page=1&limit=1`, {
              headers: readHeaders,
            })
          ).json();
          const second = await (
            await fetch(`${url}/beneficiaries?page=2&limit=1`, {
              headers: readHeaders,
            })
          ).json();
          assert.equal(first.total, 2);
          assert.equal(first.items[0].profile.taxReference, undefined);
          assert.equal(first.items[0].profile.email, undefined);
          assert.equal(first.items[0].profile.address, undefined);
          assert.equal(second.total, 2);
          assert.notEqual(first.items[0].id, second.items[0].id);
          assert.equal(
            (
              await fetch(`${url}/beneficiaries/${request}`, {
                headers: readHeaders,
              })
            ).status,
            200,
          );
          assert.equal(
            (
              await fetch(
                `http://127.0.0.1:4543/api/v1/finance/entities/${otherEntity}/beneficiaries/${request}`,
                { headers: readHeaders },
              )
            ).status,
            403,
          );
          const history = await (
            await fetch(
              `${url}/beneficiary-proposals?beneficiaryId=${request}`,
              { headers: readHeaders },
            )
          ).json();
          assert.equal(history.total, 1);
          assert.equal(history.items[0].state, "applied");
        },
      );
      await t.test(
        "parallel approvals of competing changes apply exactly one profile version",
        async () => {
          const party = randomUUID();
          await propose(preparer, party);
          await decide(reviewer, party);
          const a = randomUUID(),
            b = randomUUID();
          await propose(preparer, a, party, 1, {
            ...profile,
            displayName: "Parallel A",
          });
          await propose(preparer, b, party, 1, {
            ...profile,
            displayName: "Parallel B",
          });
          const results = await Promise.allSettled([
            decide(reviewer, a),
            decide(reviewer, b),
          ]);
          assert.equal(
            results.filter((r) => r.status === "fulfilled").length,
            1,
          );
          const failed = results.find(
            (r) => r.status === "rejected",
          ) as PromiseRejectedResult;
          assert.equal(failed.reason.code, "40001");
          const loser = results[0]?.status === "rejected" ? a : b;
          await decide(reviewer, loser, false);
          assert.equal(
            (
              await run(reader, (c) =>
                c.query("SELECT version FROM finance_beneficiary WHERE id=$1", [
                  party,
                ]),
              )
            ).rows[0].version,
            2,
          );
        },
      );
      await t.test(
        "beneficiary mutations hold live grants until commit and reject after revocation",
        async () => {
          const actor = await grant(),
            membership = grants[grants.length - 1]!,
            request = randomUUID(),
            held = await store.pool.connect(),
            revoker = await checker.connect();
          try {
            await held.query("BEGIN");
            await setContext(held, actor);
            await held.query("SELECT set_config('app.request_id',$1,true)", [
              randomUUID(),
            ]);
            await held.query(
              "SELECT finance_propose_beneficiary($1,$2,NULL,NULL,$3,$4,$5)",
              [
                request,
                entityId,
                profile,
                "Synthetic lock reason",
                "Synthetic lock evidence",
              ],
            );
            await revoker.query("BEGIN");
            await revoker.query("SET LOCAL lock_timeout='150ms'");
            await assert.rejects(
              revoker.query("SELECT revoke_finance_access($1,1,$2)", [
                membership,
                randomUUID(),
              ]),
              { code: "55P03" },
            );
            await revoker.query("ROLLBACK");
            await held.query("COMMIT");
            await checker.query("SELECT revoke_finance_access($1,1,$2)", [
              membership,
              randomUUID(),
            ]);
            grants.pop();
            await assert.rejects(propose(actor, randomUUID()), {
              code: "42501",
            });
          } finally {
            await held.query("ROLLBACK");
            await revoker.query("ROLLBACK");
            held.release();
            revoker.release();
          }
        },
      );
      await t.test(
        "events contain ids only and revocation blocks pending review",
        async () => {
          const events = await admin.query(
            "SELECT action,target,actor_label FROM audit_event WHERE entity_id=$1",
            [entityId],
          );
          for (const row of events.rows)
            assert.equal(
              JSON.stringify(row).includes("Synthetic Private"),
              false,
            );
          const pending = randomUUID();
          await propose(preparer, pending, id, 2, { ...profile, active: true });
          await checker.query("SELECT revoke_finance_access($1,1,$2)", [
            grants[1],
            randomUUID(),
          ]);
          grants.splice(1, 1);
          await assert.rejects(decide(reviewer, pending), { code: "42501" });
        },
      );
    } finally {
      for (const id of grants)
        await checker.query("SELECT revoke_finance_access($1,1,$2)", [
          id,
          randomUUID(),
        ]);
      await app.close();
      await Promise.all([
        admin.end(),
        maker.end(),
        checker.end(),
        store.pool.end(),
      ]);
    }
  },
);
