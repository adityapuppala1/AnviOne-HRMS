import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";
import { MailService } from "../apps/api/src/mail.service";
import { makePool } from "../packages/database/src/index";
import type {
  HdCaseDetail,
  LeaveOverview,
  RecruitOffer,
  RecruitRequisition,
  Role,
} from "../packages/contracts/src/index";

if (
  process.env.NODE_ENV !== "development" ||
  process.env.AUTH_MODE !== "demo"
) {
  throw new Error(
    "Integration tests require the synthetic development/demo database",
  );
}
for (const name of ["DATABASE_URL", "MIGRATION_DATABASE_URL"]) {
  const url = new URL(process.env[name] ?? "");
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "55432" ||
    url.pathname !== "/anvione"
  ) {
    throw new Error("Integration tests require the local Compose database");
  }
}

const PORT = 4542;
const arjun = "30000000-0000-4000-8000-000000000002";
const rohan = "30000000-0000-4000-8000-000000000006";

interface CapturedGraphMail {
  toAll: string[];
  subject: string;
  html: string;
}

function makeFakeJwt(roles: string[]): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ roles })).toString("base64url");
  return `${header}.${payload}.signature`;
}

function futureDate(daysAhead: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysAhead);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d.toISOString().slice(0, 10);
}

await test("Workflow MailService notifications across modules, settings toggle & exclusions", async (t) => {
  const sentMails: CapturedGraphMail[] = [];
  let nextSendFailure: { status: number; code: string } | null = null;

  const graphConfig = readConfig({
    ...process.env,
    API_PORT: String(PORT),
    EMAIL_MODE: "graph",
    MS_GRAPH_TENANT_ID: "11111111-2222-3333-4444-555555555555",
    MS_GRAPH_CLIENT_ID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    MS_GRAPH_CLIENT_SECRET: "synthetic-test-graph-secret",
    MS_GRAPH_SENDER_EMAIL: "info@anvi.co",
    EMAIL_FROM_NAME: "Anvi HRMS",
    EMAIL_TIMEOUT_MS: "10000",
    MS_GRAPH_SAVE_TO_SENT_ITEMS: "false",
  });

  const mockFetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = String(input);
    if (url.includes("/oauth2/v2.0/token")) {
      return new Response(
        JSON.stringify({
          access_token: makeFakeJwt(["Mail.Send"]),
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (nextSendFailure) {
      const fail = nextSendFailure;
      nextSendFailure = null;
      return new Response(JSON.stringify({ error: { code: fail.code } }), {
        status: fail.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = JSON.parse(String(init?.body ?? "{}")) as {
      message?: {
        subject?: string;
        body?: { content?: string };
        toRecipients?: Array<{ emailAddress?: { address?: string } }>;
      };
    };
    const allRecipients = (body.message?.toRecipients ?? [])
      .map((r) => r.emailAddress?.address ?? "")
      .filter(Boolean);
    sentMails.push({
      toAll: allRecipients,
      subject: body.message?.subject ?? "",
      html: body.message?.body?.content ?? "",
    });
    return new Response(null, {
      status: 202,
      headers: { "request-id": `mock-graph-${sentMails.length}` },
    });
  }) as unknown as typeof fetch;

  const mockMailService = new MailService(graphConfig, mockFetch);
  const { app, store } = await createApp(graphConfig, {
    mail: mockMailService,
  });
  const admin = makePool(process.env.MIGRATION_DATABASE_URL!);
  await app.listen(PORT, "127.0.0.1");

  const mayaActor = await store.resolveIdentity(
    "urn:anvione:local-demo",
    "maya-demo",
  );
  const run = randomUUID().slice(0, 6).toUpperCase();

  // Reuse or temporarily bind Arjun so we can run true multi-actor API calls.
  const existingArjun = await admin.query<{
    id: string;
    issuer: string;
    subject: string;
  }>(
    "SELECT id, issuer, subject FROM identity_binding WHERE active AND employee_id=$1 AND entity_id=$2 LIMIT 1",
    [arjun, mayaActor.entityId],
  );
  let tempArjunBindingId: string | null = null;
  const arjunSubject = existingArjun.rows[0]?.subject ?? `mail-arjun-${run}`;
  const arjunIssuer = existingArjun.rows[0]?.issuer ?? "urn:anvione:local-demo";
  if (!existingArjun.rows[0]) {
    tempArjunBindingId = randomUUID();
    await admin.query(
      `INSERT INTO identity_binding(id,tenant_id,entity_id,employee_id,issuer,subject,active,roles)
       VALUES ($1,$2,$3,$4,$5,$6,true,ARRAY['employee'])`,
      [
        tempArjunBindingId,
        mayaActor.tenantId,
        mayaActor.entityId,
        arjun,
        arjunIssuer,
        arjunSubject,
      ],
    );
  }
  const arjunActor = await store.resolveIdentity(arjunIssuer, arjunSubject);

  const existingRohan = await admin.query<{
    id: string;
    issuer: string;
    subject: string;
    roles: string[];
  }>(
    "SELECT id, issuer, subject, roles FROM identity_binding WHERE active AND employee_id=$1 AND entity_id=$2 LIMIT 1",
    [rohan, mayaActor.entityId],
  );
  let tempRohanBindingId: string | null = null;
  let rohanOriginalRoles: string[] | null = null;
  const rohanBindingId = existingRohan.rows[0]?.id ?? null;
  const rohanIssuer = existingRohan.rows[0]?.issuer ?? "urn:anvione:local-demo";
  const rohanSubject = existingRohan.rows[0]?.subject ?? `mail-rohan-${run}`;
  if (rohanBindingId) {
    rohanOriginalRoles = existingRohan.rows[0]!.roles;
    await admin.query(
      "UPDATE identity_binding SET roles=ARRAY['employee','manager','hr_admin'] WHERE id=$1",
      [rohanBindingId],
    );
  } else {
    tempRohanBindingId = randomUUID();
    await admin.query(
      `INSERT INTO identity_binding(id,tenant_id,entity_id,employee_id,issuer,subject,active,roles)
       VALUES ($1,$2,$3,$4,$5,$6,true,ARRAY['employee','manager','hr_admin'])`,
      [
        tempRohanBindingId,
        mayaActor.tenantId,
        mayaActor.entityId,
        rohan,
        rohanIssuer,
        rohanSubject,
      ],
    );
  }
  const rohanActor = await store.resolveIdentity(rohanIssuer, rohanSubject);

  let mayaToken = await store.createSession(mayaActor, randomUUID());
  let mayaSession = await store.session(mayaToken);
  let arjunToken = await store.createSession(arjunActor, randomUUID());
  let arjunSession = await store.session(arjunToken);
  let rohanToken = await store.createSession(rohanActor, randomUUID());
  let rohanSession = await store.session(rohanToken);

  const createdLeaveIds: string[] = [];
  const createdCaseIds: string[] = [];
  const createdClaimIds: string[] = [];
  const createdReqIds: string[] = [];
  const createdCandIds: string[] = [];
  const createdHdCatIds: string[] = [];
  const createdExpCatIds: string[] = [];
  let originalEmailSetting: boolean | null = null;
  let originalSettingsVersion: number | null = null;

  async function api(
    who: "maya" | "arjun" | "rohan",
    path: string,
    init: RequestInit = {},
  ) {
    const token =
      who === "maya" ? mayaToken : who === "arjun" ? arjunToken : rohanToken;
    const session =
      who === "maya"
        ? mayaSession
        : who === "arjun"
          ? arjunSession
          : rohanSession;
    return fetch(`http://127.0.0.1:${PORT}/api/v1${path}`, {
      ...init,
      headers: {
        Cookie: `anvi_dev_session=${token}`,
        Origin: graphConfig.APP_ORIGIN,
        "X-CSRF-Token": session.csrfToken,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
  }

  async function switchRole(who: "maya" | "arjun" | "rohan", role: Role) {
    const res = await api(who, "/session/role-context", {
      method: "POST",
      body: JSON.stringify({ role }),
    });
    assert.equal(res.status, 201);
    const nextToken = res.headers
      .get("set-cookie")!
      .split(";")[0]!
      .split("=")[1]!;
    const nextSession = await store.session(nextToken);
    if (who === "maya") {
      mayaToken = nextToken;
      mayaSession = nextSession;
    } else if (who === "arjun") {
      arjunToken = nextToken;
      arjunSession = nextSession;
    } else {
      rohanToken = nextToken;
      rohanSession = nextSession;
    }
  }

  t.after(async () => {
    try {
      if (originalEmailSetting === false) {
        // Leave false only if originally false; otherwise restore to original value.
      }
      if (originalEmailSetting !== null && originalSettingsVersion !== null) {
        await admin.query(
          "UPDATE hr_settings SET email_notifications_enabled=$1 WHERE tenant_id=$2 AND entity_id=$3",
          [originalEmailSetting, mayaActor.tenantId, mayaActor.entityId],
        );
      }
      const client = await admin.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        for (const id of createdLeaveIds) {
          await client.query("DELETE FROM leave_ledger WHERE request_id=$1", [
            id,
          ]);
          await client.query("DELETE FROM leave_request WHERE id=$1", [id]);
        }
        for (const id of createdClaimIds) {
          await client.query("DELETE FROM expense_claim WHERE id=$1", [id]);
        }
        for (const id of createdCaseIds) {
          await client.query("DELETE FROM hd_comment WHERE case_id=$1", [id]);
          await client.query("DELETE FROM hd_case WHERE id=$1", [id]);
        }
        for (const id of createdReqIds) {
          await client.query(
            "DELETE FROM recruit_offer WHERE requisition_id=$1",
            [id],
          );
          await client.query(
            "DELETE FROM recruit_interview_panel WHERE interview_id IN (SELECT id FROM recruit_interview WHERE requisition_id=$1)",
            [id],
          );
          await client.query(
            "DELETE FROM recruit_interview WHERE requisition_id=$1",
            [id],
          );
          await client.query(
            "DELETE FROM recruit_stage_history WHERE application_id IN (SELECT id FROM recruit_application WHERE requisition_id=$1)",
            [id],
          );
          await client.query(
            "DELETE FROM recruit_application WHERE requisition_id=$1",
            [id],
          );
          await client.query("DELETE FROM job_requisition WHERE id=$1", [id]);
        }
        for (const id of createdCandIds) {
          await client.query("DELETE FROM recruit_candidate WHERE id=$1", [id]);
        }
        for (const id of createdHdCatIds) {
          await client.query("DELETE FROM hd_category WHERE id=$1", [id]);
        }
        for (const id of createdExpCatIds) {
          await client.query("DELETE FROM expense_category WHERE id=$1", [id]);
        }
        if (tempArjunBindingId) {
          await client.query("DELETE FROM app_session WHERE actor_id=$1", [
            tempArjunBindingId,
          ]);
          await client.query("DELETE FROM identity_binding WHERE id=$1", [
            tempArjunBindingId,
          ]);
        }
        if (tempRohanBindingId) {
          await client.query("DELETE FROM app_session WHERE actor_id=$1", [
            tempRohanBindingId,
          ]);
          await client.query("DELETE FROM identity_binding WHERE id=$1", [
            tempRohanBindingId,
          ]);
        } else if (rohanBindingId && rohanOriginalRoles) {
          await client.query(
            "UPDATE identity_binding SET roles=$2 WHERE id=$1",
            [rohanBindingId, rohanOriginalRoles],
          );
        }
        await client.query("COMMIT");
      } finally {
        client.release();
      }
    } catch {
      /* best effort cleanup */
    }
    await app.close();
    await admin.end();
  });

  // Read HR settings & ensure emailNotificationsEnabled is true before starting tests.
  await switchRole("maya", "hr_admin");
  const settingsRes = await api("maya", "/settings/hr");
  assert.equal(settingsRes.status, 200);
  const settingsPayload = (await settingsRes.json()) as {
    settings: { emailNotificationsEnabled: boolean; version: number };
  };
  originalEmailSetting = settingsPayload.settings.emailNotificationsEnabled;
  originalSettingsVersion = settingsPayload.settings.version;
  if (!originalEmailSetting) {
    const enableRes = await api("maya", "/settings/hr", {
      method: "PUT",
      body: JSON.stringify({
        version: originalSettingsVersion,
        emailNotificationsEnabled: true,
      }),
    });
    assert.equal(enableRes.status, 200);
    originalSettingsVersion = (
      (await enableRes.json()) as { settings: { version: number } }
    ).settings.version;
  }

  // Query Arjun's current email in seeded employee table for assertions.
  const arjunEmail = (
    await admin.query<{ email: string }>(
      "SELECT email FROM employee WHERE id=$1",
      [arjun],
    )
  ).rows[0]!.email;
  const mayaEmail = (
    await admin.query<{ email: string }>(
      "SELECT email FROM employee WHERE id=$1",
      [mayaActor.employeeId],
    )
  ).rows[0]!.email;

  const hdCatRes = await api("maya", "/helpdesk/categories", {
    method: "POST",
    body: JSON.stringify({
      name: `Mail Test HD ${run}`,
      confidential: false,
      sort: 99,
    }),
  });
  assert.equal(hdCatRes.status, 201, await hdCatRes.clone().text());
  const hdCatId = ((await hdCatRes.json()) as { id: string }).id;
  createdHdCatIds.push(hdCatId);

  const expCatRes = await api("maya", "/expenses/categories", {
    method: "POST",
    body: JSON.stringify({
      code: `MAIL_${run}`,
      name: `Mail Test Exp ${run}`,
      perClaimLimitMinor: 1000000,
      requiresReceiptOverMinor: 999999,
      active: true,
    }),
  });
  assert.equal(expCatRes.status, 201, await expCatRes.clone().text());
  const expCatId = ((await expCatRes.json()) as { id: string }).id;
  createdExpCatIds.push(expCatId);

  await t.test(
    "Helpdesk dispatches emails on create, public reply & resolve, NEVER on internal notes, and survives Graph errors",
    async () => {
      sentMails.length = 0;
      await switchRole("arjun", "employee");
      const catId = hdCatId;

      const createRes = await api("arjun", "/helpdesk/cases", {
        method: "POST",
        body: JSON.stringify({
          categoryId: catId,
          subject: `Laptop Dock Issue ${run}`,
          description: "Display flickers when docked.",
          priority: "high",
          confidential: false,
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as HdCaseDetail;
      createdCaseIds.push(created.case.id);

      assert.ok(
        sentMails.some(
          (m) =>
            m.toAll.includes(mayaEmail) &&
            m.subject.includes(created.case.code),
        ),
        "HR should receive email when a helpdesk ticket is created",
      );

      // Internal note must NEVER dispatch email to anyone.
      const beforeInternal = sentMails.length;
      const noteRes = await api(
        "maya",
        `/helpdesk/cases/${created.case.id}/comments`,
        {
          method: "POST",
          body: JSON.stringify({
            kind: "internal",
            body: "Internal IT triage note - secret",
          }),
        },
      );
      assert.equal(noteRes.status, 201);
      assert.equal(
        sentMails.length,
        beforeInternal,
        "Internal helpdesk notes must never dispatch emails",
      );

      // Public reply must notify requester Arjun.
      const replyRes = await api(
        "maya",
        `/helpdesk/cases/${created.case.id}/comments`,
        {
          method: "POST",
          body: JSON.stringify({
            kind: "comment",
            body: "Replacement dock ordered.",
          }),
        },
      );
      assert.equal(replyRes.status, 201);
      assert.ok(
        sentMails.some(
          (m) =>
            m.toAll.includes(arjunEmail) &&
            m.subject.includes("New Reply") &&
            m.html.includes("Replacement dock ordered."),
        ),
        "Requester should receive public helpdesk reply email",
      );

      const afterDetail = (await replyRes.json()) as HdCaseDetail;
      let nextVersion = afterDetail.case.version;
      // Assign agent before starting/resolving
      const assignRes = await api(
        "maya",
        `/helpdesk/cases/${created.case.id}/assign`,
        {
          method: "POST",
          body: JSON.stringify({
            assigneeEmployeeId: mayaActor.employeeId,
            version: nextVersion,
          }),
        },
      );
      assert.equal(assignRes.status, 201, await assignRes.clone().text());
      const assigned = (await assignRes.json()) as HdCaseDetail;
      nextVersion = assigned.case.version;

      if (assigned.case.status === "open") {
        const beginRes = await api(
          "maya",
          `/helpdesk/cases/${created.case.id}/start`,
          {
            method: "POST",
            body: JSON.stringify({ version: nextVersion }),
          },
        );
        assert.equal(beginRes.status, 201, await beginRes.clone().text());
        nextVersion = ((await beginRes.json()) as HdCaseDetail).case.version;
      }

      // Even if Microsoft Graph returns 500, resolve mutation must succeed without throwing!
      nextSendFailure = { status: 500, code: "ErrorInternalServerError" };
      const resolveRes = await api(
        "maya",
        `/helpdesk/cases/${created.case.id}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({
            version: nextVersion,
            note: "Resolved with new dock.",
          }),
        },
      );
      nextSendFailure = null;
      assert.equal(resolveRes.status, 201, await resolveRes.clone().text());
      const resolved = (await resolveRes.json()) as HdCaseDetail;
      assert.equal(resolved.case.status, "resolved");
    },
  );

  await t.test(
    "Leave submit notifies manager and leave approval notifies employee",
    async () => {
      nextSendFailure = null;
      sentMails.length = 0;
      await switchRole("arjun", "employee");
      const ovRes = await api("arjun", "/leave");
      assert.equal(ovRes.status, 200);
      const ov = (await ovRes.json()) as LeaveOverview;
      const paidType = ov.balances.find(
        (b) => b.available !== null && b.available > 0,
      )!;

      let d = futureDate(3);
      let reqRes: Response | null = null;
      for (let offset = 3; offset <= 28; offset++) {
        const candidateDay = new Date();
        candidateDay.setUTCDate(candidateDay.getUTCDate() + offset);
        const dow = candidateDay.getUTCDay();
        if (dow === 0 || dow === 6) continue;
        const iso = candidateDay.toISOString().slice(0, 10);
        const busy = ov.requests.some(
          (r) =>
            (r.state === "pending" || r.state === "approved") &&
            r.startDate <= iso &&
            r.endDate >= iso,
        );
        if (busy) continue;
        const tryRes = await api("arjun", "/leave/requests", {
          method: "POST",
          body: JSON.stringify({
            leaveTypeId: paidType.id,
            startDate: iso,
            endDate: iso,
            reason: `Family event ${run}`,
          }),
        });
        if (tryRes.status === 201) {
          d = iso;
          reqRes = tryRes;
          break;
        }
      }
      assert.ok(
        reqRes && reqRes.status === 201,
        "Expected leave request to succeed on a working day",
      );
      const createdLeave = (await reqRes.json()) as {
        id: string;
        version: number;
      };
      createdLeaveIds.push(createdLeave.id);

      assert.ok(
        sentMails.some(
          (m) =>
            m.toAll.includes(mayaEmail) &&
            m.subject.includes("Approval Needed") &&
            m.subject.includes(d),
        ),
        "Manager should receive email on employee leave submission",
      );

      sentMails.length = 0;
      await switchRole("maya", "manager");
      const decRes = await api(
        "maya",
        `/leave/requests/${createdLeave.id}/decision`,
        {
          method: "POST",
          body: JSON.stringify({
            decision: "approve",
            version: createdLeave.version,
            note: "Approved",
          }),
        },
      );
      assert.equal(decRes.status, 201);
      assert.ok(
        sentMails.some(
          (m) => m.toAll.includes(arjunEmail) && m.subject.includes("Approved"),
        ),
        "Employee should receive email when leave is approved",
      );
    },
  );

  await t.test(
    "Expense submit, approve & payment notify manager and claimant",
    async () => {
      sentMails.length = 0;
      await switchRole("arjun", "employee");

      const subRes = await api("arjun", "/expenses/mine", {
        method: "POST",
        body: JSON.stringify({
          kind: "expense",
          title: `Cab Fare ${run}`,
          categoryId: expCatId,
          amountMinor: 50000,
          expenseDate: new Date().toISOString().slice(0, 10),
          description: "Airport transfer",
        }),
      });
      assert.equal(subRes.status, 201);
      const myExp = (await subRes.json()) as {
        items: Array<{ id: string; title: string; version: number }>;
      };
      const claim = myExp.items.find((i) => i.title === `Cab Fare ${run}`)!;
      createdClaimIds.push(claim.id);

      assert.ok(
        sentMails.some(
          (m) =>
            m.toAll.includes(mayaEmail) &&
            m.subject.includes(`Cab Fare ${run}`),
        ),
        "Manager should receive expense submitted email",
      );

      sentMails.length = 0;
      await switchRole("maya", "hr_admin");
      const appRes = await api("maya", `/expenses/${claim.id}/approve`, {
        method: "POST",
        body: JSON.stringify({
          version: claim.version,
          note: "Verified receipt",
        }),
      });
      assert.equal(appRes.status, 201);
      const approved = (await appRes.json()) as { version: number };
      assert.ok(
        sentMails.some(
          (m) => m.toAll.includes(arjunEmail) && m.subject.includes("Approved"),
        ),
      );

      sentMails.length = 0;
      const payRes = await api("maya", `/expenses/${claim.id}/pay`, {
        method: "POST",
        body: JSON.stringify({
          version: approved.version,
          paidOn: new Date().toISOString().slice(0, 10),
          paymentReference: `UTR-${run}`,
        }),
      });
      assert.equal(payRes.status, 201);
      assert.ok(
        sentMails.some(
          (m) =>
            m.toAll.includes(arjunEmail) &&
            m.subject.includes("Paid") &&
            m.html.includes(`UTR-${run}`),
        ),
      );
    },
  );

  await t.test(
    "Recruitment emails panel on interview schedule/reschedule, NEVER emails on offer issued/sent",
    async () => {
      sentMails.length = 0;
      await switchRole("maya", "hr_admin");
      const units = (
        await admin.query<{ id: string; kind: string }>(
          `SELECT DISTINCT ON (kind) id, kind FROM org_unit WHERE tenant_id=$1 AND entity_id=$2
           AND kind IN ('department','location') AND active AND merged_into_id IS NULL ORDER BY kind, id`,
          [mayaActor.tenantId, mayaActor.entityId],
        )
      ).rows;
      const dept = units.find((u) => u.kind === "department")!.id;
      const loc = units.find((u) => u.kind === "location")!.id;

      const reqCreate = await api("maya", "/recruit/requisitions", {
        method: "POST",
        body: JSON.stringify({
          title: `Backend Dev ${run}`,
          departmentId: dept,
          locationId: loc,
          headcount: 1,
          employmentType: "full_time",
          hiringManagerId: mayaActor.employeeId,
        }),
      });
      assert.equal(reqCreate.status, 201);
      let req = (await reqCreate.json()) as RecruitRequisition;
      createdReqIds.push(req.id);

      const submitReq = await api(
        "maya",
        `/recruit/requisitions/${req.id}/submit`,
        {
          method: "POST",
          body: JSON.stringify({ version: req.version }),
        },
      );
      assert.equal(submitReq.status, 201);
      req = (await submitReq.json()) as RecruitRequisition;

      await switchRole("rohan", "hr_admin");
      const approveReq = await api(
        "rohan",
        `/recruit/requisitions/${req.id}/approve`,
        {
          method: "POST",
          body: JSON.stringify({ version: req.version }),
        },
      );
      assert.equal(approveReq.status, 201);
      req = (await approveReq.json()) as RecruitRequisition;

      const openReq = await api(
        "maya",
        `/recruit/requisitions/${req.id}/open`,
        {
          method: "POST",
          body: JSON.stringify({ version: req.version }),
        },
      );
      assert.equal(openReq.status, 201);
      req = (await openReq.json()) as RecruitRequisition;

      const candRes = await api("maya", "/recruit/candidates", {
        method: "POST",
        body: JSON.stringify({
          name: `Test Cand ${run}`,
          email: `cand-${run}@anvi.example`,
          totalExperienceMonths: 24,
          source: "direct",
          consentGiven: true,
        }),
      });
      assert.equal(candRes.status, 201);
      const cand = (await candRes.json()) as { id: string };
      createdCandIds.push(cand.id);

      const appRes = await api("maya", "/recruit/applications", {
        method: "POST",
        body: JSON.stringify({ candidateId: cand.id, requisitionId: req.id }),
      });
      assert.equal(appRes.status, 201);
      let application = (await appRes.json()) as {
        id: string;
        version: number;
      };

      await api("maya", `/recruit/applications/${application.id}/stage`, {
        method: "POST",
        body: JSON.stringify({
          version: application.version,
          stage: "screening",
        }),
      });
      const appDetailRes = await api(
        "maya",
        `/recruit/applications/${application.id}`,
      );
      application = (
        (await appDetailRes.json()) as {
          application: { id: string; version: number };
        }
      ).application;
      await api("maya", `/recruit/applications/${application.id}/stage`, {
        method: "POST",
        body: JSON.stringify({
          version: application.version,
          stage: "interview",
        }),
      });

      const baseMs =
        Date.now() + (300 + Math.floor(Math.random() * 400)) * 3600 * 1000;
      const at = new Date(baseMs).toISOString();
      const ivRes = await api("maya", "/recruit/interviews", {
        method: "POST",
        body: JSON.stringify({
          applicationId: application.id,
          roundName: "Technical Round",
          scheduledAt: at,
          durationMinutes: 45,
          mode: "video",
          locationOrLink: "https://meet.anvi.example/room",
          panel: [arjun],
        }),
      });
      assert.equal(ivRes.status, 201, await ivRes.clone().text());
      const iv = (await ivRes.json()) as { id: string; version: number };

      assert.ok(
        sentMails.some(
          (m) =>
            m.toAll.includes(arjunEmail) &&
            m.subject.includes("Interview Scheduled"),
        ),
        "Panel interviewer should receive interview scheduled notification",
      );

      sentMails.length = 0;
      const rescRes = await api("maya", `/recruit/interviews/${iv.id}`, {
        method: "PUT",
        body: JSON.stringify({
          version: iv.version,
          scheduledAt: new Date(baseMs + 48 * 3600 * 1000).toISOString(),
          durationMinutes: 45,
          mode: "video",
        }),
      });
      assert.equal(rescRes.status, 200, await rescRes.clone().text());
      assert.ok(
        sentMails.some(
          (m) =>
            m.toAll.includes(arjunEmail) &&
            m.subject.includes("Interview Rescheduled"),
        ),
      );

      // Explicitly verify recruit_offer_issued sends ZERO emails!
      sentMails.length = 0;
      const offRes = await api("maya", "/recruit/offers", {
        method: "POST",
        body: JSON.stringify({
          applicationId: application.id,
          proposedJoiningDate: futureDate(45),
        }),
      });
      assert.equal(offRes.status, 201, await offRes.clone().text());
      let offer = (await offRes.json()) as RecruitOffer;
      // Advance offer cleanly through real API four-eyes flow (Maya submit -> Rohan approve -> Maya send)
      const offSub = await api("maya", `/recruit/offers/${offer.id}/submit`, {
        method: "POST",
        body: JSON.stringify({ version: offer.version }),
      });
      assert.equal(offSub.status, 201);
      offer = (await offSub.json()) as RecruitOffer;
      const offApp = await api("rohan", `/recruit/offers/${offer.id}/approve`, {
        method: "POST",
        body: JSON.stringify({ version: offer.version }),
      });
      assert.equal(offApp.status, 201);
      offer = (await offApp.json()) as RecruitOffer;
      const offSend = await api("maya", `/recruit/offers/${offer.id}/send`, {
        method: "POST",
        body: JSON.stringify({ version: offer.version }),
      });
      assert.equal(offSend.status, 201);
      assert.equal(
        sentMails.length,
        0,
        "recruit_offer_issued must remain excluded with ZERO emails dispatched",
      );
    },
  );

  await t.test(
    "Disabling hr_settings.emailNotificationsEnabled suppresses workflow emails cleanly",
    async () => {
      sentMails.length = 0;
      await switchRole("maya", "hr_admin");
      const curRes = await api("maya", "/settings/hr");
      const cur = (await curRes.json()) as {
        settings: { version: number };
      };
      const putRes = await api("maya", "/settings/hr", {
        method: "PUT",
        body: JSON.stringify({
          version: cur.settings.version,
          emailNotificationsEnabled: false,
        }),
      });
      assert.equal(putRes.status, 200);

      await switchRole("arjun", "employee");
      const res = await api("arjun", "/helpdesk/cases", {
        method: "POST",
        body: JSON.stringify({
          categoryId: hdCatId,
          subject: `Suppressed Ticket ${run}`,
          description: "Should not trigger email.",
          priority: "normal",
          confidential: false,
        }),
      });
      assert.equal(res.status, 201);
      const detail = (await res.json()) as HdCaseDetail;
      createdCaseIds.push(detail.case.id);
      assert.equal(
        sentMails.length,
        0,
        "No workflow email should dispatch when emailNotificationsEnabled is false",
      );
    },
  );
});
