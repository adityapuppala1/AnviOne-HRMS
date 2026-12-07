import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";
import { MailService } from "../apps/api/src/mail.service";
import { makePool } from "../packages/database/src/index";

if (process.env.NODE_ENV !== "development" || process.env.AUTH_MODE !== "demo")
  throw new Error("Synthetic development database required");

const PORT = 4540;

const dummyPdf = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]>>endobj\nxref\n0 4\n0000000000 65535 f\n0000000009 00000 n\n0000000052 00000 n\n0000000098 00000 n\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n149\n%%EOF\n",
);
const dummyPdfSha256 = createHash("sha256").update(dummyPdf).digest("hex");

interface CapturedGraphMail {
  to: string;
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

await test("Microsoft Graph API Email Integration (Mocked Transport, Zero Real Emails Sent)", async (t) => {
  const sentMails: CapturedGraphMail[] = [];
  let nextSendFailure: { status: number; code: string } | "network" | null =
    null;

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

    if (nextSendFailure === "network") {
      nextSendFailure = null;
      throw new Error("Simulated network timeout");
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
      to: allRecipients[0] ?? "",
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

  const createdEmployeeIds: string[] = [];
  const createdCaseIds: string[] = [];

  t.after(async () => {
    try {
      const client = await admin.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        const personIds: string[] = [];
        for (const empId of createdEmployeeIds) {
          const personRow = await client.query<{ person_id: string }>(
            "SELECT person_id FROM employee WHERE id=$1",
            [empId],
          );
          if (personRow.rows[0]?.person_id) {
            personIds.push(personRow.rows[0].person_id);
          }
          await client.query(
            "DELETE FROM employee_password_token WHERE employee_id=$1",
            [empId],
          );
          await client.query(
            "DELETE FROM employee_auth_credential WHERE employee_id=$1",
            [empId],
          );
          await client.query(
            "DELETE FROM employee_delivery_preview WHERE employee_id=$1",
            [empId],
          );
          await client.query(
            "DELETE FROM app_session WHERE actor_id IN (SELECT id FROM identity_binding WHERE employee_id=$1)",
            [empId],
          );
          await client.query(
            "DELETE FROM identity_binding WHERE employee_id=$1",
            [empId],
          );
          await client.query(
            "DELETE FROM employee_document_content WHERE document_id IN (SELECT id FROM employee_document WHERE employee_id=$1)",
            [empId],
          );
          await client.query(
            "DELETE FROM employee_document WHERE employee_id=$1",
            [empId],
          );
        }
        for (const cId of createdCaseIds) {
          await client.query(
            "UPDATE candidate_case SET employee_id=NULL WHERE id=$1",
            [cId],
          );
        }
        for (const empId of createdEmployeeIds) {
          await client.query("DELETE FROM employee WHERE id=$1", [empId]);
          await client.query(
            "DELETE FROM employee_code_allocation WHERE employee_id=$1",
            [empId],
          );
        }
        for (const personId of personIds) {
          await client.query("DELETE FROM person WHERE id=$1", [personId]);
        }
        for (const cId of createdCaseIds) {
          await client.query(
            "DELETE FROM candidate_document_content WHERE candidate_id=$1",
            [cId],
          );
          await client.query(
            "DELETE FROM candidate_document WHERE candidate_id=$1",
            [cId],
          );
          await client.query(
            "DELETE FROM candidate_local_review WHERE candidate_id=$1",
            [cId],
          );
          await client.query(
            "DELETE FROM candidate_task_assignment WHERE task_id IN (SELECT id FROM candidate_task WHERE candidate_id=$1)",
            [cId],
          );
          await client.query(
            "DELETE FROM candidate_task WHERE candidate_id=$1",
            [cId],
          );
          await client.query(
            "DELETE FROM candidate_submission WHERE candidate_id=$1",
            [cId],
          );
          await client.query("DELETE FROM candidate_case WHERE id=$1", [cId]);
          await client.query(
            "DELETE FROM candidate_code_allocation WHERE candidate_id=$1",
            [cId],
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } catch {
      /* ignore cleanup errors */
    } finally {
      await app.close();
      await store.pool.end();
      await admin.end();
    }
  });

  // Authenticate Maya (maker) & Kabir (checker)
  const mayaRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/auth/demo`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ persona: "maya" }),
  });
  const mayaCookie = mayaRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  const mayaMe = (await (
    await fetch(`http://127.0.0.1:${PORT}/api/v1/me`, {
      headers: { Cookie: mayaCookie },
    })
  ).json()) as { actorId: string; csrfToken: string };

  const kabirRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/auth/demo`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ persona: "hr" }),
  });
  const kabirCookie = kabirRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  const kabirMe = (await (
    await fetch(`http://127.0.0.1:${PORT}/api/v1/me`, {
      headers: { Cookie: kabirCookie },
    })
  ).json()) as { actorId: string; csrfToken: string };

  const options = (await (
    await fetch(`http://127.0.0.1:${PORT}/api/v1/candidates/options`, {
      headers: { Cookie: mayaCookie },
    })
  ).json()) as {
    departments: Array<{ id: string }>;
    locations: Array<{ id: string }>;
    managers: Array<{ id: string }>;
  };
  const dept = options.departments[0]!;
  const loc = options.locations[0]!;
  const manager = options.managers[0]!;

  async function createApprovedCandidate(tag: string) {
    const createRes = await fetch(
      `http://127.0.0.1:${PORT}/api/v1/candidates`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: mayaCookie,
          "X-CSRF-Token": mayaMe.csrfToken,
          Origin: "http://127.0.0.1:5173",
        },
        body: JSON.stringify({
          name: `Graph Test User ${tag}`,
          mobile: `+91 97${Math.floor(10000000 + Math.random() * 90000000)}`,
          email: `candidate.${tag}@gmail.com`,
          title: "Backend Engineer",
          joinedOn: "2026-11-15",
          departmentId: dept.id,
          locationId: loc.id,
          managerId: manager.id,
        }),
      },
    );
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { id: string };
    createdCaseIds.push(created.id);

    const client = await admin.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = replica");
      for (const cat of [
        "government_id",
        "proof_of_address",
        "education_certificate",
      ]) {
        const docId = randomUUID();
        await client.query(
          `INSERT INTO candidate_document(
             id, candidate_id, category, title, file_name,
             content_type, size_bytes, sha256, status, reviewer_label, reviewed_at
           ) VALUES ($1, $2, $3, $4, $5, 'application/pdf', $6, $7, 'verified', 'Maya Iyer', now())`,
          [
            docId,
            created.id,
            cat,
            `${cat} document`,
            `${cat}.pdf`,
            dummyPdf.length,
            dummyPdfSha256,
          ],
        );
        await client.query(
          `INSERT INTO candidate_document_content(document_id, candidate_id, bytes) VALUES ($1, $2, $3)`,
          [docId, created.id, dummyPdf],
        );
      }
      await client.query(
        `INSERT INTO candidate_local_review(
           id, candidate_id, kind, state, version,
           proposed_by, proposer_label, proposal_note, proposed_at,
           decided_by, decision_note, decided_at
         ) VALUES (
           gen_random_uuid(), $1, 'candidate_local_readiness_v1', 'approved', 1,
           $2, 'Maya Iyer', 'Ready for Graph activation', now(),
           $3, 'Verified and approved for Graph activation', now()
         )`,
        [created.id, mayaMe.actorId, kabirMe.actorId],
      );
      await client.query(
        `UPDATE candidate_case SET state = 'approved', version = version + 1 WHERE id = $1`,
        [created.id],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const vRes = await admin.query(
      "SELECT version FROM candidate_case WHERE id = $1",
      [created.id],
    );
    return { caseId: created.id, caseVersion: Number(vRes.rows[0].version) };
  }

  function decodeHtmlEntities(s: string): string {
    return s
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  function extractTempPasswordFromHtml(html: string): string {
    const m = html.match(/Temporary Password<\/td>\s*<td[^>]*>([^<]+)<\/td>/);
    assert.ok(m?.[1], "Temporary password not found in Graph HTML email");
    return decodeHtmlEntities(m[1].trim());
  }

  // 1. Activation sends welcome email post-commit, enforces @anvi.co, and skips duplicates on retry
  const tag1 = randomUUID().slice(0, 8);
  const emp1Email = `emp.${tag1}@anvi.co`;
  const cand1 = await createApprovedCandidate(tag1);
  let emp1Id = "";
  let emp1InitialTempPw = "";

  await t.test(
    "Activation rejects non-@anvi.co email, sends Graph welcome email post-commit, and skips duplicates on retry",
    async () => {
      const badDomainRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/candidates/${cand1.caseId}/activate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: kabirCookie,
            "X-CSRF-Token": kabirMe.csrfToken,
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            caseVersion: cand1.caseVersion,
            officialEmail: `wrong.${tag1}@gmail.com`,
            joinedOn: "2026-11-15",
            reason: "Testing invalid corporate domain rejection",
          }),
        },
      );
      assert.equal(badDomainRes.status, 400);
      assert.equal(sentMails.length, 0);

      const actRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/candidates/${cand1.caseId}/activate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: kabirCookie,
            "X-CSRF-Token": kabirMe.csrfToken,
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            caseVersion: cand1.caseVersion,
            officialEmail: emp1Email,
            joinedOn: "2026-11-15",
            reason:
              "Activating approved employee with Microsoft Graph welcome mail",
          }),
        },
      );
      assert.equal(actRes.status, 201);
      const actBody = (await actRes.json()) as {
        employeeId: string;
        employeeCode: string;
        emailDelivery: { status: string; mode: string };
      };
      emp1Id = actBody.employeeId;
      createdEmployeeIds.push(emp1Id);
      assert.equal(actBody.emailDelivery.status, "sent");
      assert.equal(actBody.emailDelivery.mode, "graph");
      assert.equal(sentMails.length, 1);

      const welcomeMail = sentMails[0]!;
      assert.equal(welcomeMail.to, emp1Email);
      assert.ok(welcomeMail.toAll.includes(emp1Email));
      assert.ok(welcomeMail.toAll.includes(`candidate.${tag1}@gmail.com`));
      assert.ok(welcomeMail.html.includes(actBody.employeeCode));
      assert.ok(welcomeMail.html.includes("72 hours"));
      emp1InitialTempPw = extractTempPasswordFromHtml(welcomeMail.html);

      // In Graph mode, employee_delivery_preview must NOT store credentials
      const previewRows = await admin.query(
        "SELECT id FROM employee_delivery_preview WHERE employee_id = $1",
        [emp1Id],
      );
      assert.equal(previewRows.rowCount, 0);

      // Retry activation -> idempotent, NO duplicate email sent!
      const retryRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/candidates/${cand1.caseId}/activate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: kabirCookie,
            "X-CSRF-Token": kabirMe.csrfToken,
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            caseVersion: cand1.caseVersion + 1,
            officialEmail: emp1Email,
            joinedOn: "2026-11-15",
            reason: "Idempotent retry should not resend welcome email",
          }),
        },
      );
      assert.equal(retryRes.status, 201);
      const retryBody = (await retryRes.json()) as {
        employeeId: string;
        emailDelivery: { status: string };
      };
      assert.equal(retryBody.employeeId, emp1Id);
      assert.equal(retryBody.emailDelivery.status, "skipped_duplicate");
      assert.equal(sentMails.length, 1);
    },
  );

  // 2. Credential rotation via Microsoft Graph
  await t.test(
    "HR credential rotation sends new temp password via Graph, hides password from API response, and invalidates prior temp password",
    async () => {
      const rotRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/employees/${emp1Id}/rotate-credential`,
        {
          method: "POST",
          headers: {
            Cookie: kabirCookie,
            "X-CSRF-Token": kabirMe.csrfToken,
            Origin: "http://127.0.0.1:5173",
          },
        },
      );
      assert.equal(rotRes.status, 201);
      const rotBody = (await rotRes.json()) as Record<string, unknown>;
      assert.equal(rotBody.rotated, true);
      assert.equal("temporaryPassword" in rotBody, false);
      assert.deepEqual(rotBody.emailDelivery, {
        status: "sent",
        mode: "graph",
      });
      assert.equal(sentMails.length, 2);

      const rotatedTempPw = extractTempPasswordFromHtml(sentMails[1]!.html);
      assert.notEqual(rotatedTempPw, emp1InitialTempPw);

      const oldLogin = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            email: emp1Email,
            password: emp1InitialTempPw,
          }),
        },
      );
      assert.equal(oldLogin.status, 401);

      const newLogin = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            email: emp1Email,
            password: rotatedTempPw,
          }),
        },
      );
      assert.equal(newLogin.status, 201);
      const loginBody = (await newLogin.json()) as {
        status: string;
        setupToken: string;
      };
      assert.equal(loginBody.status, "password_change_required");

      const setPwRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/set-initial-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            setupToken: loginBody.setupToken,
            newPassword: "GraphEmployee@2026!",
            confirmPassword: "GraphEmployee@2026!",
          }),
        },
      );
      assert.equal(setPwRes.status, 201);
    },
  );

  // 3. Forgot password & reset password via Microsoft Graph
  await t.test(
    "Forgot password sends 15-minute reset link via Graph and completes reset without enumeration",
    async () => {
      const beforeCount = sentMails.length;
      const unknownRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/forgot-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({ email: "ghost@anvi.co" }),
        },
      );
      assert.equal(unknownRes.status, 201);
      assert.equal(sentMails.length, beforeCount);

      const forgotRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/forgot-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({ email: emp1Email }),
        },
      );
      assert.equal(forgotRes.status, 201);
      assert.equal(sentMails.length, beforeCount + 1);

      const resetMail = sentMails[sentMails.length - 1]!;
      assert.equal(resetMail.to, emp1Email);
      assert.ok(resetMail.html.includes("15 minutes"));
      const urlMatch = resetMail.html.match(
        /(https?:\/\/[^\s"<>]+\/reset-password\?token=[A-Za-z0-9_-]+)/,
      );
      assert.ok(urlMatch?.[1]);
      const rawResetToken = new URL(urlMatch[1]).searchParams.get("token")!;

      const resetRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/reset-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            token: rawResetToken,
            newPassword: "GraphResetDone@2026#",
            confirmPassword: "GraphResetDone@2026#",
          }),
        },
      );
      assert.equal(resetRes.status, 201);

      const loginAfterReset = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            email: emp1Email,
            password: "GraphResetDone@2026#",
          }),
        },
      );
      assert.equal(loginAfterReset.status, 201);
    },
  );

  // 4. Graph delivery failure after activation does NOT roll back activation
  await t.test(
    "Graph delivery failure preserves employee account, reports failed status, and invalidates unsent reset tokens",
    async () => {
      const tag2 = randomUUID().slice(0, 8);
      const emp2Email = `emp.${tag2}@anvi.co`;
      const cand2 = await createApprovedCandidate(tag2);

      nextSendFailure = { status: 403, code: "ErrorAccessDenied" };

      const actRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/candidates/${cand2.caseId}/activate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: kabirCookie,
            "X-CSRF-Token": kabirMe.csrfToken,
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            caseVersion: cand2.caseVersion,
            officialEmail: emp2Email,
            joinedOn: "2026-11-15",
            reason: "Testing post-commit activation when Graph API fails",
          }),
        },
      );
      assert.equal(actRes.status, 201);
      const actBody = (await actRes.json()) as {
        employeeId: string;
        emailDelivery: { status: string; mode: string; errorCode?: string };
      };
      createdEmployeeIds.push(actBody.employeeId);
      assert.equal(actBody.emailDelivery.status, "failed");
      assert.equal(actBody.emailDelivery.mode, "graph");
      assert.equal(actBody.emailDelivery.errorCode, "GRAPH_PERMISSION_DENIED");

      const empRow = await admin.query(
        "SELECT id FROM employee WHERE id = $1",
        [actBody.employeeId],
      );
      assert.equal(empRow.rowCount, 1);

      const auditRow = await admin.query(
        "SELECT action FROM audit_event WHERE target = $1 AND action = 'employee.welcome_email_failed'",
        [actBody.employeeId],
      );
      assert.equal(auditRow.rowCount, 1);

      nextSendFailure = "network";
      const rotFailRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/employees/${actBody.employeeId}/rotate-credential`,
        {
          method: "POST",
          headers: {
            Cookie: kabirCookie,
            "X-CSRF-Token": kabirMe.csrfToken,
            Origin: "http://127.0.0.1:5173",
          },
        },
      );
      assert.equal(rotFailRes.status, 201);
      const rotFailBody = (await rotFailRes.json()) as {
        rotated: boolean;
        emailDelivery: { status: string; errorCode?: string };
      };
      assert.equal(rotFailBody.rotated, true);
      assert.equal(rotFailBody.emailDelivery.status, "failed");
      assert.equal(rotFailBody.emailDelivery.errorCode, "GRAPH_NETWORK_ERROR");

      nextSendFailure = "network";
      const forgotFailRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/forgot-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({ email: emp2Email }),
        },
      );
      assert.equal(forgotFailRes.status, 201);
      const activeTokens = await admin.query(
        `SELECT id FROM employee_password_token
         WHERE employee_id = $1 AND purpose = 'password_reset' AND consumed_at IS NULL`,
        [actBody.employeeId],
      );
      assert.equal(activeTokens.rowCount, 0);
    },
  );
});
