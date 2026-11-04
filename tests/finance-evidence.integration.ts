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
  "Private Finance beneficiary evidence",
  { timeout: 120000 },
  async (t) => {
    const { app, store } = await createApp(
      readConfig({ ...process.env, API_PORT: "4544" }),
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
        "documents.read",
        "documents.upload",
        "documents.review",
      ],
      targetEntity = entityId,
    ) {
      const id = randomUUID(),
        subject = randomUUID(),
        issuer = "urn:anvione:synthetic-evidence";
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

    const bytes = Buffer.from("%PDF-1.4\nSynthetic finance evidence\n%%EOF"),
      party = randomUUID();
    const upload = (
      actor: Principal,
      id: string,
      version = 1,
      content = bytes,
    ) =>
      run(actor, (c) =>
        c.query(
          "SELECT finance_upload_evidence($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS result",
          [
            id,
            entityId,
            party,
            version,
            "Synthetic private certificate",
            "tax_identity",
            "2026-01-01",
            null,
            "synthetic-certificate.pdf",
            content,
          ],
        ),
      );
    const decide = (
      actor: Principal,
      id: string,
      decision = "accept",
      version = 1,
    ) =>
      run(actor, (c) =>
        c.query("SELECT finance_decide_evidence($1,$2,$3,$4) AS result", [
          id,
          version,
          decision,
          "Synthetic private decision evidence",
        ]),
      );
    async function directAccept(documentId: string) {
      const c = await admin.connect();
      try {
        await c.query("BEGIN");
        await setContext(c, reviewerForGuard!);
        await c.query("SET LOCAL ROLE anvione_finance_writer");
        await c.query(
          "SELECT set_config('finance.evidence_decision',$1,true)",
          [documentId],
        );
        await c.query(
          "UPDATE finance_evidence SET status='accepted',version=2,review_outcome='accepted',reviewed_by=$2,reviewed_at=now(),review_reference='Synthetic guard bypass attempt' WHERE id=$1",
          [documentId, reviewerForGuard!.actorId],
        );
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    }
    let reviewerForGuard: Principal | undefined;
    try {
      await admin.query(
        "INSERT INTO legal_entity(id,tenant_id,name) VALUES($1,$3,'Synthetic Finance evidence'),($2,$3,'Other synthetic evidence')",
        [entityId, otherEntity, maya.tenantId],
      );
      const author = await grant(),
        reviewer = await grant(),
        reader = await grant([
          "workspace.read",
          "beneficiaries.read",
          "documents.read",
        ]),
        profileReader = await grant(["workspace.read", "beneficiaries.read"]);
      await run(author, (c) =>
        c.query(
          "SELECT finance_propose_beneficiary($1,$2,NULL,NULL,$3,$4,$5)",
          [
            party,
            entityId,
            profile,
            "Synthetic party reason",
            "Synthetic party evidence",
          ],
        ),
      );
      await run(reviewer, (c) =>
        c.query("SELECT finance_review_beneficiary($1,1,true,$2)", [
          party,
          "Synthetic party review",
        ]),
      );
      reviewerForGuard = reviewer;
      const id = randomUUID();
      await t.test(
        "stores immutable bytes once and independently reviews the pinned beneficiary version",
        async () => {
          await upload(author, id);
          await upload(author, id);
          await assert.rejects(
            upload(author, id, 1, Buffer.from("%PDF-1.4 changed")),
            { code: "40001" },
          );
          await assert.rejects(decide(author, id), { code: "42501" });
          await decide(reviewer, id);
          await decide(reviewer, id);
          assert.equal(
            (
              await run(reader, (c) =>
                c.query(
                  "SELECT status,version FROM finance_evidence WHERE id=$1",
                  [id],
                ),
              )
            ).rows[0].status,
            "accepted",
          );
        },
      );
      await t.test(
        "raw bytes cannot be selected; audited download works without accounting privileges",
        async () => {
          await assert.rejects(
            run(reader, (c) =>
              c.query("SELECT * FROM finance_evidence_content"),
            ),
            { code: "42501" },
          );
          const file = (
            await run(reader, (c) =>
              c.query("SELECT * FROM finance_download_evidence($1)", [id]),
            )
          ).rows[0];
          assert.deepEqual(file.bytes, bytes);
          const downloaded = await admin.query(
            "SELECT actor_label,target FROM audit_event WHERE action='finance.document_downloaded' AND entity_id=$1",
            [entityId],
          );
          assert.equal(downloaded.rowCount, 1);
          assert.equal(
            JSON.stringify(downloaded.rows).includes("certificate"),
            false,
          );
        },
      );
      await t.test(
        "metadata/content are hidden from old grants and foreign scopes; raw mutation fails",
        async () => {
          for (const actor of [
            profileReader,
            { ...reader, tenantId: randomUUID() },
          ])
            assert.equal(
              (
                await run(actor, (c) =>
                  c.query("SELECT * FROM finance_evidence"),
                )
              ).rowCount,
              0,
            );
          assert.equal(
            (
              await run(reader, (c) =>
                c.query("SELECT * FROM finance_evidence WHERE entity_id=$1", [
                  otherEntity,
                ]),
              )
            ).rowCount,
            0,
          );
          await assert.rejects(
            run(profileReader, (c) =>
              c.query("SELECT * FROM finance_download_evidence($1)", [id]),
            ),
            { code: "42501" },
          );
          for (const sql of [
            "UPDATE finance_evidence SET title='bad'",
            "DELETE FROM finance_evidence",
          ])
            await assert.rejects(
              run(author, (c) => c.query(sql)),
              { code: "42501" },
            );
        },
      );
      await t.test(
        "rejects unknown formats, oversize and stale beneficiary versions",
        async () => {
          await assert.rejects(
            upload(author, randomUUID(), 1, Buffer.from("not a document")),
            { code: "22023" },
          );
          await assert.rejects(
            upload(
              author,
              randomUUID(),
              1,
              Buffer.concat([bytes, Buffer.alloc(5 * 1024 * 1024)]),
            ),
            { code: "22023" },
          );
          await assert.rejects(upload(author, randomUUID(), 99), {
            code: "40001",
          });
        },
      );
      await t.test(
        "own withdrawal preserves prior acceptance; other actors cannot withdraw",
        async () => {
          await assert.rejects(decide(reviewer, id, "withdraw", 2), {
            code: "42501",
          });
          await decide(author, id, "withdraw", 2);
          await decide(author, id, "withdraw", 2);
          const row = (
            await run(reader, (c) =>
              c.query("SELECT * FROM finance_evidence WHERE id=$1", [id]),
            )
          ).rows[0];
          assert.equal(row.status, "withdrawn");
          assert.equal(row.version, 3);
          assert.equal(row.reviewed_by, reviewer.actorId);
          assert.equal(row.withdrawn_by, author.actorId);
        },
      );
      await t.test(
        "competing independent decisions serialize to one result",
        async () => {
          const request = randomUUID();
          await upload(author, request);
          const results = await Promise.allSettled([
            decide(reviewer, request),
            decide(reviewer, request, "reject"),
          ]);
          assert.equal(
            results.filter((r) => r.status === "fulfilled").length,
            1,
          );
          assert.equal(
            (
              results.find(
                (r) => r.status === "rejected",
              ) as PromiseRejectedResult
            ).reason.code,
            "40001",
          );
        },
      );
      await t.test(
        "failed audit context rolls back uploaded metadata and bytes",
        async () => {
          const request = randomUUID();
          await assert.rejects(
            scoped(store.pool, author, (c) =>
              c.query(
                "SELECT finance_upload_evidence($1,$2,$3,1,$4,$5,NULL,NULL,$6,$7)",
                [
                  request,
                  entityId,
                  party,
                  "Synthetic title",
                  "contract",
                  "contract.pdf",
                  bytes,
                ],
              ),
            ),
            { code: "42501" },
          );
          const observer = await admin.connect();
          try {
            await observer.query("BEGIN");
            await observer.query("SET LOCAL ROLE anvione_finance_writer");
            for (const table of [
              "finance_evidence",
              "finance_evidence_content",
            ]) {
              const column =
                table === "finance_evidence" ? "id" : "document_id";
              assert.equal(
                (
                  await observer.query(
                    `SELECT ${column} FROM ${table} WHERE ${column}=$1`,
                    [id],
                  )
                ).rowCount,
                1,
              );
              assert.equal(
                (
                  await observer.query(
                    `SELECT ${column} FROM ${table} WHERE ${column}=$1`,
                    [request],
                  )
                ).rowCount,
                0,
              );
            }
          } finally {
            await observer.query("ROLLBACK");
            observer.release();
          }
          assert.equal(
            (
              await admin.query("SELECT id FROM finance_evidence WHERE id=$1", [
                request,
              ])
            ).rowCount,
            0,
          );
          assert.equal(
            (
              await admin.query(
                "SELECT document_id FROM finance_evidence_content WHERE document_id=$1",
                [request],
              )
            ).rowCount,
            0,
          );
        },
      );
      await t.test(
        "HTTP enforces multipart bounds, document grants and audited attachment delivery",
        async () => {
          await app.listen(4544, "127.0.0.1");
          const base = `http://127.0.0.1:4544/api/v1/finance/entities/${entityId}`;
          async function headers(actor: Principal) {
            const token = await store.createSession(actor, randomUUID()),
              Cookie = `anvi_dev_session=${token}`;
            const me = await (
              await fetch("http://127.0.0.1:4544/api/v1/me", {
                headers: { Cookie },
              })
            ).json();
            return {
              Cookie,
              Origin: store.config.APP_ORIGIN,
              "X-CSRF-Token": me.csrfToken,
            };
          }
          const ah = await headers(author),
            ch = await headers(reviewer),
            rh = await headers(reader),
            ph = await headers(profileReader);
          const request = randomUUID(),
            fields = {
              requestId: request,
              beneficiaryVersion: 1,
              title: "HTTP certificate",
              category: "contract",
              issuedOn: null,
              expiresOn: null,
            };
          const data = (extra = {}) => {
            const form = new FormData();
            form.set("metadata", JSON.stringify({ ...fields, ...extra }));
            form.set(
              "file",
              new Blob([new Uint8Array(bytes)], { type: "text/plain" }),
              "synthetic.pdf",
            );
            return form;
          };
          assert.equal(
            (
              await fetch(`${base}/beneficiaries/${party}/evidence`, {
                method: "POST",
                headers: ph,
                body: data(),
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${base}/beneficiaries/${party}/evidence`, {
                method: "POST",
                headers: ah,
                body: data({ verified: true }),
              })
            ).status,
            400,
          );
          const active = data();
          active.set(
            "file",
            new Blob(["%PDF-1.4\n/J#61vaScript bad"], {
              type: "application/pdf",
            }),
            "active.pdf",
          );
          assert.equal(
            (
              await fetch(`${base}/beneficiaries/${party}/evidence`, {
                method: "POST",
                headers: ah,
                body: active,
              })
            ).status,
            400,
          );
          const large = data();
          large.set("file", new Blob([new Uint8Array(5242881)]), "large.pdf");
          assert.equal(
            (
              await fetch(`${base}/beneficiaries/${party}/evidence`, {
                method: "POST",
                headers: ah,
                body: large,
              })
            ).status,
            413,
          );
          assert.equal(
            (
              await fetch(`${base}/beneficiaries/${party}/evidence`, {
                method: "POST",
                headers: { Cookie: ah.Cookie, Origin: ah.Origin },
                body: data(),
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${base}/beneficiaries/${party}/evidence`, {
                method: "POST",
                headers: { ...ah, Origin: "https://foreign.example.test" },
                body: data(),
              })
            ).status,
            403,
          );
          const boundary = data({ requestId: randomUUID() });
          boundary.set(
            "file",
            new Blob([
              new Uint8Array(
                Buffer.concat([bytes, Buffer.alloc(5242880 - bytes.length)]),
              ),
            ]),
            "boundary.pdf",
          );
          assert.equal(
            (
              await fetch(`${base}/beneficiaries/${party}/evidence`, {
                method: "POST",
                headers: ah,
                body: boundary,
              })
            ).status,
            201,
          );
          const duplicate = data();
          duplicate.append("metadata", "{}");
          assert.equal(
            (
              await fetch(`${base}/beneficiaries/${party}/evidence`, {
                method: "POST",
                headers: ah,
                body: duplicate,
              })
            ).status,
            400,
          );
          const response = await fetch(
            `${base}/beneficiaries/${party}/evidence`,
            { method: "POST", headers: ah, body: data() },
          );
          assert.equal(response.status, 201);
          const result = await response.json();
          assert.equal(result.id, request);
          const decision = {
            expectedVersion: 1,
            decision: "reject",
            evidenceReference: "Synthetic CSRF attempt",
          };
          assert.equal(
            (
              await fetch(`${base}/evidence/${request}/decision`, {
                method: "POST",
                headers: {
                  Cookie: ch.Cookie,
                  Origin: ch.Origin,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify(decision),
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${base}/evidence/${request}/decision`, {
                method: "POST",
                headers: {
                  ...ch,
                  Origin: "https://foreign.example.test",
                  "Content-Type": "application/json",
                },
                body: JSON.stringify(decision),
              })
            ).status,
            403,
          );
          assert.equal(
            (
              await fetch(`${base}/evidence/${request}/decision`, {
                method: "POST",
                headers: { ...ch, "Content-Type": "application/json" },
                body: JSON.stringify(decision),
              })
            ).status,
            201,
          );
          const list = await (
            await fetch(
              `${base}/beneficiaries/${party}/evidence?page=1&limit=1`,
              { headers: rh },
            )
          ).json();
          assert.equal(list.items.length, 1);
          assert.ok(list.total >= 1);
          assert.equal(list.items[0].bytes, undefined);
          assert.equal(list.items[0].sha256, undefined);
          const file = await fetch(`${base}/evidence/${request}/content`, {
            headers: rh,
          });
          assert.equal(file.status, 200);
          assert.equal(file.headers.get("cache-control"), "no-store");
          assert.equal(file.headers.get("x-content-type-options"), "nosniff");
          assert.match(
            file.headers.get("content-disposition") ?? "",
            /^attachment;/,
          );
          assert.equal(file.headers.get("content-type"), "application/pdf");
          assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
          assert.equal(
            (
              await fetch(
                `http://127.0.0.1:4544/api/v1/finance/entities/${otherEntity}/evidence/${request}/content`,
                { headers: rh },
              )
            ).status,
            403,
          );
        },
      );
      await t.test(
        "obsolete and expired evidence may be rejected, never accepted",
        async () => {
          const expired = randomUUID();
          await run(author, (c) =>
            c.query(
              "SELECT finance_upload_evidence($1,$2,$3,1,$4,$5,NULL,'2000-01-01',$6,$7)",
              [
                expired,
                entityId,
                party,
                "Expired certificate",
                "tax_identity",
                "expired.pdf",
                bytes,
              ],
            ),
          );
          await assert.rejects(directAccept(expired), { code: "40001" });
          await assert.rejects(decide(reviewer, expired), { code: "40001" });
          await decide(reviewer, expired, "reject");
          const stale = randomUUID(),
            change = randomUUID();
          await upload(author, stale);
          await run(author, (c) =>
            c.query("SELECT finance_propose_beneficiary($1,$2,$3,1,$4,$5,$6)", [
              change,
              entityId,
              party,
              { ...profile, displayName: "Changed evidence party" },
              "Synthetic correction",
              "Synthetic correction evidence",
            ]),
          );
          await run(reviewer, (c) =>
            c.query("SELECT finance_review_beneficiary($1,1,true,$2)", [
              change,
              "Synthetic independent correction",
            ]),
          );
          await assert.rejects(directAccept(stale), { code: "40001" });
          await assert.rejects(decide(reviewer, stale), { code: "40001" });
          await decide(reviewer, stale, "reject");
        },
      );
      await t.test(
        "audited download holds its grant until transaction completion",
        async () => {
          const held = await store.pool.connect(),
            revoker = await checker.connect();
          try {
            await held.query("BEGIN");
            await setContext(held, reader);
            await held.query("SELECT set_config('app.request_id',$1,true)", [
              randomUUID(),
            ]);
            await held.query("SELECT * FROM finance_download_evidence($1)", [
              id,
            ]);
            await revoker.query("BEGIN");
            await revoker.query("SET LOCAL lock_timeout='150ms'");
            await assert.rejects(
              revoker.query("SELECT revoke_finance_access($1,1,$2)", [
                grants[2],
                randomUUID(),
              ]),
              { code: "55P03" },
            );
            await revoker.query("ROLLBACK");
            await held.query("COMMIT");
          } finally {
            await held.query("ROLLBACK");
            await revoker.query("ROLLBACK");
            held.release();
            revoker.release();
          }
        },
      );
      await t.test(
        "revocation blocks audited download even with an old resolved actor",
        async () => {
          await checker.query("SELECT revoke_finance_access($1,1,$2)", [
            grants[2],
            randomUUID(),
          ]);
          grants.splice(2, 1);
          await assert.rejects(
            run(reader, (c) =>
              c.query("SELECT * FROM finance_download_evidence($1)", [id]),
            ),
            { code: "42501" },
          );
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
