import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { makePool, scoped, setContext } from "../packages/database/src/index";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";
import { FinanceStore } from "../apps/api/src/finance.store";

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
  "Finance accounting setup persists explicit masters with runtime isolation",
  { timeout: 90000 },
  async (t) => {
    const { app, store } = await createApp(
      readConfig({ ...process.env, API_PORT: "4541" }),
    );
    await app.listen(4541, "127.0.0.1");
    const admin = makePool(process.env.MIGRATION_DATABASE_URL!);
    const maker = makePool(process.env.FINANCE_OPERATOR_DATABASE_URL!);
    const checker = makePool(process.env.FINANCE_REVIEWER_DATABASE_URL!);
    const finance = new FinanceStore(store);
    const maya = await store.resolveIdentity(
      "urn:anvione:local-demo",
      "maya-demo",
    );
    const entityId = randomUUID(),
      otherEntity = randomUUID();
    const issuer = "urn:anvione:synthetic-accounting";
    const grants: string[] = [];
    async function grant(
      actions: string[],
      subject = randomUUID(),
      grantEntity = entityId,
    ) {
      const id = randomUUID();
      await maker.query(
        "SELECT request_finance_access($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [
          id,
          maya.tenantId,
          grantEntity,
          issuer,
          subject,
          "Synthetic accounting user",
          "founder",
          actions,
          null,
          "synthetic evidence",
          "synthetic approval",
        ],
      );
      const result = await checker.query(
        "SELECT review_finance_access($1,true) AS result",
        [id],
      );
      grants.push(result.rows[0].result.membershipId);
      return store.resolveIdentity(issuer, subject, { allowExternal: true });
    }
    try {
      await admin.query(
        "INSERT INTO legal_entity(id,tenant_id,name) VALUES($1,$3,'Synthetic accounting'),($2,$3,'Other synthetic accounting')",
        [entityId, otherEntity, maya.tenantId],
      );
      const writerSubject = randomUUID();
      await grant(["workspace.read"], writerSubject, otherEntity);
      const writer = await grant(
        ["workspace.read", "accounting.read", "accounting.manage"],
        writerSubject,
      );
      const writerMembershipId = grants[1];
      assert.equal(writer.entityId, otherEntity);
      const reader = await grant(["workspace.read", "accounting.read"]);
      const workspaceOnly = await grant(["workspace.read"]);
      const configRequestId = randomUUID();
      await t.test(
        "empty books have no inferred zero opening balances",
        async () => {
          const result = await finance.accounting(writer, entityId);
          assert.equal(result.config, null);
          assert.deepEqual(result.accounts, []);
          assert.equal(result.openingBalances, "pending_review");
          assert.equal(
            (await finance.readiness(writer, entityId)).accounting,
            "not_configured",
          );
        },
      );
      await t.test(
        "HR, read-only, cross-entity and cross-tenant contexts fail closed",
        async () => {
          assert.throws(() => finance.accounting(maya, entityId));
          await assert.rejects(
            finance.configure(reader, entityId, {
              currency: "INR",
              precision: 2,
            }),
          );
          await assert.rejects(
            finance.configure(writer, otherEntity, {
              currency: "INR",
              precision: 2,
            }),
          );
          await assert.rejects(
            finance.accounting({ ...writer, tenantId: randomUUID() }, entityId),
          );
          const result = await scoped(store.pool, reader, (c) =>
            c.query("SELECT * FROM finance_accounting_config"),
          );
          assert.equal(result.rowCount, 0);
        },
      );
      await t.test("account and period require adopted currency", async () => {
        await assert.rejects(
          finance.addAccount(writer, entityId, {
            code: "1000",
            name: "Bank",
            type: "asset",
            postable: true,
          }),
        );
        await assert.rejects(
          finance.addPeriod(writer, entityId, {
            name: "Opening",
            startsOn: "2026-01-01",
            endsOn: "2026-01-31",
          }),
        );
      });
      await t.test(
        "currency adoption persists exactly once and cannot be updated directly",
        async () => {
          const result = await finance.configure(
            writer,
            entityId,
            {
              currency: "INR",
              precision: 2,
            },
            configRequestId,
          );
          assert.deepEqual(result.config, { currency: "INR", precision: 2 });
          await assert.rejects(
            finance.configure(writer, entityId, {
              currency: "USD",
              precision: 2,
            }),
          );
          await assert.rejects(
            scoped(store.pool, writer, (c) =>
              c.query(
                "UPDATE finance_accounting_config SET currency='USD' WHERE entity_id=$1",
                [entityId],
              ),
            ),
            { code: "42501" },
          );
        },
      );
      await t.test("accounts are classified, scoped and unique", async () => {
        const input = {
          code: "1000",
          name: "Synthetic bank",
          type: "asset" as const,
          postable: true,
        };
        await finance.addAccount(writer, entityId, input);
        await assert.rejects(finance.addAccount(writer, entityId, input));
        await assert.rejects(
          scoped(store.pool, reader, (c) =>
            c.query(
              "INSERT INTO finance_account(tenant_id,entity_id,code,name,type,postable,created_by) VALUES($1,$2,'hack','Fake','asset',true,$3)",
              [writer.tenantId, entityId, reader.actorId],
            ),
          ),
          { code: "42501" },
        );
        assert.equal(
          (await finance.accounting(reader, entityId)).accounts.length,
          1,
        );
      });
      await t.test(
        "HTTP enforces CSRF, strict input, read-only actions and request correlation",
        async () => {
          const token = await store.createSession(writer, randomUUID());
          const base = "http://127.0.0.1:4541/api/v1";
          const cookie = `anvi_dev_session=${token}`;
          const me = await (
            await fetch(`${base}/me`, { headers: { Cookie: cookie } })
          ).json();
          const post = (body: unknown, csrf = true) =>
            fetch(`${base}/finance/entities/${entityId}/accounting/config`, {
              method: "POST",
              headers: {
                Cookie: cookie,
                Origin: store.config.APP_ORIGIN,
                "Content-Type": "application/json",
                ...(csrf ? { "X-CSRF-Token": me.csrfToken } : {}),
              },
              body: JSON.stringify(body),
            });
          assert.equal(
            (await post({ currency: "INR", precision: 2 }, false)).status,
            403,
          );
          assert.equal(
            (await post({ currency: "INR", precision: 2, unknown: true }))
              .status,
            400,
          );
          assert.equal(
            (await post({ currency: "INR", precision: 2 })).status,
            409,
          );
          const audit = await admin.query(
            "SELECT request_id FROM audit_event WHERE entity_id=$1 AND action='finance_accounting_config.created'",
            [entityId],
          );
          assert.equal(audit.rows[0].request_id, configRequestId);
          const saved = await fetch(
            `${base}/finance/entities/${entityId}/accounting/accounts`,
            {
              method: "POST",
              headers: {
                Cookie: cookie,
                Origin: store.config.APP_ORIGIN,
                "Content-Type": "application/json",
                "X-CSRF-Token": me.csrfToken,
              },
              body: JSON.stringify({
                code: "3000",
                name: "Synthetic capital",
                type: "equity",
                postable: true,
              }),
            },
          );
          assert.equal(saved.status, 201);
          const accountId = (await saved.json()).accounts.find(
            (a: { code: string }) => a.code === "3000",
          ).id;
          const correlated = await admin.query(
            "SELECT request_id,created_by FROM audit_event a JOIN finance_account f ON f.id::text=a.target WHERE f.id=$1",
            [accountId],
          );
          assert.equal(
            correlated.rows[0].request_id,
            saved.headers.get("X-Request-Id"),
          );
          assert.equal(correlated.rows[0].created_by, writer.actorId);
          assert.equal(
            (await finance.readiness(workspaceOnly, entityId)).accounting,
            "not_permitted",
          );
        },
      );
      await t.test(
        "concurrent overlapping periods permit exactly one commit",
        async () => {
          const results = await Promise.allSettled([
            finance.addPeriod(writer, entityId, {
              name: "First",
              startsOn: "2026-01-01",
              endsOn: "2026-01-31",
            }),
            finance.addPeriod(writer, entityId, {
              name: "Second",
              startsOn: "2026-01-15",
              endsOn: "2026-02-15",
            }),
          ]);
          assert.equal(
            results.filter((r) => r.status === "fulfilled").length,
            1,
          );
          assert.equal(
            (await finance.accounting(writer, entityId)).periods.length,
            1,
          );
          await finance.addPeriod(writer, entityId, {
            name: "Transition",
            startsOn: "2026-03-01",
            endsOn: "2026-03-07",
          });
          assert.equal(
            (await finance.readiness(writer, entityId)).accounting,
            "masters_configured",
          );
        },
      );
      await t.test(
        "direct invalid state, period edits and deletes are denied",
        async () => {
          await assert.rejects(
            scoped(store.pool, writer, (c) =>
              c.query(
                "INSERT INTO finance_period(tenant_id,entity_id,name,starts_on,ends_on,state,created_by) VALUES($1,$2,'Closed bypass','2027-01-01','2027-01-31','closed',$3)",
                [writer.tenantId, entityId, writer.actorId],
              ),
            ),
            { code: "23514" },
          );
          for (const sql of [
            "DELETE FROM finance_account",
            "UPDATE finance_period SET starts_on=starts_on+1",
          ])
            await assert.rejects(
              scoped(store.pool, writer, (c) => c.query(sql)),
              { code: "42501" },
            );
        },
      );
      await t.test(
        "audit and outbox contain ids only and failed transactions leave neither",
        async () => {
          const audit = await admin.query(
            "SELECT action,details,reason,actor_label FROM audit_event WHERE entity_id=$1",
            [entityId],
          );
          const setupEvents = audit.rows.filter((r) =>
            r.action.endsWith(".created"),
          );
          assert.equal(setupEvents.length, 5);
          for (const row of setupEvents) {
            assert.deepEqual(row.details, {});
            assert.equal(row.reason, null);
            assert.equal(row.actor_label, "Finance user");
          }
          const outbox = await admin.query(
            "SELECT count(*) FROM outbox_event WHERE entity_id=$1",
            [entityId],
          );
          assert.equal(Number(outbox.rows[0].count), 5);
        },
      );
      await t.test(
        "populated masters reject stale tenant, ungranted entity and read-only direct writes",
        async () => {
          for (const table of [
            "finance_accounting_config",
            "finance_account",
            "finance_period",
          ]) {
            assert.ok(
              (
                await scoped(store.pool, writer, (c) =>
                  c.query(`SELECT * FROM ${table} WHERE entity_id=$1`, [
                    entityId,
                  ]),
                )
              ).rowCount! > 0,
            );
            assert.equal(
              (
                await scoped(store.pool, writer, (c) =>
                  c.query(`SELECT * FROM ${table} WHERE entity_id=$1`, [
                    otherEntity,
                  ]),
                )
              ).rowCount,
              0,
            );
            assert.equal(
              (
                await scoped(
                  store.pool,
                  { ...writer, tenantId: randomUUID() },
                  (c) => c.query(`SELECT * FROM ${table}`),
                )
              ).rowCount,
              0,
            );
            assert.equal(
              (
                await scoped(store.pool, workspaceOnly, (c) =>
                  c.query(`SELECT * FROM ${table}`),
                )
              ).rowCount,
              0,
            );
          }
          await assert.rejects(
            scoped(store.pool, writer, (c) =>
              c.query(
                "INSERT INTO finance_account(tenant_id,entity_id,code,name,type,postable,created_by) VALUES($1,$2,'wrong','Wrong scope','asset',true,$3)",
                [randomUUID(), entityId, writer.actorId],
              ),
            ),
            { code: "42501" },
          );
        },
      );
      await t.test(
        "snapshot-started REPEATABLE READ transactions cannot overlap periods",
        async () => {
          const first = await store.pool.connect(),
            second = await store.pool.connect();
          try {
            for (const c of [first, second]) {
              await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
              await setContext(c, writer);
              await c.query("SELECT set_config('app.request_id',$1,true)", [
                randomUUID(),
              ]);
              await c.query("SELECT count(*) FROM finance_period");
            }
            const sql =
              "INSERT INTO finance_period(tenant_id,entity_id,name,starts_on,ends_on,created_by) VALUES($1,$2,$3,'2030-01-01','2030-01-31',$4)";
            await first.query(sql, [
              writer.tenantId,
              entityId,
              "Snapshot first",
              writer.actorId,
            ]);
            await first.query("COMMIT");
            await assert.rejects(
              second.query(sql, [
                writer.tenantId,
                entityId,
                "Snapshot second",
                writer.actorId,
              ]),
              { code: "23P01" },
            );
          } finally {
            await first.query("ROLLBACK");
            await second.query("ROLLBACK");
            first.release();
            second.release();
          }
        },
      );
      await t.test("revoked grant blocks stale direct contexts", async () => {
        const id = writerMembershipId;
        await checker.query("SELECT revoke_finance_access($1,1,$2)", [
          id,
          randomUUID(),
        ]);
        await assert.rejects(
          finance.configure(writer, entityId, {
            currency: "EUR",
            precision: 2,
          }),
        );
        const result = await scoped(store.pool, writer, (c) =>
          c.query("SELECT * FROM finance_account"),
        );
        assert.equal(result.rowCount, 0);
      });
    } finally {
      await admin.query(
        "UPDATE finance_membership SET active=false WHERE id=ANY($1::uuid[])",
        [grants],
      );
      await Promise.all([
        admin.end(),
        maker.end(),
        checker.end(),
        app.close(),
        store.pool.end(),
      ]);
    }
  },
);
