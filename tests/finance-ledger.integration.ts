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
import { FinanceStore } from "../apps/api/src/finance.store";
import { FinanceLedgerStore } from "../apps/api/src/finance-ledger.store";
import { toMinorUnits } from "../packages/contracts/src/finance-money";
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
  "Reviewed Finance masters and ledger boundaries",
  { timeout: 120000 },
  async (t) => {
    const { app, store } = await createApp(
      readConfig({ ...process.env, API_PORT: "4542" }),
    );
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
    const grants: string[] = [];
    async function grant(
      actions = ["workspace.read", "accounting.read", "accounting.manage"],
      targetEntity = entityId,
    ) {
      const id = randomUUID(),
        subject = randomUUID(),
        issuer = "urn:anvione:synthetic-ledger";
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
    const proposalSql =
      "SELECT finance_propose_master($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS result";
    const decide = (
      actor: Principal,
      id: string,
      approve = true,
      version = 1,
      evidence = "synthetic decision reference",
    ) =>
      run(actor, (c) =>
        c.query("SELECT finance_review_master($1,$2,$3,$4) AS result", [
          id,
          version,
          approve,
          evidence,
        ]),
      );
    try {
      await admin.query(
        "INSERT INTO legal_entity(id,tenant_id,name) VALUES($1,$3,'Synthetic ledger'),($2,$3,'Other synthetic ledger')",
        [entityId, otherEntity, maya.tenantId],
      );
      const preparer = await grant(),
        reviewer = await grant(),
        reader = await grant(["workspace.read", "accounting.read"]);
      await finance.configure(preparer, entityId, {
        currency: "INR",
        precision: 2,
      });
      const initial = await finance.addAccount(preparer, entityId, {
        code: "1000",
        name: "Synthetic bank",
        type: "asset",
        postable: true,
      });
      const accountId = initial.accounts[0]!.id;
      const params = (id: string, name = "Reviewed bank") => [
        id,
        entityId,
        "account",
        accountId,
        1,
        name,
        false,
        null,
        null,
        [],
        "Synthetic correction rationale",
        "synthetic evidence reference",
      ];
      let correctionId = "";
      await t.test(
        "account correction requires a separate reviewer and preserves canonical classification",
        async () => {
          correctionId = randomUUID();
          await run(preparer, (c) =>
            c.query(proposalSql, params(correctionId)),
          );
          await assert.rejects(decide(preparer, correctionId), {
            code: "42501",
          });
          assert.equal(
            (await finance.accounting(preparer, entityId)).accounts[0]!.name,
            "Synthetic bank",
          );
          await decide(reviewer, correctionId);
          const result = await finance.accounting(preparer, entityId);
          assert.equal(result.accounts[0]!.name, "Reviewed bank");
          assert.equal(result.accounts[0]!.active, false);
          assert.equal(result.accounts[0]!.code, "1000");
          assert.equal(result.accounts[0]!.type, "asset");
        },
      );
      await t.test(
        "completed decisions replay exactly, stale proposals conflict and direct updates stay forbidden",
        async () => {
          await decide(reviewer, correctionId);
          await assert.rejects(decide(reviewer, correctionId, false), {
            code: "40001",
          });
          await assert.rejects(
            run(preparer, (c) => c.query(proposalSql, params(randomUUID()))),
            { code: "40001" },
          );
          await assert.rejects(
            run(preparer, (c) =>
              c.query("UPDATE finance_account SET active=true WHERE id=$1", [
                accountId,
              ]),
            ),
            { code: "42501" },
          );
          await assert.rejects(
            run(reader, (c) => c.query(proposalSql, params(randomUUID()))),
            { code: "42501" },
          );
        },
      );
      await t.test(
        "account revisions retain the before and after state without allowing direct edits",
        async () => {
          const id = randomUUID();
          await run(preparer, (c) =>
            c.query(proposalSql, [
              id,
              entityId,
              "account",
              accountId,
              2,
              "Reactivated bank",
              true,
              null,
              null,
              [],
              "Synthetic reactivation rationale",
              "synthetic evidence reference",
            ]),
          );
          await decide(reviewer, id);
          const history = await run(reader, (c) =>
            c.query(
              "SELECT version,name,active FROM finance_account_revision WHERE account_id=$1 AND version>=2 ORDER BY version",
              [accountId],
            ),
          );
          assert.deepEqual(history.rows, [
            { version: 2, name: "Reviewed bank", active: false },
            { version: 3, name: "Reactivated bank", active: true },
          ]);
          await assert.rejects(
            run(preparer, (c) =>
              c.query(
                "DELETE FROM finance_account_revision WHERE account_id=$1",
                [accountId],
              ),
            ),
            { code: "42501" },
          );
        },
      );
      let fiscalId = "";
      await t.test(
        "fiscal-year adoption reviews explicit contiguous period relationships",
        async () => {
          const setup = await finance.addPeriod(preparer, entityId, {
            name: "Transition",
            startsOn: "2026-01-01",
            endsOn: "2026-01-31",
          });
          fiscalId = randomUUID();
          const fiscalParams = [
            fiscalId,
            entityId,
            "fiscal_year",
            null,
            null,
            "Synthetic transition",
            null,
            "2026-01-01",
            "2026-01-31",
            [setup.periods[0]!.id],
            "Synthetic adopted calendar rationale",
            "synthetic calendar evidence",
          ];
          await run(preparer, (c) => c.query(proposalSql, fiscalParams));
          await assert.rejects(decide(preparer, fiscalId), { code: "42501" });
          await decide(reviewer, fiscalId);
          const year = await run(preparer, (c) =>
            c.query("SELECT id FROM finance_fiscal_year WHERE entity_id=$1", [
              entityId,
            ]),
          );
          assert.equal(year.rows[0].id, fiscalId);
          await assert.rejects(
            run(preparer, (c) =>
              c.query(
                proposalSql,
                fiscalParams.map((v, i) =>
                  i === 0 ? randomUUID() : i === 5 ? "Duplicate year" : v,
                ),
              ),
            ),
          );
        },
      );
      await t.test(
        "HTTP exposes strict reviewed-master requests and separate decisions",
        async () => {
          await app.listen(4542, "127.0.0.1");
          const session = async (actor: Principal) => {
            const token = await store.createSession(actor, randomUUID());
            const cookie = `anvi_dev_session=${token}`;
            const me = await (
              await fetch("http://127.0.0.1:4542/api/v1/me", {
                headers: { Cookie: cookie },
              })
            ).json();
            return {
              Cookie: cookie,
              Origin: store.config.APP_ORIGIN,
              "Content-Type": "application/json",
              "X-CSRF-Token": me.csrfToken,
            };
          };
          const makerHeaders = await session(preparer),
            checkerHeaders = await session(reviewer);
          const url = `http://127.0.0.1:4542/api/v1/finance/entities/${entityId}`;
          const list = await fetch(`${url}/reviews`, { headers: makerHeaders });
          assert.equal(list.status, 200);
          const id = randomUUID();
          const response = await fetch(`${url}/account-proposals`, {
            method: "POST",
            headers: makerHeaders,
            body: JSON.stringify({
              requestId: id,
              accountId,
              expectedVersion: 3,
              name: "API reviewed bank",
              active: true,
              rationale: "Synthetic API correction",
              evidenceReference: "synthetic API evidence",
            }),
          });
          assert.equal(response.status, 201);
          const body = JSON.stringify({
            expectedVersion: 1,
            approve: true,
            evidenceReference: "synthetic API decision",
          });
          assert.equal(
            (
              await fetch(`${url}/proposals/${id}/decision`, {
                method: "POST",
                headers: makerHeaders,
                body,
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${url}/proposals/${id}/decision`, {
                method: "POST",
                headers: checkerHeaders,
                body,
              })
            ).status,
            201,
          );
          const current = await (
            await fetch(`${url}/accounting`, { headers: makerHeaders })
          ).json();
          assert.equal(current.accounts[0].name, "API reviewed bank");
          assert.equal(current.accounts[0].version, 4);
        },
      );
      await t.test(
        "master history, private event emitter and cross-scope tables fail closed",
        async () => {
          for (const table of [
            "finance_master_proposal",
            "finance_proposal_period",
            "finance_fiscal_year",
            "finance_fiscal_period",
            "finance_account_revision",
          ]) {
            const hidden = await run(
              { ...reader, tenantId: randomUUID() },
              (c) => c.query(`SELECT * FROM ${table}`),
            );
            assert.equal(hidden.rowCount, 0);
            const other = await run(reader, (c) =>
              c.query(`SELECT * FROM ${table} WHERE entity_id=$1`, [
                otherEntity,
              ]),
            );
            assert.equal(other.rowCount, 0);
            await assert.rejects(
              run(preparer, (c) => c.query(`DELETE FROM ${table}`)),
              { code: "42501" },
            );
          }
          await assert.rejects(
            run(preparer, (c) =>
              c.query("SELECT finance_emit($1,'finance.master_applied',$2,1)", [
                entityId,
                randomUUID(),
              ]),
            ),
            { code: "42501" },
          );
          const events = (
            await admin.query(
              "SELECT action,details,reason,actor_label FROM audit_event WHERE entity_id=$1 AND action LIKE 'finance.master_%'",
              [entityId],
            )
          ).rows;
          assert.equal(events.length, 8);
          for (const event of events) {
            assert.deepEqual(event.details, {});
            assert.equal(event.reason, null);
            assert.equal(event.actor_label, "Finance user");
          }
          const receipts = await admin.query(
            "SELECT count(*)::int AS n FROM outbox_event WHERE entity_id=$1 AND event_type LIKE 'finance.master_%'",
            [entityId],
          );
          assert.equal(receipts.rows[0].n, 8);
        },
      );
      await t.test(
        "gapped calendar coverage is rejected and rejected proposals create no fiscal year",
        async () => {
          await finance.addPeriod(preparer, entityId, {
            name: "Gap first",
            startsOn: "2026-02-01",
            endsOn: "2026-02-07",
          });
          let setup = await finance.addPeriod(preparer, entityId, {
            name: "Gap second",
            startsOn: "2026-02-09",
            endsOn: "2026-02-28",
          });
          const periods = setup.periods
            .filter((p) => p.name.startsWith("Gap"))
            .map((p) => p.id);
          await assert.rejects(
            run(preparer, (c) =>
              c.query(proposalSql, [
                randomUUID(),
                entityId,
                "fiscal_year",
                null,
                null,
                "Gapped calendar",
                null,
                "2026-02-01",
                "2026-02-28",
                periods,
                "Synthetic gap review",
                "synthetic evidence",
              ]),
            ),
            { code: "22023" },
          );
          setup = await finance.addPeriod(preparer, entityId, {
            name: "Rejected year period",
            startsOn: "2026-03-01",
            endsOn: "2026-03-31",
          });
          const period = setup.periods.find(
            (p) => p.name === "Rejected year period",
          )!;
          const id = randomUUID();
          await run(preparer, (c) =>
            c.query(proposalSql, [
              id,
              entityId,
              "fiscal_year",
              null,
              null,
              "Rejected calendar",
              null,
              "2026-03-01",
              "2026-03-31",
              [period.id],
              "Synthetic rejection review",
              "synthetic evidence",
            ]),
          );
          await decide(reviewer, id, false);
          await decide(reviewer, id, false);
          assert.equal(
            (
              await run(reader, (c) =>
                c.query("SELECT id FROM finance_fiscal_year WHERE id=$1", [id]),
              )
            ).rowCount,
            0,
          );
        },
      );
      await t.test(
        "concurrent independent decisions have one winner and stale grants cannot decide",
        async () => {
          const third = await grant();
          const id = randomUUID();
          await run(preparer, (c) =>
            c.query(proposalSql, [
              id,
              entityId,
              "account",
              accountId,
              4,
              "Concurrent reviewed bank",
              true,
              null,
              null,
              [],
              "Synthetic concurrent review",
              "synthetic evidence",
            ]),
          );
          const results = await Promise.allSettled([
            decide(reviewer, id),
            decide(third, id),
          ]);
          assert.equal(
            results.filter((r) => r.status === "fulfilled").length,
            1,
          );
          const next = randomUUID();
          await run(preparer, (c) =>
            c.query(proposalSql, [
              next,
              entityId,
              "account",
              accountId,
              5,
              "Revocation review",
              true,
              null,
              null,
              [],
              "Synthetic revocation review",
              "synthetic evidence",
            ]),
          );
          await checker.query("SELECT revoke_finance_access($1,1,$2)", [
            grants.at(-1),
            randomUUID(),
          ]);
          await assert.rejects(decide(third, next), { code: "42501" });
          await decide(reviewer, next, false);
        },
      );
      await t.test(
        "persistent journals enforce opening review, exact posting, reversals and close locks",
        async (t) => {
          const journalMaker = await grant([
            "workspace.read",
            "accounting.read",
            "journal.prepare",
            "journal.post",
          ]);
          const journalReviewer = await grant([
            "workspace.read",
            "accounting.read",
            "journal.post",
            "period.close",
          ]);
          const equity = (
            await finance.addAccount(preparer, entityId, {
              code: "3000",
              name: "Synthetic equity",
              type: "equity",
              postable: true,
            })
          ).accounts.find((a) => a.code === "3000")!.id;
          const periodId = (
            await finance.accounting(preparer, entityId)
          ).periods.find((p) => p.name === "Transition")!.id;
          const lines = (value: string) =>
            JSON.stringify([
              { accountId, debit: value, credit: "0" },
              { accountId: equity, debit: "0", credit: value },
            ]);
          const prepare = (
            actor: Principal,
            source: string,
            type = "manual_journal",
            amount = "1.00",
            date = "2026-01-02",
            zero = false,
          ) =>
            run(actor, (c) =>
              c.query(
                "SELECT finance_prepare_journal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result",
                [
                  entityId,
                  periodId,
                  "INR",
                  date,
                  type,
                  source,
                  1,
                  "synthetic journal evidence",
                  zero ? "[]" : lines(amount),
                  zero,
                  null,
                ],
              ),
            );
          const post = (actor: Principal, id: string, version = 1) =>
            run(actor, (c) =>
              c.query("SELECT finance_post_journal($1,$2,$3) AS result", [
                id,
                version,
                "synthetic posting evidence",
              ]),
            );
          const withdraw = (id: string) =>
            run(journalMaker, (c) =>
              c.query("SELECT finance_withdraw_journal($1,1,$2)", [
                id,
                "synthetic withdrawal evidence",
              ]),
            );
          let opening = "",
            manual = "";
          await t.test(
            "balanced drafts persist once, bind the preparer and require a distinct poster",
            async () => {
              const source = randomUUID();
              opening = (
                await prepare(
                  journalMaker,
                  source,
                  "opening_balance",
                  "100.00",
                  "2026-01-01",
                )
              ).rows[0].result.id;
              assert.equal(
                (
                  await prepare(
                    journalMaker,
                    source,
                    "opening_balance",
                    "100.0",
                    "2026-01-01",
                  )
                ).rows[0].result.id,
                opening,
              );
              await assert.rejects(
                prepare(
                  journalMaker,
                  source,
                  "opening_balance",
                  "101.00",
                  "2026-01-01",
                ),
                { code: "40001" },
              );
              await assert.rejects(post(journalMaker, opening), {
                code: "42501",
              });
              manual = (
                await prepare(
                  journalMaker,
                  randomUUID(),
                  "manual_journal",
                  "20.00",
                )
              ).rows[0].result.id;
              await assert.rejects(post(journalReviewer, manual), {
                code: "22023",
              });
              await post(journalReviewer, opening);
              await post(journalReviewer, opening);
              await post(journalReviewer, manual);
              const header = await run(reader, (c) =>
                c.query(
                  "SELECT prepared_by,posted_by,version,status FROM finance_journal WHERE id=$1",
                  [opening],
                ),
              );
              assert.deepEqual(header.rows[0], {
                prepared_by: journalMaker.actorId,
                posted_by: journalReviewer.actorId,
                version: 2,
                status: "posted",
              });
            },
          );
          await t.test(
            "scale, amount, currency, source version and cross-scope references reject atomically",
            async () => {
              for (const value of ["1.001", "NaN", "Infinity", "-1", "1e2"])
                await assert.rejects(
                  prepare(journalMaker, randomUUID(), "manual_journal", value),
                  { code: "22023" },
                );
              await assert.rejects(
                run(journalMaker, (c) =>
                  c.query(
                    "SELECT finance_prepare_journal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
                    [
                      entityId,
                      periodId,
                      "USD",
                      "2026-01-02",
                      "manual_journal",
                      randomUUID(),
                      1,
                      "synthetic evidence",
                      lines("1.00"),
                      false,
                      null,
                    ],
                  ),
                ),
                { code: "22023" },
              );
              await assert.rejects(
                run(journalMaker, (c) =>
                  c.query(
                    "SELECT finance_prepare_journal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
                    [
                      otherEntity,
                      periodId,
                      "INR",
                      "2026-01-02",
                      "manual_journal",
                      randomUUID(),
                      1,
                      "synthetic evidence",
                      lines("1.00"),
                      false,
                      null,
                    ],
                  ),
                ),
                { code: "42501" },
              );
              const bad = JSON.stringify([
                { accountId, debit: "1.00", credit: "0" },
                { accountId: equity, debit: "0", credit: "2.00" },
              ]);
              await assert.rejects(
                run(journalMaker, (c) =>
                  c.query(
                    "SELECT finance_prepare_journal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
                    [
                      entityId,
                      periodId,
                      "INR",
                      "2026-01-02",
                      "manual_journal",
                      randomUUID(),
                      1,
                      "synthetic evidence",
                      bad,
                      false,
                      null,
                    ],
                  ),
                ),
                { code: "22023" },
              );
              for (const table of ["finance_journal", "finance_journal_line"]) {
                await assert.rejects(
                  run(journalMaker, (c) => c.query(`DELETE FROM ${table}`)),
                  { code: "42501" },
                );
                await assert.rejects(
                  run(journalMaker, (c) =>
                    c.query(`UPDATE ${table} SET entity_id=$1`, [otherEntity]),
                  ),
                  { code: "42501" },
                );
              }
            },
          );
          await t.test(
            "database posting guard rejects unbalanced private-channel drafts and immutable edits",
            async () => {
              const id = (await prepare(journalMaker, randomUUID())).rows[0]
                .result.id;
              const c = await admin.connect();
              try {
                await c.query("BEGIN");
                await setContext(c, journalMaker);
                await c.query("SET LOCAL ROLE anvione_finance_writer");
                await c.query(
                  "INSERT INTO finance_journal_line(tenant_id,entity_id,journal_id,position,account_id,account_version,debit,credit) SELECT tenant_id,entity_id,$1,3,id,version,1.00,0.00 FROM finance_account WHERE id=$2",
                  [id, accountId],
                );
                await setContext(c, journalReviewer);
                await c.query("SELECT set_config('app.request_id',$1,true)", [
                  randomUUID(),
                ]);
                await assert.rejects(
                  c.query("SELECT finance_post_journal($1,1,$2)", [
                    id,
                    "synthetic adversarial evidence",
                  ]),
                  { code: "22023" },
                );
                await c.query("ROLLBACK");
                await c.query("BEGIN");
                await setContext(c, journalReviewer);
                await c.query("SET LOCAL ROLE anvione_finance_writer");
                await assert.rejects(
                  c.query(
                    "UPDATE finance_journal SET evidence_reference='tamper attempt' WHERE id=$1",
                    [opening],
                  ),
                  { code: "23514" },
                );
              } finally {
                await c.query("ROLLBACK");
                c.release();
              }
              const original = await run(reader, (c) =>
                c.query(
                  "SELECT count(*)::int AS n FROM finance_journal_line WHERE journal_id=$1",
                  [id],
                ),
              );
              assert.equal(original.rows[0].n, 2);
              await withdraw(id);
            },
          );
          await t.test(
            "account state/version changes invalidate prepared snapshots",
            async () => {
              const draft = (await prepare(journalMaker, randomUUID())).rows[0]
                .result.id;
              let account = (
                await finance.accounting(preparer, entityId)
              ).accounts.find((a) => a.id === accountId)!;
              let id = randomUUID();
              await run(preparer, (c) =>
                c.query(proposalSql, [
                  id,
                  entityId,
                  "account",
                  accountId,
                  account.version,
                  account.name,
                  false,
                  null,
                  null,
                  [],
                  "Synthetic state review",
                  "synthetic evidence",
                ]),
              );
              await decide(reviewer, id);
              await assert.rejects(prepare(journalMaker, randomUUID()), {
                code: "22023",
              });
              account = (
                await finance.accounting(preparer, entityId)
              ).accounts.find((a) => a.id === accountId)!;
              id = randomUUID();
              await run(preparer, (c) =>
                c.query(proposalSql, [
                  id,
                  entityId,
                  "account",
                  accountId,
                  account.version,
                  account.name,
                  true,
                  null,
                  null,
                  [],
                  "Synthetic reactivation",
                  "synthetic evidence",
                ]),
              );
              await decide(reviewer, id);
              await assert.rejects(post(journalReviewer, draft), {
                code: "40001",
              });
              await withdraw(draft);
            },
          );
          await t.test(
            "linked reversal preserves original history and derives inverse lines",
            async () => {
              const reversal = (
                await run(journalMaker, (c) =>
                  c.query(
                    "SELECT finance_reverse_journal($1,$2,$3,$4) AS result",
                    [
                      manual,
                      periodId,
                      "2026-01-03",
                      "synthetic reversal evidence",
                    ],
                  ),
                )
              ).rows[0].result.id;
              await post(journalReviewer, reversal);
              const original = await run(reader, (c) =>
                c.query("SELECT status FROM finance_journal WHERE id=$1", [
                  manual,
                ]),
              );
              assert.equal(original.rows[0].status, "posted");
              const linked = await run(reader, (c) =>
                c.query("SELECT reversal_of FROM finance_journal WHERE id=$1", [
                  reversal,
                ]),
              );
              assert.equal(linked.rows[0].reversal_of, manual);
            },
          );
          await t.test(
            "source and posting retries create one journal and one event",
            async () => {
              const source = randomUUID();
              const prepared = await Promise.all([
                prepare(journalMaker, source),
                prepare(journalMaker, source),
              ]);
              const id = prepared[0].rows[0].result.id;
              assert.equal(prepared[1].rows[0].result.id, id);
              await Promise.all([
                post(journalReviewer, id),
                post(journalReviewer, id),
              ]);
              const events = await admin.query(
                "SELECT count(*)::int AS n FROM audit_event WHERE action='finance.journal_posted' AND target=$1",
                [id],
              );
              assert.equal(events.rows[0].n, 1);
            },
          );
          await t.test(
            "posting and closure serialize without posting into a closed period",
            async () => {
              const id = (
                await prepare(
                  journalMaker,
                  randomUUID(),
                  "manual_journal",
                  "40.00",
                )
              ).rows[0].result.id;
              const close = () =>
                run(journalReviewer, (c) =>
                  c.query("SELECT finance_close_period($1,1,$2) AS result", [
                    periodId,
                    "synthetic close evidence",
                  ]),
                );
              const results = await Promise.allSettled([
                post(journalReviewer, id),
                close(),
              ]);
              assert.equal(results[0].status, "fulfilled");
              if (results[1].status === "rejected") await close();
              await assert.rejects(prepare(journalMaker, randomUUID()), {
                code: "22023",
              });
              const balance = await run(reader, (c) =>
                c.query(
                  "SELECT sum(l.debit-l.credit)::text AS net FROM finance_journal_line l JOIN finance_journal j ON j.id=l.journal_id WHERE j.entity_id=$1 AND j.status='posted'",
                  [entityId],
                ),
              );
              assert.equal(balance.rows[0].net, "0.00");
              const bank = await run(reader, (c) =>
                c.query(
                  "SELECT sum(l.debit-l.credit)::text AS net FROM finance_journal_line l JOIN finance_journal j ON j.id=l.journal_id WHERE j.entity_id=$1 AND j.status='posted' AND l.account_id=$2",
                  [entityId, accountId],
                ),
              );
              assert.equal(bank.rows[0].net, "141.00");
            },
          );
          await t.test(
            "posted-only trial balance keeps complete totals across paginated rows",
            async () => {
              const token = await store.createSession(reader, randomUUID());
              const headers = { Cookie: `anvi_dev_session=${token}` };
              const base = `http://127.0.0.1:4542/api/v1/finance/entities/${entityId}`;
              for (const page of [1, 2]) {
                const response = await fetch(
                  `${base}/trial-balance?asOf=2026-01-31&page=${page}&limit=1`,
                  { headers },
                );
                assert.equal(response.status, 200);
                const result = await response.json();
                assert.equal(result.items.length, 1);
                assert.equal(result.total, 2);
                assert.equal(result.totalDebit, "181.00");
                assert.equal(result.totalCredit, "181.00");
                assert.equal(result.debitBalance, "141.00");
                assert.equal(result.creditBalance, "141.00");
                assert.equal(result.openingBalances, "reviewed");
                assert.equal(result.balanced, true);
              }
              const register = await fetch(`${base}/journals?page=1&limit=1`, {
                headers,
              });
              assert.equal(register.status, 200);
              const result = await register.json();
              assert.equal(result.items.length, 1);
              assert.equal(result.total, 7);
              const detail = await fetch(`${base}/journals/${opening}`, {
                headers,
              });
              assert.equal(detail.status, 200);
              const journal = await detail.json();
              assert.equal(journal.lines.length, 2);
              assert.equal(
                journal.lines[0].accountName,
                "Concurrent reviewed bank",
              );
            },
          );
        },
      );
      await t.test(
        "zero openings are explicit independent attestations and withdrawn intents cannot revive",
        async () => {
          const actions = [
            "workspace.read",
            "accounting.read",
            "accounting.manage",
            "journal.prepare",
            "journal.post",
            "period.close",
          ];
          const zeroMaker = await grant(actions, otherEntity),
            zeroReviewer = await grant(actions, otherEntity);
          await finance.configure(zeroMaker, otherEntity, {
            currency: "USD",
            precision: 2,
          });
          await finance.addAccount(zeroMaker, otherEntity, {
            code: "1000",
            name: "Synthetic zero cash",
            type: "asset",
            postable: true,
          });
          await finance.addAccount(zeroMaker, otherEntity, {
            code: "3000",
            name: "Synthetic zero capital",
            type: "equity",
            postable: true,
          });
          const period = (
            await finance.addPeriod(zeroMaker, otherEntity, {
              name: "Zero transition",
              startsOn: "2027-01-01",
              endsOn: "2027-01-31",
            })
          ).periods[0]!;
          const fiscal = randomUUID();
          await run(zeroMaker, (c) =>
            c.query(proposalSql, [
              fiscal,
              otherEntity,
              "fiscal_year",
              null,
              null,
              "Zero transition",
              null,
              "2027-01-01",
              "2027-01-31",
              [period.id],
              "Synthetic zero-book calendar",
              "synthetic calendar evidence",
            ]),
          );
          await decide(zeroReviewer, fiscal);
          const session = async (actor: Principal) => {
            const token = await store.createSession(actor, randomUUID());
            const cookie = `anvi_dev_session=${token}`;
            const me = await (
              await fetch("http://127.0.0.1:4542/api/v1/me", {
                headers: { Cookie: cookie },
              })
            ).json();
            return {
              Cookie: cookie,
              Origin: store.config.APP_ORIGIN,
              "Content-Type": "application/json",
              "X-CSRF-Token": me.csrfToken,
            };
          };
          const own = await session(zeroMaker),
            independent = await session(zeroReviewer),
            base = `http://127.0.0.1:4542/api/v1/finance/entities/${otherEntity}`;
          const before = await (
            await fetch(`${base}/trial-balance?asOf=2027-01-31`, {
              headers: own,
            })
          ).json();
          assert.equal(before.openingBalances, "pending_review");
          const body = {
            entityId: otherEntity,
            periodId: period.id,
            currency: "USD",
            postingDate: "2027-01-01",
            source: { type: "opening_balance", id: randomUUID(), version: 1 },
            evidenceReference: "synthetic zero-opening evidence",
            zeroOpening: true,
            lines: [],
          };
          const prepare = async (payload = body) =>
            fetch(`${base}/journals`, {
              method: "POST",
              headers: own,
              body: JSON.stringify(payload),
            });
          assert.equal(
            (await prepare({ ...body, zeroOpening: false })).status,
            400,
          );
          const draft = await prepare();
          assert.equal(draft.status, 201);
          const id = (await draft.json()).id;
          const decision = JSON.stringify({
            expectedVersion: 1,
            evidenceReference: "synthetic independent zero-opening decision",
          });
          assert.equal(
            (
              await fetch(`${base}/journals/${id}/post`, {
                method: "POST",
                headers: own,
                body: decision,
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${base}/journals/${id}/withdraw`, {
                method: "POST",
                headers: own,
                body: decision,
              })
            ).status,
            201,
          );
          assert.equal((await prepare()).status, 409);
          const renewed = await prepare({
            ...body,
            source: { ...body.source, version: 2 },
          });
          assert.equal(renewed.status, 201);
          const next = (await renewed.json()).id;
          assert.equal(
            (
              await fetch(`${base}/journals/${next}/post`, {
                method: "POST",
                headers: independent,
                body: decision,
              })
            ).status,
            201,
          );
          const report = await (
            await fetch(`${base}/trial-balance?asOf=2027-01-31`, {
              headers: own,
            })
          ).json();
          assert.equal(report.openingBalances, "reviewed");
          assert.equal(report.totalDebit, "0");
          assert.equal(report.items.length, 2);
          const earlier = await (
            await fetch(`${base}/trial-balance?asOf=2026-12-31`, {
              headers: own,
            })
          ).json();
          assert.equal(earlier.openingBalances, "pending_review");
          assert.equal(
            (await finance.accounting(zeroMaker, otherEntity)).openingBalances,
            "reviewed",
          );
          const lines = await run(zeroMaker, (c) =>
            c.query("SELECT * FROM finance_journal_line WHERE entity_id=$1", [
              otherEntity,
            ]),
          );
          assert.equal(lines.rowCount, 0);
          const privacy = (
            await admin.query(
              "SELECT details,reason,actor_label FROM audit_event WHERE entity_id=$1 AND action LIKE 'finance.journal_%'",
              [otherEntity],
            )
          ).rows;
          assert.equal(privacy.length, 4);
          for (const event of privacy) {
            assert.deepEqual(event.details, {});
            assert.equal(event.reason, null);
            assert.equal(event.actor_label, "Finance user");
          }
        },
      );
      await t.test(
        "trial balance uses one snapshot when a journal posts during report delivery",
        async () => {
          const actors = (
            await admin.query(
              "SELECT actor_id FROM finance_membership WHERE entity_id=$1 AND active ORDER BY actor_id",
              [otherEntity],
            )
          ).rows;
          const zeroMakerIdentity = (
            await admin.query(
              "SELECT issuer,subject FROM identity_binding WHERE id=$1",
              [actors[0].actor_id],
            )
          ).rows[0];
          const zeroReviewerIdentity = (
            await admin.query(
              "SELECT issuer,subject FROM identity_binding WHERE id=$1",
              [actors[1].actor_id],
            )
          ).rows[0];
          const makerActor = await store.resolveIdentity(
            zeroMakerIdentity.issuer,
            zeroMakerIdentity.subject,
            { allowExternal: true },
          );
          const reviewerActor = await store.resolveIdentity(
            zeroReviewerIdentity.issuer,
            zeroReviewerIdentity.subject,
            { allowExternal: true },
          );
          const books = await finance.accounting(makerActor, otherEntity),
            period = books.periods[0]!;
          const lines = JSON.stringify([
            { accountId: books.accounts[0]!.id, debit: "1.00", credit: "0" },
            { accountId: books.accounts[1]!.id, debit: "0", credit: "1.00" },
          ]);
          const draft = (
            await run(makerActor, (c) =>
              c.query(
                "SELECT finance_prepare_journal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result",
                [
                  otherEntity,
                  period.id,
                  "USD",
                  "2027-01-02",
                  "manual_journal",
                  randomUUID(),
                  1,
                  "synthetic snapshot draft",
                  lines,
                  false,
                  null,
                ],
              ),
            )
          ).rows[0].result.id;
          let interleaved = false;
          const pool = new Proxy(store.pool, {
            get(target, property) {
              if (property === "connect")
                return async () => {
                  const connection = await target.connect();
                  return new Proxy(connection, {
                    get(c, key) {
                      if (key === "query")
                        return async (...args: unknown[]) => {
                          const result = await Reflect.apply(c.query, c, args);
                          if (
                            !interleaved &&
                            typeof args[0] === "string" &&
                            args[0].includes('AS "totalDebit"') &&
                            args[0].includes("FROM balances")
                          ) {
                            interleaved = true;
                            await run(reviewerActor, (p) =>
                              p.query("SELECT finance_post_journal($1,1,$2)", [
                                draft,
                                "synthetic snapshot decision",
                              ]),
                            );
                          }
                          return result;
                        };
                      const value = Reflect.get(c, key, c);
                      return typeof value === "function"
                        ? value.bind(c)
                        : value;
                    },
                  });
                };
              const value = Reflect.get(target, property, target);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
          const platform = new Proxy(store, {
            get(target, property) {
              if (property === "pool") return pool;
              const value = Reflect.get(target, property, target);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
          const report = await new FinanceLedgerStore(platform).trialBalance(
            makerActor,
            otherEntity,
            { asOf: "2027-01-31", page: 1, limit: 20 },
          );
          assert.equal(interleaved, true);
          const rowTotal = report.items.reduce(
            (sum, item) => sum + toMinorUnits(item.debitBalance, 2),
            0n,
          );
          assert.equal(rowTotal, toMinorUnits(report.debitBalance, 2));
        },
      );
      await t.test(
        "master approval holds its grant until commit so revocation cannot overtake it",
        async () => {
          const actor = await grant();
          const membershipId = grants.at(-1)!;
          const current = (
            await finance.accounting(preparer, entityId)
          ).accounts.find((a) => a.id === accountId)!;
          const id = randomUUID();
          await run(preparer, (c) =>
            c.query(proposalSql, [
              id,
              entityId,
              "account",
              accountId,
              current.version,
              "Grant boundary bank",
              true,
              null,
              null,
              [],
              "Synthetic grant-boundary review",
              "synthetic evidence",
            ]),
          );
          const transaction = await store.pool.connect(),
            revoke = await checker.connect();
          try {
            await transaction.query("BEGIN");
            await setContext(transaction, actor);
            await transaction.query(
              "SELECT set_config('app.request_id',$1,true)",
              [randomUUID()],
            );
            await transaction.query(
              "SELECT finance_review_master($1,1,true,$2)",
              [id, "synthetic grant-boundary decision"],
            );
            await revoke.query("BEGIN");
            await revoke.query("SET LOCAL lock_timeout='150ms'");
            await assert.rejects(
              revoke.query("SELECT revoke_finance_access($1,1,$2)", [
                membershipId,
                randomUUID(),
              ]),
              { code: "55P03" },
            );
            await revoke.query("ROLLBACK");
            await transaction.query("COMMIT");
            await checker.query("SELECT revoke_finance_access($1,1,$2)", [
              membershipId,
              randomUUID(),
            ]);
            await assert.rejects(decide(actor, id), { code: "42501" });
          } finally {
            await transaction.query("ROLLBACK");
            await revoke.query("ROLLBACK");
            transaction.release();
            revoke.release();
          }
        },
      );
      await t.test(
        "reversals cannot predate the original posting",
        async () => {
          const binding = (
            await admin.query(
              "SELECT b.issuer,b.subject FROM finance_membership m JOIN identity_binding b ON b.id=m.actor_id WHERE m.entity_id=$1 AND m.active ORDER BY b.id LIMIT 1",
              [otherEntity],
            )
          ).rows[0];
          const actor = await store.resolveIdentity(
            binding.issuer,
            binding.subject,
            { allowExternal: true },
          );
          const original = (
            await run(actor, (c) =>
              c.query(
                "SELECT id,period_id FROM finance_journal WHERE entity_id=$1 AND source_type='manual_journal' AND status='posted' ORDER BY posting_date DESC LIMIT 1",
                [otherEntity],
              ),
            )
          ).rows[0];
          await assert.rejects(
            run(actor, (c) =>
              c.query("SELECT finance_reverse_journal($1,$2,$3,$4)", [
                original.id,
                original.period_id,
                "2027-01-01",
                "synthetic invalid reversal date",
              ]),
            ),
            { code: "22023" },
          );
        },
      );
      await t.test(
        "private writer cannot bypass master transitions or rewrite proposal history",
        async () => {
          const closeActor = await grant([
            "workspace.read",
            "accounting.read",
            "period.close",
          ]);
          const period = (
            await finance.accounting(preparer, entityId)
          ).periods.find((p) => p.name === "Gap first")!;
          const c = await admin.connect();
          try {
            await c.query("BEGIN");
            await setContext(c, reviewer);
            await c.query("SET LOCAL ROLE anvione_finance_writer");
            await assert.rejects(
              c.query(
                "UPDATE finance_account SET name='Unreviewed replacement' WHERE id=$1",
                [accountId],
              ),
              { code: "42501" },
            );
            await c.query("ROLLBACK");
            await c.query("BEGIN");
            await setContext(c, closeActor);
            await c.query("SET LOCAL ROLE anvione_finance_writer");
            await assert.rejects(
              c.query(
                "UPDATE finance_period SET state='closed',version=2,closed_by=$2,closed_at=now(),close_reference='Unreviewed close' WHERE id=$1",
                [period.id, closeActor.actorId],
              ),
              { code: "42501" },
            );
            await c.query("ROLLBACK");
            await c.query("BEGIN");
            await setContext(c, reviewer);
            await c.query("SET LOCAL ROLE anvione_finance_writer");
            await assert.rejects(
              c.query(
                "UPDATE finance_master_proposal SET rationale='Changed historical rationale' WHERE id=$1",
                [correctionId],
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
        "calendar adoption cannot introduce open periods behind an already closed period",
        async () => {
          const period = (
            await finance.addPeriod(preparer, entityId, {
              name: "Retroactive calendar period",
              startsOn: "2025-12-01",
              endsOn: "2025-12-31",
            })
          ).periods.find((p) => p.name === "Retroactive calendar period")!;
          const id = randomUUID();
          await run(preparer, (c) =>
            c.query(proposalSql, [
              id,
              entityId,
              "fiscal_year",
              null,
              null,
              "Retroactive calendar",
              null,
              "2025-12-01",
              "2025-12-31",
              [period.id],
              "Synthetic retroactive calendar review",
              "synthetic evidence",
            ]),
          );
          await assert.rejects(decide(reviewer, id), { code: "40001" });
        },
      );
      await t.test(
        "period close requires earlier adopted periods to be closed first",
        async () => {
          const bindings = (
            await admin.query(
              "SELECT b.issuer,b.subject FROM finance_membership m JOIN identity_binding b ON b.id=m.actor_id WHERE m.entity_id=$1 AND m.active ORDER BY b.id",
              [otherEntity],
            )
          ).rows;
          const actor = await store.resolveIdentity(
            bindings[0].issuer,
            bindings[0].subject,
            { allowExternal: true },
          );
          const other = await store.resolveIdentity(
            bindings[1].issuer,
            bindings[1].subject,
            { allowExternal: true },
          );
          const books = await finance.addPeriod(actor, otherEntity, {
              name: "Later transition",
              startsOn: "2027-02-01",
              endsOn: "2027-02-28",
            }),
            period = books.periods.find((p) => p.name === "Later transition")!,
            earlier = books.periods.find((p) => p.name === "Zero transition")!;
          const id = randomUUID();
          await run(actor, (c) =>
            c.query(proposalSql, [
              id,
              otherEntity,
              "fiscal_year",
              null,
              null,
              "Later transition",
              null,
              "2027-02-01",
              "2027-02-28",
              [period.id],
              "Synthetic later calendar review",
              "synthetic evidence",
            ]),
          );
          await decide(other, id);
          const close = (periodId: string) =>
            run(actor, (c) =>
              c.query("SELECT finance_close_period($1,1,$2)", [
                periodId,
                "synthetic ordered close evidence",
              ]),
            );
          await assert.rejects(close(period.id), { code: "40001" });
          await close(earlier.id);
          await close(period.id);
        },
      );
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
