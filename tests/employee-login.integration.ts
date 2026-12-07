import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";
import { makePool } from "../packages/database/src/index";
import { previewKey, unseal } from "../apps/api/src/onboarding.crypto";

if (process.env.NODE_ENV !== "development" || process.env.AUTH_MODE !== "demo")
  throw new Error("Synthetic development database required");

const PORT = 4539;

const dummyPdf = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]>>endobj\nxref\n0 4\n0000000000 65535 f\n0000000009 00000 n\n0000000052 00000 n\n0000000098 00000 n\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n149\n%%EOF\n",
);
const dummyPdfSha256 = createHash("sha256").update(dummyPdf).digest("hex");

await test("Employee Password Login, First-Login Password Setup & 15-Minute Reset Integration", async (t) => {
  const config = readConfig({
    ...process.env,
    API_PORT: String(PORT),
    EMAIL_MODE: "preview",
  });
  const { app, store } = await createApp(config);
  const admin = makePool(process.env.MIGRATION_DATABASE_URL!);

  await app.listen(PORT, "127.0.0.1");

  let createdEmployeeId: string | null = null;
  let caseId: string | null = null;

  t.after(async () => {
    try {
      const client = await admin.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");

        if (createdEmployeeId) {
          const personRow = await client.query<{ person_id: string }>(
            "SELECT person_id FROM employee WHERE id=$1",
            [createdEmployeeId],
          );
          await client.query(
            "DELETE FROM employee_password_token WHERE employee_id=$1",
            [createdEmployeeId],
          );
          await client.query(
            "DELETE FROM employee_auth_credential WHERE employee_id=$1",
            [createdEmployeeId],
          );
          await client.query(
            "DELETE FROM employee_delivery_preview WHERE employee_id=$1",
            [createdEmployeeId],
          );
          await client.query(
            "DELETE FROM app_session WHERE actor_id IN (SELECT id FROM identity_binding WHERE employee_id=$1)",
            [createdEmployeeId],
          );
          await client.query(
            "DELETE FROM identity_binding WHERE employee_id=$1",
            [createdEmployeeId],
          );
          await client.query(
            "DELETE FROM employee_document_content WHERE document_id IN (SELECT id FROM employee_document WHERE employee_id=$1)",
            [createdEmployeeId],
          );
          await client.query(
            "DELETE FROM employee_document WHERE employee_id=$1",
            [createdEmployeeId],
          );
          if (caseId) {
            await client.query(
              "UPDATE candidate_case SET employee_id=NULL WHERE id=$1",
              [caseId],
            );
          }
          await client.query("DELETE FROM employee WHERE id=$1", [
            createdEmployeeId,
          ]);
          await client.query(
            "DELETE FROM employee_code_allocation WHERE employee_id=$1",
            [createdEmployeeId],
          );
          if (personRow.rows[0]?.person_id) {
            await client.query("DELETE FROM person WHERE id=$1", [
              personRow.rows[0].person_id,
            ]);
          }
        }
        if (caseId) {
          await client.query(
            "DELETE FROM candidate_document_content WHERE candidate_id=$1",
            [caseId],
          );
          await client.query(
            "DELETE FROM candidate_document WHERE candidate_id=$1",
            [caseId],
          );
          await client.query(
            "DELETE FROM candidate_local_review WHERE candidate_id=$1",
            [caseId],
          );
          await client.query(
            "DELETE FROM candidate_task_assignment WHERE task_id IN (SELECT id FROM candidate_task WHERE candidate_id=$1)",
            [caseId],
          );
          await client.query(
            "DELETE FROM candidate_task WHERE candidate_id=$1",
            [caseId],
          );
          await client.query(
            "DELETE FROM candidate_submission WHERE candidate_id=$1",
            [caseId],
          );
          await client.query("DELETE FROM candidate_case WHERE id=$1", [
            caseId,
          ]);
          await client.query(
            "DELETE FROM candidate_code_allocation WHERE candidate_id=$1",
            [caseId],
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
      /* ignore cleanup error */
    } finally {
      await app.close();
      await store.pool.end();
      await admin.end();
    }
  });

  // 1. HR Maker Login (Maya)
  const mayaRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/auth/demo`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ persona: "maya" }),
  });
  assert.equal(mayaRes.status, 201);
  const mayaCookie = mayaRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  assert.ok(mayaCookie);

  const meRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/me`, {
    headers: { Cookie: mayaCookie },
  });
  assert.equal(meRes.status, 200);
  const me = await meRes.json();
  const csrfToken = me.csrfToken;

  // 2. Checker Login (Kabir)
  const kabirRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/auth/demo`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({ persona: "hr" }),
  });
  assert.equal(kabirRes.status, 201);
  const kabirCookie = kabirRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  assert.ok(kabirCookie);
  const kabirMeRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/me`, {
    headers: { Cookie: kabirCookie },
  });
  assert.equal(kabirMeRes.status, 200);
  const kabirMe = await kabirMeRes.json();
  const kabirCsrfToken = kabirMe.csrfToken;

  // 3. Fetch Reference Data
  const optRes = await fetch(
    `http://127.0.0.1:${PORT}/api/v1/candidates/options`,
    { headers: { Cookie: mayaCookie } },
  );
  assert.equal(optRes.status, 200);
  const options = (await optRes.json()) as {
    departments: Array<{ id: string }>;
    locations: Array<{ id: string }>;
    managers: Array<{ id: string }>;
  };
  const dept = options.departments[0]!;
  const loc = options.locations[0]!;
  const manager = options.managers[0]!;

  // 4. Create & approve candidate intake (candidate email can be any domain; employee official email must be @anvi.co)
  const runTag = randomUUID().slice(0, 8);
  const candidateEmail = `test.pw.${runTag}@gmail.com`;
  const officialEmpEmail = `emp.pw.${runTag}@anvi.co`;

  const createRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/candidates`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: mayaCookie,
      "X-CSRF-Token": csrfToken,
      Origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify({
      name: `Password Test User ${runTag}`,
      mobile: `+91 98${Math.floor(10000000 + Math.random() * 90000000)}`,
      email: candidateEmail,
      title: "Senior Platform Architect",
      joinedOn: "2026-11-01",
      departmentId: dept.id,
      locationId: loc.id,
      managerId: manager.id,
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { id: string; version: number };
  caseId = created.id;

  const setupClient = await admin.connect();
  try {
    await setupClient.query("BEGIN");
    await setupClient.query("SET LOCAL session_replication_role = replica");

    for (const cat of [
      "government_id",
      "proof_of_address",
      "education_certificate",
    ]) {
      const docId = randomUUID();
      await setupClient.query(
        `INSERT INTO candidate_document(
           id, candidate_id, category, title, file_name,
           content_type, size_bytes, sha256, status, reviewer_label, reviewed_at
         ) VALUES ($1, $2, $3, $4, $5, 'application/pdf', $6, $7, 'verified', 'Maya Iyer', now())`,
        [
          docId,
          caseId,
          cat,
          `${cat} document`,
          `${cat}.pdf`,
          dummyPdf.length,
          dummyPdfSha256,
        ],
      );
      await setupClient.query(
        `INSERT INTO candidate_document_content(document_id, candidate_id, bytes)
         VALUES ($1, $2, $3)`,
        [docId, caseId, dummyPdf],
      );
    }

    await setupClient.query(
      `INSERT INTO candidate_local_review(
         id, candidate_id, kind, state, version,
         proposed_by, proposer_label, proposal_note, proposed_at,
         decided_by, decision_note, decided_at
       ) VALUES (
         gen_random_uuid(), $1, 'candidate_local_readiness_v1', 'approved', 1,
         $2, 'Maya Iyer', 'Ready for activation', now(),
         $3, 'Verified and approved', now()
       )`,
      [caseId, me.actorId, kabirMe.actorId],
    );

    await setupClient.query(
      `UPDATE candidate_case SET state = 'approved', version = version + 1 WHERE id = $1`,
      [caseId],
    );

    await setupClient.query("COMMIT");
  } catch (err) {
    await setupClient.query("ROLLBACK");
    throw err;
  } finally {
    setupClient.release();
  }

  const caseAfterApprove = await admin.query(
    `SELECT version FROM candidate_case WHERE id = $1`,
    [caseId],
  );
  const currentCaseVersion = caseAfterApprove.rows[0].version;

  // 5. ACTIVATE CANDIDATE -> generates HR temporary password
  const activateRes = await fetch(
    `http://127.0.0.1:${PORT}/api/v1/candidates/${caseId}/activate`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: kabirCookie,
        "X-CSRF-Token": kabirCsrfToken,
        Origin: "http://127.0.0.1:5173",
      },
      body: JSON.stringify({
        caseVersion: currentCaseVersion,
        officialEmail: officialEmpEmail,
        departmentId: dept.id,
        locationId: loc.id,
        managerId: manager.id,
        joinedOn: "2026-11-01",
        reason: "Hired and activating day-1 account",
      }),
    },
  );
  assert.equal(activateRes.status, 201);
  const activated = (await activateRes.json()) as {
    employeeId: string;
    employeeCode: string;
  };
  createdEmployeeId = activated.employeeId;
  assert.ok(activated.employeeCode);

  // Extract HR temporary password from delivery preview
  const previewRes = await fetch(
    `http://127.0.0.1:${PORT}/api/v1/employees/${createdEmployeeId}/delivery-preview`,
    { headers: { Cookie: kabirCookie } },
  );
  assert.equal(previewRes.status, 200);
  const preview = (await previewRes.json()) as {
    previewOnly: true;
    messages: Array<{ kind: string; temporaryPassword?: string }>;
  };
  const initialMsg = preview.messages.find(
    (m) => m.kind === "first_login_credential",
  );
  assert.ok(initialMsg?.temporaryPassword);
  const hrTempPassword = initialMsg.temporaryPassword;

  // 6. Auth status before first login is "first_login"
  await t.test("Auth status returns first_login before setup", async () => {
    const res = await fetch(
      `http://127.0.0.1:${PORT}/api/v1/auth/employee/status?email=${encodeURIComponent(officialEmpEmail)}`,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { mode: string };
    assert.equal(body.mode, "first_login");
  });

  // 7. Wrong password on first login fails
  await t.test("Rejects wrong temporary password on first login", async () => {
    const res = await fetch(
      `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://127.0.0.1:5173",
        },
        body: JSON.stringify({
          email: officialEmpEmail,
          password: "WrongPassword#123",
        }),
      },
    );
    assert.equal(res.status, 401);
  });

  // 8. First login with HR temp password prompts mandatory password change (no session yet)
  let setupToken = "";
  await t.test(
    "First login with HR temporary password returns password_change_required and setupToken",
    async () => {
      const res = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            email: officialEmpEmail,
            password: hrTempPassword,
          }),
        },
      );
      assert.equal(res.status, 201);
      assert.equal(res.headers.get("set-cookie"), null);
      const body = (await res.json()) as {
        status: string;
        setupToken: string;
        employeeCode: string;
      };
      assert.equal(body.status, "password_change_required");
      assert.ok(body.setupToken);
      assert.equal(body.employeeCode, activated.employeeCode);
      setupToken = body.setupToken;
    },
  );

  // 9. Rejects mismatched newPassword & confirmPassword
  await t.test(
    "Set initial password rejects mismatched passwords",
    async () => {
      const res = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/set-initial-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            setupToken,
            newPassword: "MyNewStrong@Password1",
            confirmPassword: "Different@Password2",
          }),
        },
      );
      assert.equal(res.status, 400);
    },
  );

  // 10. Rejects reusing HR temporary password
  await t.test(
    "Set initial password rejects reusing HR temporary password",
    async () => {
      const res = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/set-initial-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            setupToken,
            newPassword: hrTempPassword,
            confirmPassword: hrTempPassword,
          }),
        },
      );
      assert.equal(res.status, 400);
    },
  );

  // 11. Set new personal password succeeds, replaces temp password, and signs employee in
  const firstPersonalPassword = "AnviPersonal@2026!";
  let employeeSessionCookie = "";
  await t.test(
    "Set initial password replaces temporary password and starts session",
    async () => {
      const res = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/set-initial-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            setupToken,
            newPassword: firstPersonalPassword,
            confirmPassword: firstPersonalPassword,
          }),
        },
      );
      assert.equal(res.status, 201);
      const body = (await res.json()) as {
        signedIn: true;
        employeeCode: string;
      };
      assert.equal(body.signedIn, true);
      assert.equal(body.employeeCode, activated.employeeCode);

      employeeSessionCookie =
        res.headers.get("set-cookie")?.split(";")[0] ?? "";
      assert.ok(employeeSessionCookie);

      const empMeRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/me`, {
        headers: { Cookie: employeeSessionCookie },
      });
      assert.equal(empMeRes.status, 200);
      const empMe = (await empMeRes.json()) as { employeeId: string };
      assert.equal(empMe.employeeId, createdEmployeeId);

      // Verify temp password hash was cleared in DB
      const credRow = await admin.query(
        `SELECT status, temp_password_hash, password_hash FROM employee_auth_credential WHERE employee_id = $1`,
        [createdEmployeeId],
      );
      assert.equal(credRow.rows[0].status, "active");
      assert.equal(credRow.rows[0].temp_password_hash, null);
      assert.ok(credRow.rows[0].password_hash);
    },
  );

  // 12. Old HR temporary password no longer works
  await t.test(
    "Old HR temporary password is rejected after replacement",
    async () => {
      const res = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            email: officialEmpEmail,
            password: hrTempPassword,
          }),
        },
      );
      assert.equal(res.status, 401);
    },
  );

  // 13. Subsequent login with email + personal password succeeds
  await t.test(
    "Subsequent login with email and personal password works",
    async () => {
      const loginRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            email: officialEmpEmail,
            password: firstPersonalPassword,
          }),
        },
      );
      assert.equal(loginRes.status, 201);
      const body = (await loginRes.json()) as {
        status: string;
        signedIn: true;
      };
      assert.equal(body.status, "signed_in");
      assert.equal(body.signedIn, true);
      employeeSessionCookie =
        loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
      assert.ok(employeeSessionCookie);
    },
  );

  // 14. Forgot Password generates 15-minute tokenized URL and prevents enumeration
  let resetToken = "";
  await t.test(
    "Forgot password creates 15-minute tokenized URL and enforces 60s cooldown",
    async () => {
      // Non-existent email still returns generic 201
      const unknownRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/forgot-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({ email: "nobody.here@anvi.example" }),
        },
      );
      assert.equal(unknownRes.status, 201);

      // Real employee forgot password
      const forgotRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/forgot-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({ email: officialEmpEmail }),
        },
      );
      assert.equal(forgotRes.status, 201);

      // Immediate second request hits 60s cooldown (409)
      const cooldownRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/forgot-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({ email: officialEmpEmail }),
        },
      );
      assert.equal(cooldownRes.status, 409);

      // Verify token row in DB expires within 15 minutes
      const tokenRow = await admin.query(
        `SELECT EXTRACT(EPOCH FROM (expires_at - created_at)) AS ttl_sec
         FROM employee_password_token
         WHERE employee_id = $1 AND purpose = 'password_reset' AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1`,
        [createdEmployeeId],
      );
      assert.equal(tokenRow.rowCount, 1);
      const ttl = Number(tokenRow.rows[0].ttl_sec);
      assert.ok(ttl > 0 && ttl <= 905, `Expected <= 15m TTL, got ${ttl}s`);

      // Read tokenized reset URL from delivery preview
      const previewRow = await admin.query(
        `SELECT ciphertext FROM employee_delivery_preview
         WHERE employee_id = $1 AND kind = 'password_reset'
         ORDER BY created_at DESC LIMIT 1`,
        [createdEmployeeId],
      );
      assert.equal(previewRow.rowCount, 1);
      const payload = unseal(
        previewKey(config),
        previewRow.rows[0].ciphertext,
      ) as { resetUrl: string };
      assert.ok(payload.resetUrl.includes("/reset-password?token="));
      resetToken = new URL(payload.resetUrl).searchParams.get("token") ?? "";
      assert.ok(resetToken.length >= 32);
    },
  );

  // 15. Validate reset token endpoint
  await t.test("Validates fresh reset token", async () => {
    const goodRes = await fetch(
      `http://127.0.0.1:${PORT}/api/v1/auth/employee/reset-password/validate?token=${encodeURIComponent(resetToken)}`,
    );
    assert.equal(goodRes.status, 200);
    const good = (await goodRes.json()) as { valid: boolean; email?: string };
    assert.equal(good.valid, true);
    assert.equal(good.email, officialEmpEmail);
  });

  // 16. Reset password replaces old password, consumes token, and revokes old session
  const resetPersonalPassword = "AnviResetNew@2026#";
  await t.test(
    "Reset password replaces old password, revokes prior sessions, and consumes token",
    async () => {
      // Mismatched confirm fails
      const mismatchRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/reset-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            token: resetToken,
            newPassword: resetPersonalPassword,
            confirmPassword: "WrongConfirm@2026#",
          }),
        },
      );
      assert.equal(mismatchRes.status, 400);

      // Valid reset succeeds
      const resetRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/reset-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            token: resetToken,
            newPassword: resetPersonalPassword,
            confirmPassword: resetPersonalPassword,
          }),
        },
      );
      assert.equal(resetRes.status, 201);
      assert.equal(((await resetRes.json()) as { reset: boolean }).reset, true);

      // Re-using the same reset token fails
      const reuseRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/reset-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            token: resetToken,
            newPassword: "AnotherStrong@Password9",
            confirmPassword: "AnotherStrong@Password9",
          }),
        },
      );
      assert.equal(reuseRes.status, 401);

      // Prior session cookie was revoked
      const oldSessionRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/me`, {
        headers: { Cookie: employeeSessionCookie },
      });
      assert.equal(oldSessionRes.status, 401);

      // Old password no longer works
      const oldPwLogin = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            email: officialEmpEmail,
            password: firstPersonalPassword,
          }),
        },
      );
      assert.equal(oldPwLogin.status, 401);

      // New password works
      const newPwLogin = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/auth/employee/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            email: officialEmpEmail,
            password: resetPersonalPassword,
          }),
        },
      );
      assert.equal(newPwLogin.status, 201);
      const body = (await newPwLogin.json()) as {
        status: string;
        signedIn: true;
      };
      assert.equal(body.status, "signed_in");
      assert.equal(body.signedIn, true);
    },
  );

  // 17. Expired reset token (> 15 mins) is rejected
  await t.test("Expired reset token is rejected", async () => {
    const expiredToken = `expired-${randomUUID()}-token-value`;
    const expiredHash = createHash("sha256").update(expiredToken).digest("hex");
    const empRow = await admin.query(
      `SELECT tenant_id, entity_id FROM employee WHERE id = $1`,
      [createdEmployeeId],
    );
    await admin.query(
      `INSERT INTO employee_password_token(tenant_id, entity_id, employee_id, purpose, token_hash, expires_at)
       VALUES ($1, $2, $3, 'password_reset', $4, now() - interval '1 minute')`,
      [
        empRow.rows[0].tenant_id,
        empRow.rows[0].entity_id,
        createdEmployeeId,
        expiredHash,
      ],
    );

    const resetRes = await fetch(
      `http://127.0.0.1:${PORT}/api/v1/auth/employee/reset-password`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://127.0.0.1:5173",
        },
        body: JSON.stringify({
          token: expiredToken,
          newPassword: "ExpiredAttempt@2026!",
          confirmPassword: "ExpiredAttempt@2026!",
        }),
      },
    );
    assert.equal(resetRes.status, 401);
  });
});
