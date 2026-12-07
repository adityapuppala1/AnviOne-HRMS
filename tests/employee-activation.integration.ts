import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { createCandidateApp } from "../apps/api/src/candidate-app";
import { readConfig } from "../apps/api/src/config";
import { makePool } from "../packages/database/src/index";
import { ShiftStore } from "../apps/api/src/shift.store";
import type {
  CandidateActivationDossier,
  CandidateActivationResult,
} from "../packages/contracts/src/index";

if (process.env.NODE_ENV !== "development" || process.env.AUTH_MODE !== "demo")
  throw new Error("Synthetic development database required");

for (const name of [
  "DATABASE_URL",
  "MIGRATION_DATABASE_URL",
  "CANDIDATE_DATABASE_URL",
]) {
  const url = new URL(process.env[name] ?? "");
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "55432" ||
    url.pathname !== "/anvione"
  )
    throw new Error("Local Compose database required");
}

const PORT = 4537;
const CANDIDATE_PORT = 4538;

const dummyPdf = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]>>endobj\nxref\n0 4\n0000000000 65535 f\n0000000009 00000 n\n0000000052 00000 n\n0000000098 00000 n\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n149\n%%EOF\n",
);

const dummyPng = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d,
  0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
]);

await test("Employee Activation and Day-1 Provisioning integration", async (t) => {
  const config = readConfig({
    ...process.env,
    API_PORT: String(PORT),
    CANDIDATE_PORT: String(CANDIDATE_PORT),
    EMAIL_MODE: "preview",
  });
  const { app, store } = await createApp(config);
  const candidate = await createCandidateApp(config, CANDIDATE_PORT);
  const admin = makePool(process.env.MIGRATION_DATABASE_URL!);

  await app.listen(PORT, "127.0.0.1");
  await candidate.app.listen(CANDIDATE_PORT, "127.0.0.1");

  // HR Maker (Maya)
  const mayaActor = await store.resolveIdentity(
    "urn:anvione:local-demo",
    "maya-demo",
  );
  const mayaToken = await store.createSession(mayaActor, randomUUID());
  const mayaSession = await store.session(mayaToken);

  // HR Checker (Kabir)
  const kabirActor = await store.resolveIdentity(
    "urn:anvione:local-demo",
    "kabir-demo",
  );
  const kabirToken = await store.createSession(kabirActor, randomUUID());
  const kabirSession = await store.session(kabirToken);

  const hrFetch = async (
    path: string,
    body?: unknown,
    sessionToken: string = mayaToken,
    csrfToken: string = mayaSession.csrfToken,
    method?: string,
  ) =>
    fetch(`http://127.0.0.1:${PORT}/api/v1${path}`, {
      method: method ?? (body ? "POST" : "GET"),
      headers: {
        Cookie: `anvi_dev_session=${sessionToken}`,
        Origin: config.APP_ORIGIN,
        "X-CSRF-Token": csrfToken,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  let candidateCookie = "";
  let candidateCsrf = "";
  let caseId = "";
  let caseVersion: number;

  const candidateFetch = async (
    path: string,
    body?: BodyInit,
    headers: Record<string, string> = {},
    method?: string,
  ) =>
    fetch(`http://127.0.0.1:${CANDIDATE_PORT}/api/candidate/${path}`, {
      method: method ?? (body ? "POST" : "GET"),
      headers: {
        Origin: config.CANDIDATE_ORIGIN,
        Cookie: candidateCookie,
        "X-CSRF-Token": candidateCsrf,
        ...headers,
      },
      ...(body ? { body } : {}),
    });

  let createdEmployeeId: string | null = null;

  // Create active synthetic shift template for Day-1 provisioning
  const shiftStore = new ShiftStore(store);
  const template = await shiftStore.createTemplate(
    mayaActor,
    {
      code: `S${randomUUID().slice(0, 5).toUpperCase()}`,
      name: "General Day Shift",
      startTime: "09:00",
      endTime: "18:00",
      breakMinutes: 60,
      colour: "teal",
    },
    randomUUID(),
  );

  t.after(async () => {
    try {
      const client = await admin.connect();
      const { rows: alwaysTriggers } = await client.query<{
        t: string;
        name: string;
      }>(
        `SELECT tgrelid::regclass::text AS t, tgname AS name FROM pg_trigger
         WHERE tgenabled='A' AND (tgrelid::regclass::text LIKE 'shf_%' OR tgrelid::regclass::text IN ('candidate_document', 'employee_document'))`,
      );
      for (const row of alwaysTriggers) {
        await client.query(`ALTER TABLE ${row.t} DISABLE TRIGGER ${row.name}`);
      }
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL session_replication_role = replica");
        if (template?.id) {
          await client.query("DELETE FROM shf_template WHERE id=$1", [
            template.id,
          ]);
        }
        if (caseId) {
          if (createdEmployeeId) {
            await client.query(
              "DELETE FROM employee_password_token WHERE employee_id=$1",
              [createdEmployeeId],
            );
            await client.query(
              "DELETE FROM employee_auth_otp WHERE employee_id=$1",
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
              "DELETE FROM identity_binding WHERE employee_id=$1",
              [createdEmployeeId],
            );
            await client.query(
              "DELETE FROM shf_change WHERE assignment_id IN (SELECT id FROM shf_assignment WHERE employee_id=$1)",
              [createdEmployeeId],
            );
            await client.query(
              "DELETE FROM shf_assignment WHERE employee_id=$1",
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
            await client.query(
              "UPDATE candidate_case SET employee_id=NULL WHERE id=$1",
              [caseId],
            );
            await client.query("DELETE FROM employee WHERE id=$1", [
              createdEmployeeId,
            ]);
            await client.query(
              "DELETE FROM employee_code_allocation WHERE employee_id=$1",
              [createdEmployeeId],
            );
          }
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
          await client.query(
            "DELETE FROM person WHERE tenant_id=$1 AND lower(name)=lower($2)",
            [mayaActor.tenantId, "Devon Vance"],
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        for (const row of alwaysTriggers) {
          await client.query(
            `ALTER TABLE ${row.t} ENABLE ALWAYS TRIGGER ${row.name}`,
          );
        }
        client.release();
      }
    } finally {
      await app.close();
      await candidate.app.close();
      await admin.end();
    }
  });

  // 1. Create candidate case
  const optionsRes = await hrFetch("/candidates/options");
  assert.equal(optionsRes.status, 200);
  const options = (await optionsRes.json()) as {
    departments: Array<{ id: string }>;
    locations: Array<{ id: string }>;
    managers: Array<{ id: string }>;
  };

  const runTag = randomUUID().slice(0, 8);
  const probePhone1 = `+91 98${Math.floor(10000000 + Math.random() * 90000000)}`;
  const probePhone2 = `+91 98${Math.floor(10000000 + Math.random() * 90000000)}`;

  const createRes = await hrFetch("/candidates", {
    name: "Devon Vance",
    email: `devon.vance.${runTag}@anvi.example`,
    mobile: probePhone1,
    title: "Senior Platform Architect",
    joinedOn: "2026-11-20",
    departmentId: options.departments[0]!.id,
    locationId: options.locations[0]!.id,
    managerId: options.managers[0]!.id,
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as {
    id: string;
    version: number;
    code: string;
  };
  caseId = created.id;
  caseVersion = created.version;
  assert.match(created.code, /^CND-\d{6}$/);

  // Verify sequential candidate reference number allocation
  const seqCandidateRes = await hrFetch("/candidates", {
    name: "Sequential Test Candidate",
    email: `seq.candidate.${runTag}@anvi.example`,
    mobile: probePhone2,
    title: "Staff Engineer",
    joinedOn: "2026-11-20",
    departmentId: options.departments[0]!.id,
    locationId: options.locations[0]!.id,
    managerId: options.managers[0]!.id,
  });
  assert.equal(seqCandidateRes.status, 201);
  const seqCandidate = (await seqCandidateRes.json()) as {
    id: string;
    code: string;
  };
  assert.match(seqCandidate.code, /^CND-\d{6}$/);
  const c1Num = parseInt(created.code.replace("CND-", ""), 10);
  const c2Num = parseInt(seqCandidate.code.replace("CND-", ""), 10);
  assert.ok(c2Num >= c1Num + 1);

  // Clean up sequential probe candidate immediately from candidate intake list
  await admin.query(
    "ALTER TABLE candidate_code_allocation DISABLE TRIGGER candidate_code_allocation_immutable",
  );
  await admin.query("DELETE FROM candidate_case WHERE id=$1", [
    seqCandidate.id,
  ]);
  await admin.query(
    "DELETE FROM candidate_code_allocation WHERE candidate_id=$1",
    [seqCandidate.id],
  );
  await admin.query(
    "ALTER TABLE candidate_code_allocation ENABLE TRIGGER candidate_code_allocation_immutable",
  );

  // 2. Verify activation dossier is blocked at initial state
  const dossier1Res = await hrFetch(`/candidates/${caseId}/activation-dossier`);
  assert.equal(dossier1Res.status, 200);
  const dossier1 = (await dossier1Res.json()) as CandidateActivationDossier;
  assert.equal(dossier1.eligible, false);
  assert.equal(dossier1.preview.code, created.code);
  assert.ok(dossier1.blockers.length >= 3);

  // Attempting activation prematurely must fail with 409
  const prematureActivateRes = await hrFetch(`/candidates/${caseId}/activate`, {
    caseVersion,
    officialEmail: "devon.vance@anvi.co",
    joinedOn: "2026-11-20",
    reason: "Premature activation attempt should fail",
  });
  assert.equal(prematureActivateRes.status, 409);

  // 3. Candidate onboarding flow: invitation, code, login, submission
  const inviteRes = await hrFetch(`/candidates/${caseId}/invitation`, {
    version: caseVersion,
    reason: "Send onboarding invitation to Devon Vance",
  });
  assert.equal(inviteRes.status, 201);

  const trayRes = await hrFetch(`/candidates/${caseId}/delivery-preview`);
  assert.equal(trayRes.status, 200);
  const tray = (await trayRes.json()) as { invitationUrl: string };
  const token = tray.invitationUrl.split("#invite=")[1]!;

  const challengeRes = await fetch(
    `http://127.0.0.1:${CANDIDATE_PORT}/api/candidate/challenge`,
    {
      method: "POST",
      headers: {
        Origin: config.CANDIDATE_ORIGIN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ token }),
    },
  );
  assert.equal(challengeRes.status, 201);
  const challenge = (await challengeRes.json()) as { challengeId: string };

  const codeTrayRes = await hrFetch(`/candidates/${caseId}/delivery-preview`);
  assert.equal(codeTrayRes.status, 200);
  const code = ((await codeTrayRes.json()) as { code: string }).code;

  const exchangeRes = await fetch(
    `http://127.0.0.1:${CANDIDATE_PORT}/api/candidate/exchange`,
    {
      method: "POST",
      headers: {
        Origin: config.CANDIDATE_ORIGIN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ token, challengeId: challenge.challengeId, code }),
    },
  );
  assert.equal(exchangeRes.status, 201);
  const cookieHeader = exchangeRes.headers.get("set-cookie");
  assert.ok(cookieHeader);
  candidateCookie = cookieHeader.split(";")[0]!;

  const sessionRes = await candidateFetch("session");
  assert.equal(sessionRes.status, 200);
  const sessionData = (await sessionRes.json()) as {
    csrfToken: string;
    candidate: { version: number };
  };
  candidateCsrf = sessionData.csrfToken;
  let candidateVersion = sessionData.candidate.version;

  // Candidate saves draft (personal & professional details)
  const draftRes = await candidateFetch(
    "draft",
    JSON.stringify({
      version: candidateVersion,
      draft: {
        preferredName: "Dev",
        introduction: "Specialist in high-scale platform reliability.",
        acknowledged: true,
      },
    }),
    { "Content-Type": "application/json" },
    "PUT",
  );
  assert.equal(draftRes.status, 200);
  const draftData = (await draftRes.json()) as {
    candidate: { version: number };
  };
  assert.ok(draftData.candidate.version >= candidateVersion);

  // 4. Candidate uploads mandatory candidate documents BEFORE final submission
  const mandatoryDocs = [
    {
      category: "government_id",
      title: "National Passport",
      mime: "application/pdf",
    },
    { category: "proof_of_address", title: "Utility Bill", mime: "image/png" },
    {
      category: "education_certificate",
      title: "Master Degree Certificate",
      mime: "application/pdf",
    },
  ];

  const uploadedDocIds: Array<{ id: string; version: number }> = [];

  for (const doc of mandatoryDocs) {
    const boundary = `----WebKitFormBoundary${randomUUID().replace(/-/g, "")}`;
    const headCategory = `--${boundary}\r\nContent-Disposition: form-data; name="category"\r\n\r\n${doc.category}\r\n`;
    const headTitle = `--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\n${doc.title}\r\n`;
    const fileName =
      doc.mime === "image/png" ? `${doc.category}.png` : `${doc.category}.pdf`;
    const headFile = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${doc.mime}\r\n\r\n`;
    const foot = `\r\n--${boundary}--\r\n`;

    const fileBuffer =
      doc.mime === "image/png"
        ? dummyPng
        : Buffer.concat([
            dummyPdf,
            Buffer.from(`\n% category: ${doc.category}\n`),
          ]);
    const bodyBuffer = Buffer.concat([
      Buffer.from(headCategory, "utf8"),
      Buffer.from(headTitle, "utf8"),
      Buffer.from(headFile, "utf8"),
      fileBuffer,
      Buffer.from(foot, "utf8"),
    ]);

    const uploadRes = await candidateFetch(
      "documents",
      bodyBuffer,
      { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      "POST",
    );
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as {
      id: string;
      version: number;
    };
    uploadedDocIds.push(uploaded);
  }

  // Pre-submission replacement: Candidate replaces government_id before clicking final submit
  const replaceBoundary = `----WebKitFormBoundary${randomUUID().replace(/-/g, "")}`;
  const replaceHeadCategory = `--${replaceBoundary}\r\nContent-Disposition: form-data; name="category"\r\n\r\ngovernment_id\r\n`;
  const replaceHeadTitle = `--${replaceBoundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nUpdated National Passport\r\n`;
  const replaceHeadFile = `--${replaceBoundary}\r\nContent-Disposition: form-data; name="file"; filename="passport_updated.pdf"\r\nContent-Type: application/pdf\r\n\r\n`;
  const replaceFoot = `\r\n--${replaceBoundary}--\r\n`;
  const replaceBody = Buffer.concat([
    Buffer.from(replaceHeadCategory, "utf8"),
    Buffer.from(replaceHeadTitle, "utf8"),
    Buffer.from(replaceHeadFile, "utf8"),
    Buffer.concat([dummyPdf, Buffer.from("\n% replaced\n")]),
    Buffer.from(replaceFoot, "utf8"),
  ]);
  const replaceRes = await candidateFetch(
    "documents",
    replaceBody,
    { "Content-Type": `multipart/form-data; boundary=${replaceBoundary}` },
    "POST",
  );
  assert.equal(replaceRes.status, 201);
  const replacedDoc = (await replaceRes.json()) as {
    id: string;
    version: number;
  };
  uploadedDocIds[0] = replacedDoc;

  // Refresh candidate version from session
  const candidateSessionRefresh = await candidateFetch("session");
  assert.equal(candidateSessionRefresh.status, 200);
  candidateVersion = (
    (await candidateSessionRefresh.json()) as { candidate: { version: number } }
  ).candidate.version;

  // Candidate clicks Final Submit
  const submitRes = await candidateFetch(
    "submit",
    JSON.stringify({ version: candidateVersion }),
    { "Content-Type": "application/json" },
    "POST",
  );
  assert.equal(submitRes.status, 201);

  // Post-submission locking: Candidate CANNOT upload any new document after final submission
  const postSubmitBoundary = `----WebKitFormBoundary${randomUUID().replace(/-/g, "")}`;
  const postSubmitBody = Buffer.concat([
    Buffer.from(
      `--${postSubmitBoundary}\r\nContent-Disposition: form-data; name="category"\r\n\r\nprevious_employment\r\n`,
    ),
    Buffer.from(
      `--${postSubmitBoundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nPrevious Employment Letter\r\n`,
    ),
    Buffer.from(
      `--${postSubmitBoundary}\r\nContent-Disposition: form-data; name="file"; filename="employment.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
    ),
    dummyPdf,
    Buffer.from(`\r\n--${postSubmitBoundary}--\r\n`),
  ]);
  const blockedPostSubmitUpload = await candidateFetch(
    "documents",
    postSubmitBody,
    { "Content-Type": `multipart/form-data; boundary=${postSubmitBoundary}` },
    "POST",
  );
  assert.equal(blockedPostSubmitUpload.status, 409);

  // HR reviews and verifies the 3 active documents
  for (const doc of uploadedDocIds) {
    const verifyDocRes = await hrFetch(
      `/candidates/${caseId}/documents/${doc.id}/review`,
      {
        decision: "verified",
        version: doc.version,
      },
    );
    assert.equal(verifyDocRes.status, 201);
  }

  // Refresh caseVersion from HR detail
  const preReviewDetail = await hrFetch(`/candidates/${caseId}`);
  assert.equal(preReviewDetail.status, 200);
  caseVersion = (
    (await preReviewDetail.json()) as { candidate: { version: number } }
  ).candidate.version;

  // 5. HR approves candidate form
  const reviewRes = await hrFetch(`/candidates/${caseId}/review`, {
    version: caseVersion,
    decision: "approved",
    reason: "Form submission verified and approved by HR",
  });
  if (reviewRes.status !== 201) {
    console.error("REVIEW ERROR:", reviewRes.status, await reviewRes.text());
  }
  assert.equal(reviewRes.status, 201);
  caseVersion = ((await reviewRes.json()) as { version: number }).version;

  // 6. Start checklist tasks and complete required tasks
  const startChecklistRes = await hrFetch(`/candidates/${caseId}/checklist`, {
    version: caseVersion,
    reason: "Initialize starter onboarding checklist",
  });
  assert.equal(startChecklistRes.status, 201);

  const detailRes = await hrFetch(`/candidates/${caseId}`);
  assert.equal(detailRes.status, 200);
  const detail = (await detailRes.json()) as {
    candidate: { version: number };
    tasks: Array<{ id: string; required: boolean; version: number }>;
  };
  caseVersion = detail.candidate.version;
  for (const task of detail.tasks) {
    if (task.required) {
      const taskRes = await hrFetch(`/candidates/${caseId}/tasks/${task.id}`, {
        caseVersion,
        version: task.version,
        state: "completed",
        reason: "Mark task complete for activation eligibility",
      });
      assert.equal(taskRes.status, 201);
      caseVersion++;
    }
  }

  // 6. Local Readiness Maker-Checker
  // Maker (Maya) proposes local review
  const proposeRes = await hrFetch(
    `/candidates/${caseId}/local-reviews`,
    {
      caseVersion,
      reason:
        "Candidate intake verified and ready for local readiness sign-off",
    },
    mayaToken,
    mayaSession.csrfToken,
  );
  assert.equal(proposeRes.status, 201);
  caseVersion++;

  // Checker (Aarav) approves local review
  const detailAfterPropose = await hrFetch(`/candidates/${caseId}`);
  const reviewId = (
    (await detailAfterPropose.json()) as {
      localReviews: Array<{ id: string; state: string; version: number }>;
    }
  ).localReviews.find((r) => r.state === "pending")!.id;

  const decideRes = await hrFetch(
    `/candidates/${caseId}/local-reviews/${reviewId}`,
    {
      caseVersion,
      reviewVersion: 1,
      decision: "approved",
      reason: "Confirmed all local readiness controls pass independently",
    },
    kabirToken,
    kabirSession.csrfToken,
  );
  assert.equal(decideRes.status, 201);

  // Refresh caseVersion
  const detailEligibleRes = await hrFetch(`/candidates/${caseId}`);
  caseVersion = (
    (await detailEligibleRes.json()) as { candidate: { version: number } }
  ).candidate.version;

  // 7. Verification: Dossier reports eligible = true with 0 blockers
  const dossierEligibleRes = await hrFetch(
    `/candidates/${caseId}/activation-dossier`,
  );
  assert.equal(dossierEligibleRes.status, 200);
  const dossierEligible =
    (await dossierEligibleRes.json()) as CandidateActivationDossier;
  assert.equal(dossierEligible.eligible, true);
  assert.equal(dossierEligible.blockers.length, 0);
  assert.equal(dossierEligible.preview.name, "Devon Vance");
  assert.equal(dossierEligible.preview.suggestedEmail, "devon.vance@anvi.co");
  assert.equal(dossierEligible.preview.verifiedDocuments.length, 3);
  assert.ok(dossierEligible.preview.shiftTemplates.length > 0);

  const selectedShiftTemplate = dossierEligible.preview.shiftTemplates[0]!.id;

  // Non-@anvi.co official employee emails must be rejected (400)
  const invalidDomainRes = await hrFetch(
    `/candidates/${caseId}/activate`,
    {
      caseVersion,
      officialEmail: "devon.vance@gmail.com",
      joinedOn: "2026-11-20",
      reason: "Attempting to assign non-anvi.co employee email",
    },
    kabirToken,
    kabirSession.csrfToken,
  );
  assert.equal(invalidDomainRes.status, 400);

  // 8. EXECUTE EMPLOYEE ACTIVATION (Reviewer / Checker Kabir activates candidate)
  const activateRes = await hrFetch(
    `/candidates/${caseId}/activate`,
    {
      caseVersion,
      officialEmail: "devon.vance@anvi.co",
      joinedOn: "2026-11-20",
      shiftTemplateId: selectedShiftTemplate,
      reason: "Authorized formal employee activation and Day-1 onboarding",
    },
    kabirToken,
    kabirSession.csrfToken,
  );

  assert.equal(activateRes.status, 201);
  const result = (await activateRes.json()) as CandidateActivationResult;
  assert.equal(result.candidateId, caseId);
  assert.ok(result.employeeId);
  assert.match(result.employeeCode, /^ANV-\d{6}$/);
  assert.equal(result.transferredDocumentsCount, 3);
  assert.equal(result.shiftAssigned, true);
  assert.equal(result.identityBound, true);
  assert.equal(result.status, "activated");
  createdEmployeeId = result.employeeId;

  // 9. Verify Database Records directly
  // A. Person record exists
  const personRes = await admin.query(
    "SELECT id, name, initials FROM person WHERE tenant_id=$1 AND lower(name)=lower($2)",
    [mayaActor.tenantId, "Devon Vance"],
  );
  assert.equal(personRes.rowCount, 1);
  assert.equal(personRes.rows[0].initials, "DV");

  // B. Employee record exists
  const employeeRes = await admin.query(
    "SELECT id, code, email, status, joined_on::text AS joined_on FROM employee WHERE id=$1",
    [createdEmployeeId],
  );
  assert.equal(employeeRes.rowCount, 1);
  assert.equal(employeeRes.rows[0].code, result.employeeCode);
  assert.equal(employeeRes.rows[0].email, "devon.vance@anvi.co");
  assert.equal(employeeRes.rows[0].status, "active");
  assert.equal(employeeRes.rows[0].joined_on, "2026-11-20");

  // C. Code allocation ledger recorded
  const allocRes = await admin.query(
    "SELECT code FROM employee_code_allocation WHERE employee_id=$1",
    [createdEmployeeId],
  );
  assert.equal(allocRes.rowCount, 1);
  assert.equal(allocRes.rows[0].code, result.employeeCode);

  // D. Candidate case linked
  const candidateCaseRes = await admin.query(
    "SELECT employee_id, activated_at FROM candidate_case WHERE id=$1",
    [caseId],
  );
  assert.equal(candidateCaseRes.rows[0].employee_id, createdEmployeeId);
  assert.ok(candidateCaseRes.rows[0].activated_at);

  // E. Transferred personnel documents in employee_document & content
  const empDocsRes = await admin.query(
    "SELECT id, category, title, status FROM employee_document WHERE employee_id=$1 ORDER BY category",
    [createdEmployeeId],
  );
  assert.equal(empDocsRes.rowCount, 3);
  for (const row of empDocsRes.rows) {
    assert.equal(row.status, "verified");
  }
  const contentCountRes = await admin.query(
    "SELECT count(*)::int AS count FROM employee_document_content WHERE document_id = ANY($1::uuid[])",
    [empDocsRes.rows.map((r) => r.id)],
  );
  assert.equal(contentCountRes.rows[0].count, 3);

  // F. Initial shift assignment created
  const shiftRes = await admin.query(
    "SELECT id, template_id, work_date::text AS work_date, status FROM shf_assignment WHERE employee_id=$1",
    [createdEmployeeId],
  );
  assert.equal(shiftRes.rowCount, 1);
  assert.equal(shiftRes.rows[0].template_id, selectedShiftTemplate);
  assert.equal(shiftRes.rows[0].work_date, "2026-11-20");
  assert.equal(shiftRes.rows[0].status, "active");

  // G. Identity binding provisioned
  const bindingRes = await admin.query(
    "SELECT id, active, roles FROM identity_binding WHERE employee_id=$1",
    [createdEmployeeId],
  );
  assert.equal(bindingRes.rowCount, 1);
  assert.equal(bindingRes.rows[0].active, true);
  assert.deepEqual(bindingRes.rows[0].roles, ["employee"]);

  // H. Audit and outbox events recorded (with creator, proposer, reviewer, activator)
  const auditRes = await admin.query(
    "SELECT action, target, details FROM audit_event WHERE action='employee.activated' AND target=$1",
    [createdEmployeeId],
  );
  assert.equal(auditRes.rowCount, 1);
  const auditDetails = auditRes.rows[0].details;
  assert.equal(auditDetails.creator, mayaActor.actorId);
  assert.equal(auditDetails.proposer, mayaActor.actorId);
  assert.equal(auditDetails.reviewer, kabirActor.actorId);
  assert.equal(auditDetails.activator, kabirActor.actorId);

  const outboxRes = await admin.query(
    "SELECT event_type, aggregate_id FROM outbox_event WHERE event_type='employee.activated.v1' AND aggregate_id=$1",
    [createdEmployeeId],
  );
  assert.equal(outboxRes.rowCount, 1);

  // 10. Idempotency: Repeating activation returns existing result cleanly
  const replayRes = await hrFetch(`/candidates/${caseId}/activate`, {
    caseVersion: caseVersion + 1,
    officialEmail: "devon.vance@anvi.co",
    joinedOn: "2026-11-20",
    reason: "Replaying activation request should be idempotent",
  });
  assert.equal(replayRes.status, 201);
  const replayResult = (await replayRes.json()) as CandidateActivationResult;
  assert.equal(replayResult.employeeId, createdEmployeeId);
  assert.equal(replayResult.employeeCode, result.employeeCode);

  // Verify candidate detail returns employeeId and employeeCode
  const finalDetailRes = await hrFetch(`/candidates/${caseId}`);
  assert.equal(finalDetailRes.status, 200);
  const finalDetail = (await finalDetailRes.json()) as {
    candidate: { code: string; employeeId?: string; employeeCode?: string };
  };
  assert.equal(finalDetail.candidate.code, created.code);
  assert.equal(finalDetail.candidate.employeeId, createdEmployeeId);
  assert.equal(finalDetail.candidate.employeeCode, result.employeeCode);

  // 11. Profile Integration: Employee Profile contains candidate intake details
  const empProfileRes = await hrFetch(`/employees/${createdEmployeeId}`);
  assert.equal(empProfileRes.status, 200);
  const empProfile = (await empProfileRes.json()) as {
    id: string;
    code: string;
    intake?: {
      candidateReferenceNumber: string;
      preferredName?: string | null;
      introduction?: string | null;
      activatedAt?: string | null;
    } | null;
  };
  assert.ok(
    empProfile.intake,
    "Employee profile must include candidate intake details",
  );
  assert.equal(empProfile.intake.candidateReferenceNumber, created.code);
  assert.equal(empProfile.intake.preferredName, "Dev");
  assert.equal(
    empProfile.intake.introduction,
    "Specialist in high-scale platform reliability.",
  );
  assert.ok(empProfile.intake.activatedAt);

  // 12. Employee Documents API: Transferred verified documents appear for employee
  const empDocsApiRes = await hrFetch(
    `/employees/${createdEmployeeId}/documents`,
  );
  assert.equal(empDocsApiRes.status, 200);
  const empDocs = (await empDocsApiRes.json()) as {
    items: Array<{
      id: string;
      fileName: string;
      status: string;
      category: string;
    }>;
    total: number;
  };
  assert.ok(
    empDocs.items.length >= 1,
    "Must contain transferred verified documents",
  );
  assert.equal(empDocs.items[0]!.status, "verified");

  // 13. Document Download: Authorized retrieval of document content works
  const docContentRes = await hrFetch(
    `/documents/${empDocs.items[0]!.id}/content`,
  );
  assert.equal(docContentRes.status, 200);
  const docBytes = await docContentRes.arrayBuffer();
  assert.ok(
    docBytes.byteLength > 0,
    "Document download must return valid bytes",
  );

  // 14. Document Deletion Protection: Deletes are rejected by database triggers
  await assert.rejects(
    async () => {
      await admin.query("DELETE FROM employee_document WHERE id=$1", [
        empDocs.items[0]!.id,
      ]);
    },
    /Withdraw or reject a document instead of deleting it/,
    "Database trigger must forbid deleting employee documents",
  );

  // 15. Access Control: Another employee without document.review cannot access these documents
  const aaravActor = await store.resolveIdentity(
    "urn:anvione:local-demo",
    "aarav-demo",
  );
  const aaravToken = await store.createSession(aaravActor, randomUUID());
  const aaravSession = await store.session(aaravToken);
  const aaravFetch = async (path: string) =>
    fetch(`http://127.0.0.1:${PORT}/api/v1${path}`, {
      headers: {
        Cookie: `anvi_dev_session=${aaravToken}`,
        Origin: config.APP_ORIGIN,
        "X-CSRF-Token": aaravSession.csrfToken,
      },
    });

  const unauthDocsRes = await aaravFetch(
    `/employees/${createdEmployeeId}/documents`,
  );
  assert.equal(unauthDocsRes.status, 200);
  const unauthDocs = (await unauthDocsRes.json()) as {
    items: unknown[];
    total: number;
  };
  assert.equal(
    unauthDocs.items.length,
    0,
    "Unauthorized viewer must receive empty document list",
  );
});
