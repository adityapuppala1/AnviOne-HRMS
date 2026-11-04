import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { makePool, scoped } from "../packages/database/src/index";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";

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
  "Finance privileged access: operator independence, scope and immediate revocation",
  { timeout: 90000 },
  async (t) => {
    const port = 4540;
    const config = readConfig({ ...process.env, API_PORT: String(port) });
    const { app, store } = await createApp(config);
    const admin = makePool(process.env.MIGRATION_DATABASE_URL!);
    const maker = makePool(process.env.FINANCE_OPERATOR_DATABASE_URL!);
    const checker = makePool(process.env.FINANCE_REVIEWER_DATABASE_URL!);
    await app.listen(port, "127.0.0.1");
    const maya = await store.resolveIdentity(
      "urn:anvione:local-demo",
      "maya-demo",
    );
    const issuer = "urn:anvione:synthetic-finance-test";
    const subject = randomUUID();
    const id = randomUUID();
    const actions = ["workspace.read", "accounting.read"];
    const requestParams = [
      id,
      maya.tenantId,
      maya.entityId,
      issuer,
      subject,
      "Synthetic Founder",
      "founder",
      actions,
      null,
      "synthetic identity evidence",
      "synthetic approval evidence",
    ];
    const requestSql =
      "SELECT request_finance_access($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result";
    let membershipId = "";
    let staleRequestId = "";
    try {
      await t.test(
        "ordinary runtime, HR and operator cannot self-approve",
        async () => {
          await assert.rejects(store.pool.query(requestSql, requestParams), {
            code: "42501",
          });
          await maker.query(requestSql, requestParams);
          await assert.rejects(
            maker.query("SELECT review_finance_access($1,true)", [id]),
            { code: "42501" },
          );
          await assert.rejects(checker.query(requestSql, requestParams), {
            code: "42501",
          });
          await assert.rejects(
            store.resolveIdentity(issuer, subject, { allowExternal: true }),
          );
        },
      );
      await t.test(
        "request replay is idempotent and changed payload conflicts",
        async () => {
          await maker.query(requestSql, requestParams);
          await assert.rejects(
            maker.query(
              requestSql,
              requestParams.map((x, index) =>
                index === 5 ? "Changed name" : x,
              ),
            ),
            { code: "23505" },
          );
        },
      );
      await t.test(
        "review creates a non-employee Founder and supports independent Super Admin users",
        async () => {
          const result = await checker.query(
            "SELECT review_finance_access($1,true) AS result",
            [id],
          );
          membershipId = result.rows[0].result.membershipId;
          await checker.query("SELECT review_finance_access($1,true)", [id]);
          const founder = await store.resolveIdentity(issuer, subject, {
            allowExternal: true,
          });
          assert.equal(founder.employeeId, null);
          assert.deepEqual(founder.roles, ["founder"]);
          for (let n = 0; n < 2; n++) {
            const req = randomUUID();
            await maker.query(requestSql, [
              req,
              maya.tenantId,
              maya.entityId,
              issuer,
              randomUUID(),
              "Synthetic Super Admin",
              "super_admin",
              actions,
              null,
              "identity checked",
              "approval checked",
            ]);
            await checker.query("SELECT review_finance_access($1,true)", [req]);
          }
          const count = await admin.query(
            "SELECT count(*) FROM finance_membership WHERE tenant_id=$1 AND role='super_admin'",
            [maya.tenantId],
          );
          assert.ok(Number(count.rows[0].count) >= 2);
        },
      );
      const founder = await store.resolveIdentity(issuer, subject, {
        allowExternal: true,
      });
      const token = await store.createSession(founder, randomUUID());
      const get = (path: string, cookie = token) =>
        fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
          headers: { Cookie: `anvi_dev_session=${cookie}` },
        });
      await t.test(
        "nonemployee Finance context has no HR record authority",
        async () => {
          for (const path of [
            "/employees",
            "/dashboard",
            "/profile/mine",
            "/profile/mine/history",
            "/expenses/mine",
            "/admin/permissions",
            "/audit-events",
            "/organization",
          ]) {
            assert.equal((await get(path)).status, 403, path);
          }
          const { rows } = await scoped(store.pool, founder, (client) =>
            client.query("SELECT id FROM employee"),
          );
          assert.deepEqual(rows, []);
        },
      );
      await t.test(
        "Finance workspace exposes only the explicitly granted entity",
        async () => {
          const response = await get("/finance/workspace");
          assert.equal(response.status, 200);
          const body = await response.json();
          assert.deepEqual(
            body.entities.map((entity: { id: string }) => entity.id),
            [maya.entityId],
          );
          assert.deepEqual(body.entities[0].actions, actions);
          assert.equal(body.cutoverApproach, "reviewed_opening_balances");
          assert.equal(
            (await get(`/finance/entities/${randomUUID()}/readiness`)).status,
            403,
          );
        },
      );
      await t.test(
        "all ordinary active roles are denied Finance regardless of other memberships",
        async () => {
          for (const role of [
            "employee",
            "manager",
            "hr_admin",
            "platform_admin",
            "auditor",
          ] as const) {
            assert.equal(
              await scoped(
                store.pool,
                { ...maya, role, roles: [role] },
                async (client) =>
                  (
                    await client.query(
                      "SELECT finance_can($1,'workspace.read') AS allowed",
                      [maya.entityId],
                    )
                  ).rows[0].allowed,
              ),
              false,
            );
          }
          const hrToken = await store.createSession(maya, randomUUID());
          assert.equal((await get("/finance/workspace", hrToken)).status, 403);
          assert.equal((await get("/finance/workspace", "")).status, 401);
        },
      );
      await t.test(
        "runtime and worker cannot read memberships or request evidence directly",
        async () => {
          await assert.rejects(
            store.pool.query("SELECT * FROM finance_membership"),
            { code: "42501" },
          );
          await assert.rejects(
            store.pool.query("SELECT * FROM finance_access_request"),
            { code: "42501" },
          );
          const worker = makePool(process.env.WORKER_DATABASE_URL!);
          try {
            await assert.rejects(
              worker.query("SELECT * FROM finance_membership"),
              { code: "42501" },
            );
          } finally {
            await worker.end();
          }
        },
      );
      await t.test(
        "membership expiry and deactivated identity reject stale contexts",
        async () => {
          await admin.query(
            "UPDATE finance_membership SET expires_at=now()-interval '1 second' WHERE id=$1",
            [membershipId],
          );
          assert.equal((await get("/finance/workspace")).status, 401);
          assert.equal(
            await scoped(
              store.pool,
              founder,
              async (client) =>
                (
                  await client.query(
                    "SELECT finance_can($1,'workspace.read') AS allowed",
                    [maya.entityId],
                  )
                ).rows[0].allowed,
            ),
            false,
          );
          await admin.query(
            "UPDATE finance_membership SET expires_at=NULL WHERE id=$1",
            [membershipId],
          );
          await admin.query(
            "UPDATE identity_binding SET active=false WHERE id=$1",
            [founder.actorId],
          );
          assert.equal(
            await scoped(
              store.pool,
              founder,
              async (client) =>
                (
                  await client.query(
                    "SELECT count(*) FROM finance_workspace_entities()",
                  )
                ).rows[0].count,
            ),
            "0",
          );
          await admin.query(
            "UPDATE identity_binding SET active=true WHERE id=$1",
            [founder.actorId],
          );
        },
      );
      await t.test(
        "active-role switching removes finance authority even when membership remains",
        async () => {
          const roleRequest = randomUUID();
          await maker.query(requestSql, [
            roleRequest,
            maya.tenantId,
            maya.entityId,
            "urn:anvione:local-demo",
            "maya-demo",
            "Synthetic HR Founder",
            "founder",
            actions,
            null,
            "synthetic identity verified",
            "synthetic scope approval",
          ]);
          const reviewed = await checker.query(
            "SELECT review_finance_access($1,true) AS result",
            [roleRequest],
          );
          try {
            const hrWithFinance = await store.resolveIdentity(
              "urn:anvione:local-demo",
              "maya-demo",
            );
            assert.ok(hrWithFinance.roles.includes("founder"));
            const ordinaryToken = await store.createSession(
              hrWithFinance,
              randomUUID(),
            );
            const elevated = await store.switchRole(
              await store.session(ordinaryToken),
              "founder",
              ordinaryToken,
              randomUUID(),
            );
            assert.equal(
              (await get("/finance/workspace", elevated)).status,
              200,
            );
            const ordinary = await store.switchRole(
              await store.session(elevated),
              "employee",
              elevated,
              randomUUID(),
            );
            assert.equal(
              (await get("/finance/workspace", ordinary)).status,
              403,
            );
            assert.equal(
              (await get("/finance/workspace", elevated)).status,
              401,
            );
          } finally {
            const membership = await admin.query(
              "SELECT version FROM finance_membership WHERE id=$1",
              [reviewed.rows[0].result.membershipId],
            );
            await checker.query("SELECT revoke_finance_access($1,$2,$3)", [
              reviewed.rows[0].result.membershipId,
              membership.rows[0].version,
              randomUUID(),
            ]);
          }
        },
      );
      await t.test(
        "revocation rejects a live session and stale direct context immediately",
        async () => {
          staleRequestId = randomUUID();
          await maker.query(
            requestSql,
            requestParams.map((value, index) =>
              index === 0 ? staleRequestId : value,
            ),
          );
          await checker.query("SELECT revoke_finance_access($1,1,$2)", [
            membershipId,
            randomUUID(),
          ]);
          assert.equal((await get("/finance/workspace")).status, 401);
          await assert.rejects(
            store.resolveIdentity(issuer, subject, { allowExternal: true }),
          );
          const allowed = await scoped(
            store.pool,
            founder,
            async (client) =>
              (
                await client.query(
                  "SELECT finance_can($1,'workspace.read') AS allowed",
                  [maya.entityId],
                )
              ).rows[0].allowed,
          );
          assert.equal(allowed, false);
          await assert.rejects(
            checker.query("SELECT revoke_finance_access($1,1,$2)", [
              membershipId,
              randomUUID(),
            ]),
            { code: "40001" },
          );
        },
      );
      await t.test("revocation cannot omit its expected version", async () => {
        const client = await checker.connect();
        try {
          await client.query("BEGIN");
          await assert.rejects(
            client.query("SELECT revoke_finance_access($1,NULL,$2)", [
              membershipId,
              randomUUID(),
            ]),
            { code: "40001" },
          );
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }
      });
      await t.test(
        "a request prepared before revocation cannot resurrect access",
        async () => {
          await assert.rejects(
            checker.query("SELECT review_finance_access($1,true)", [
              staleRequestId,
            ]),
            { code: "40001" },
          );
          assert.equal((await get("/finance/workspace")).status, 401);
        },
      );
      await t.test(
        "external identities require an explicit display identity",
        async () => {
          const client = await admin.connect();
          try {
            await client.query("BEGIN");
            await assert.rejects(
              client.query(
                "INSERT INTO identity_binding(id,tenant_id,entity_id,issuer,subject,roles,active) VALUES($1,$2,$3,$4,$5,ARRAY[]::text[],false)",
                [
                  randomUUID(),
                  maya.tenantId,
                  maya.entityId,
                  issuer,
                  randomUUID(),
                ],
              ),
              { code: "23514" },
            );
          } finally {
            await client.query("ROLLBACK");
            client.release();
          }
        },
      );
      await t.test(
        "access audit contains identifiers and statuses without evidence or values",
        async () => {
          const { rows } = await admin.query(
            "SELECT target,reason,details FROM audit_event WHERE request_id=$1",
            [id],
          );
          assert.ok(rows.length >= 2);
          assert.ok(
            rows.every(
              (r) =>
                r.target === id &&
                r.reason === null &&
                JSON.stringify(r.details ?? {}).indexOf("evidence") === -1,
            ),
          );
        },
      );
      await t.test(
        "renewing revoked access cannot revive the old session token",
        async () => {
          const freshRequest = randomUUID();
          await maker.query(
            requestSql,
            requestParams.map((value, index) =>
              index === 0 ? freshRequest : value,
            ),
          );
          const renewed = await checker.query(
            "SELECT review_finance_access($1,true) AS result",
            [freshRequest],
          );
          try {
            assert.equal((await get("/finance/workspace")).status, 401);
            const signedInAgain = await store.resolveIdentity(issuer, subject, {
              allowExternal: true,
            });
            const freshToken = await store.createSession(
              signedInAgain,
              randomUUID(),
            );
            assert.equal(
              (await get("/finance/workspace", freshToken)).status,
              200,
            );
          } finally {
            await checker.query("SELECT revoke_finance_access($1,$2,$3)", [
              membershipId,
              renewed.rows[0].result.version,
              randomUUID(),
            ]);
          }
        },
      );
      await t.test(
        "approval waiting behind revocation cannot restore the old grant",
        async () => {
          const raceSubject = randomUUID();
          const firstRequest = randomUUID();
          const params = [
            firstRequest,
            maya.tenantId,
            maya.entityId,
            issuer,
            raceSubject,
            "Synthetic race reviewer",
            "founder",
            actions,
            null,
            "identity evidence",
            "approval evidence",
          ];
          await maker.query(requestSql, params);
          const granted = await checker.query(
            "SELECT review_finance_access($1,true) AS result",
            [firstRequest],
          );
          const oldRequest = randomUUID();
          await maker.query(
            requestSql,
            params.map((value, index) => (index === 0 ? oldRequest : value)),
          );
          const revoker = await checker.connect();
          let decision: Promise<string> | undefined;
          try {
            await revoker.query("BEGIN");
            await revoker.query("SELECT revoke_finance_access($1,1,$2)", [
              granted.rows[0].result.membershipId,
              randomUUID(),
            ]);
            decision = checker
              .query("SELECT review_finance_access($1,true)", [oldRequest])
              .then(
                () => "unexpected approval",
                (error: { code: string }) => error.code,
              );
            let waited = false;
            for (let attempt = 0; attempt < 200; attempt++) {
              const locks = await admin.query(
                "SELECT count(*) FROM pg_stat_activity WHERE usename='anvione_finance_reviewer' AND wait_event_type='Lock' AND query LIKE 'SELECT review_finance_access%'",
              );
              if (Number(locks.rows[0].count) > 0) {
                waited = true;
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
            assert.equal(
              waited,
              true,
              "approval should wait for the membership lock",
            );
            await revoker.query("COMMIT");
            assert.equal(await decision, "40001");
          } finally {
            await revoker.query("ROLLBACK");
            revoker.release();
            await decision;
          }
        },
      );
    } finally {
      // Keep append-only approval/audit evidence; deactivate only this run's synthetic memberships.
      await admin.query(
        "UPDATE finance_membership SET active=false WHERE actor_id IN (SELECT id FROM identity_binding WHERE issuer=$1)",
        [issuer],
      );
      await app.close();
      await store.pool.end();
      await admin.end();
      await maker.end();
      await checker.end();
    }
  },
);
