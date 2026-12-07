import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";
import { makePool } from "../packages/database/src/index";
import type {
  EmployeeDetail,
  AttendanceOverview,
} from "../packages/contracts/src/index";

if (
  process.env.NODE_ENV !== "development" ||
  process.env.AUTH_MODE !== "demo"
) {
  throw new Error("Synthetic development database required");
}

for (const name of ["DATABASE_URL", "MIGRATION_DATABASE_URL"]) {
  const url = new URL(process.env[name] ?? "");
  if (
    url.hostname !== "127.0.0.1" ||
    url.port !== "55432" ||
    url.pathname !== "/anvione"
  ) {
    throw new Error("Local Compose database required");
  }
}

const PORT = 4545;
const tenantId = "10000000-0000-4000-8000-000000000001";
const entityId = "20000000-0000-4000-8000-000000000001";
const mayaId = "30000000-0000-4000-8000-000000000001"; // HR Admin & Manager

await test("Unified My Profile and Attendance module integration", async (t) => {
  const config = readConfig({
    ...process.env,
    API_PORT: String(PORT),
    EMAIL_MODE: "preview",
  });
  const { app, store } = await createApp(config);
  const admin = makePool(process.env.MIGRATION_DATABASE_URL!);

  await app.listen(PORT, "127.0.0.1");

  const createdCandidateIds: string[] = [];
  const createdEmployeeIds: string[] = [];
  const createdPersonIds: string[] = [];

  t.after(async () => {
    for (const eid of createdEmployeeIds) {
      try {
        await admin.query(
          "DELETE FROM employee_auth_credential WHERE employee_id=$1",
          [eid],
        );
        await admin.query(
          "DELETE FROM employee_delivery_preview WHERE employee_id=$1",
          [eid],
        );
        await admin.query("DELETE FROM employee_profile WHERE employee_id=$1", [
          eid,
        ]);
        await admin.query(
          "DELETE FROM attendance_record WHERE employee_id=$1",
          [eid],
        );
        await admin.query(
          "DELETE FROM attendance_correction WHERE employee_id=$1",
          [eid],
        );
        await admin.query("DELETE FROM shf_assignment WHERE employee_id=$1", [
          eid,
        ]);
        await admin.query(
          "DELETE FROM employee_document_content WHERE document_id IN (SELECT id FROM employee_document WHERE employee_id=$1)",
          [eid],
        );
        await admin.query(
          "DELETE FROM employee_document WHERE employee_id=$1",
          [eid],
        );
        await admin.query(
          "UPDATE candidate_case SET employee_id=NULL WHERE employee_id=$1",
          [eid],
        );
        await admin.query(
          "DELETE FROM app_session WHERE actor_id IN (SELECT id FROM identity_binding WHERE employee_id=$1)",
          [eid],
        );
        await admin.query("DELETE FROM identity_binding WHERE employee_id=$1", [
          eid,
        ]);
        await admin.query(
          "DELETE FROM employee_code_allocation WHERE employee_id=$1",
          [eid],
        );
        await admin.query("DELETE FROM employee WHERE id=$1", [eid]);
      } catch {
        // employee_profile enforces immutable append-only records via reject_profile_change
      }
    }
    for (const cid of createdCandidateIds) {
      try {
        await admin.query(
          "DELETE FROM candidate_document_content WHERE candidate_id=$1",
          [cid],
        );
        await admin.query(
          "DELETE FROM candidate_document WHERE candidate_id=$1",
          [cid],
        );
        await admin.query("DELETE FROM candidate_task WHERE candidate_id=$1", [
          cid,
        ]);
        await admin.query(
          "DELETE FROM candidate_local_review WHERE candidate_id=$1",
          [cid],
        );
        await admin.query("DELETE FROM candidate_case WHERE id=$1", [cid]);
      } catch (err) {
        console.error("Cleanup candidate error:", err);
      }
    }
    for (const pid of createdPersonIds) {
      try {
        await admin.query("DELETE FROM person WHERE id=$1", [pid]);
      } catch (err) {
        console.error("Cleanup person error:", err);
      }
    }
    await admin.end();
    await store.pool.end();
    await app.close();
  });

  const actor = await store.resolveIdentity(
    "urn:anvione:local-demo",
    "maya-demo",
  );
  const token = await store.createSession(actor, randomUUID());
  const session = await store.session(token);
  const authHeaders = {
    Cookie: `anvi_dev_session=${token}`,
    Origin: config.APP_ORIGIN,
    "X-CSRF-Token": session.csrfToken,
  };

  await t.test(
    "1. Candidate Activation seeds employee_profile and manager correctly",
    async () => {
      const candidateId = randomUUID();
      createdCandidateIds.push(candidateId);

      // Setup active department and location
      const dept = (
        await admin.query<{ id: string }>(
          "SELECT id FROM org_unit WHERE tenant_id=$1 AND kind='department' AND active LIMIT 1",
          [tenantId],
        )
      ).rows[0]!.id;
      const loc = (
        await admin.query<{ id: string }>(
          "SELECT id FROM org_unit WHERE tenant_id=$1 AND kind='location' AND active LIMIT 1",
          [tenantId],
        )
      ).rows[0]!.id;

      const codeRes = await admin.query<{ code: string }>(
        "SELECT issue_candidate_code($1,$2,$3) AS code",
        [tenantId, entityId, candidateId],
      );
      const candidateCode = codeRes.rows[0]?.code ?? "CND-000001";

      // Create candidate case with rich draft intake data
      const draft = {
        preferredName: "Dev Anand",
        introduction: "Senior Software Engineer with 8+ years experience",
        fullNameAsPerAadhaar: "Dev Anand Kumar",
        dobAsPerSsc: "1994-05-15",
        gender: "Male",
        bloodGroup: "O+",
        maritalStatus: "Single",
        fatherName: "Anand Kumar",
        motherName: "Shanti Devi",
        addressPresent: "Flat 402, Sunshine Heights, Outer Ring Road",
        addressPermanent: "House 12, Gandhi Nagar, Patna",
        mobile: "+91 91234 56789",
        emailId: "dev.anand.personal@example.com",
        homeNumber: "+91 98765 43210",
        workNumber: "+91 98765 43211",
        matric10th: "DAV Public School",
        matricYearOfPassing: "2010",
        intermediate12th: "DPS R.K. Puram",
        intermediateYearOfPassing: "2012",
        graduation: "NIT Trichy - B.Tech CSE",
        graduationYearOfPassing: "2016",
        totalExp: "8 Years",
        previousOrganisationName: "Tech Innovations Pvt Ltd",
        initialDesignation: "Software Engineer",
        lastDesignation: "Senior Software Engineer",
        designationCurrent: "Lead Engineer",
        skills: "TypeScript, NestJS, React, PostgreSQL",
        hobbies: "Chess, Reading",
        aadharNumber: "4567 8901 2345",
        panNumber: "ABCDE1234F",
        uanNumber: "100987654321",
        esicNumber: "31000123450000001",
        bankName: "HDFC Bank",
        bankAccountNumber: "50100234567890",
        bankIfscCode: "HDFC0001234",
        bankBranch: "Koramangala, Bangalore",
      };

      await admin.query(
        `INSERT INTO candidate_case(
         id, code, tenant_id, entity_id, name, email, mobile, title,
         department_id, location_id, manager_id, joined_on,
         state, version, draft
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'approved',1,$13)`,
        [
          candidateId,
          candidateCode,
          tenantId,
          entityId,
          "Dev Anand",
          "dev.anand.personal@example.com",
          "+91 91234 56789",
          "Senior Software Engineer",
          dept,
          loc,
          mayaId,
          "2026-11-01",
          JSON.stringify(draft),
        ],
      );

      // Add local readiness review
      await admin.query(
        `INSERT INTO candidate_local_review(
         id, candidate_id, state, proposed_by, proposer_label, proposal_note,
         decided_by, decision_note, decided_at, version
       ) VALUES ($1,$2,'approved',$3,'HR Admin','Ready for activation',$3,'Approved for activation',now(),1)`,
        [randomUUID(), candidateId, mayaId],
      );

      // Add mandatory verified documents
      for (const cat of [
        "government_id",
        "proof_of_address",
        "education_certificate",
        "previous_employment",
        "bank_document",
      ]) {
        const docId = randomUUID();
        const content = Buffer.from(`dummy content for ${cat}`);
        const sha256 = createHash("sha256").update(content).digest("hex");
        await admin.query(
          `INSERT INTO candidate_document(
           id, candidate_id, category, title, file_name,
           content_type, size_bytes, sha256, status, version, reviewer_label, reviewed_at
         ) VALUES ($1,$2,$3,$4,$5,'application/pdf',$6,$7,'verified',1,'HR Admin',now())`,
          [
            docId,
            candidateId,
            cat,
            `${cat} Title`,
            `${cat}.pdf`,
            content.length,
            sha256,
          ],
        );
        await admin.query(
          `INSERT INTO candidate_document_content(document_id, candidate_id, bytes) VALUES ($1,$2,$3)`,
          [docId, candidateId, content],
        );
      }

      // Activate candidate via HR API
      const officialEmail = `dev.${Date.now()}@anvi.co`;
      const activateRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/candidates/${candidateId}/activate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
          },
          body: JSON.stringify({
            caseVersion: 1,
            officialEmail,
            joinedOn: "2026-11-19",
            managerId: mayaId,
            reason: "Completed onboarding checklist and verified documents",
          }),
        },
      );

      const activateText = await activateRes.text();
      if (activateRes.status !== 201) {
        console.error(
          "Activation failed with status:",
          activateRes.status,
          activateText,
        );
      }
      assert.equal(
        activateRes.status,
        201,
        `Activation should return 201 Created: ${activateText}`,
      );
      const activateBody = JSON.parse(activateText);
      assert.equal(activateBody.status, "activated");
      const newEmployeeId = activateBody.employeeId;
      createdEmployeeIds.push(newEmployeeId);

      // Verify employee_profile was seeded with AES-256-GCM ciphertexts
      const profileRow = await admin.query(
        "SELECT personal_phone, personal_email, emergency_name, address_line1, version FROM employee_profile WHERE employee_id=$1",
        [newEmployeeId],
      );
      assert.equal(
        profileRow.rowCount,
        1,
        "employee_profile should be seeded upon activation",
      );
      assert.ok(
        profileRow.rows[0].personal_phone,
        "personal_phone ciphertext should be populated",
      );
      assert.ok(
        profileRow.rows[0].personal_email,
        "personal_email ciphertext should be populated",
      );
      assert.ok(
        profileRow.rows[0].emergency_name,
        "emergency_name ciphertext should be populated",
      );
      assert.ok(
        profileRow.rows[0].address_line1,
        "address_line1 ciphertext should be populated",
      );
      assert.equal(
        profileRow.rows[0].version,
        1,
        "Initial profile version should be 1",
      );

      // Verify GET /api/v1/employees/:id returns manager and masked statutory data
      const empRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/employees/${newEmployeeId}`,
        {
          headers: authHeaders,
        },
      );
      assert.equal(empRes.status, 200, "Employee detail should return 200 OK");
      const empData: EmployeeDetail = await empRes.json();

      assert.equal(empData.name, "Dev Anand");
      assert.equal(empData.email, officialEmail);
      assert.ok(empData.manager, "Reporting manager should be resolved");
      assert.equal(empData.manager.id, mayaId);
      assert.equal(empData.manager.name, "Maya Iyer");

      // Verify rich intake profile
      assert.ok(empData.intake, "Intake profile should be returned");
      assert.equal(empData.intake.candidateReferenceNumber, candidateCode);
      assert.equal(empData.intake.personal?.bloodGroup, "O+");
      assert.equal(
        empData.intake.education?.graduation,
        "NIT Trichy - B.Tech CSE",
      );
      assert.equal(
        empData.intake.experience?.previousOrganisationName,
        "Tech Innovations Pvt Ltd",
      );
      assert.equal(
        empData.intake.skills?.skills,
        "TypeScript, NestJS, React, PostgreSQL",
      );

      // Verify statutory identifiers are masked (never plaintext in API response)
      assert.ok(
        empData.intake.statutoryMasked?.aadharNumberMasked?.endsWith("2345"),
      );
      assert.ok(
        empData.intake.statutoryMasked?.aadharNumberMasked?.includes("XXXX"),
      );
      assert.ok(
        empData.intake.statutoryMasked?.panNumberMasked?.endsWith("234F"),
      );
      assert.ok(
        empData.intake.statutoryMasked?.bankAccountNumberMasked?.endsWith(
          "7890",
        ),
      );
    },
  );

  await t.test(
    "2. Attendance Module: Overview with Summary and Month Selector",
    async () => {
      // Switch session to employee role for Maya to view attendance.self
      const switchRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/session/role-context`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
          },
          body: JSON.stringify({ role: "employee" }),
        },
      );
      assert.equal(
        switchRes.status,
        201,
        "Switch to employee role should return 201",
      );
      const setCookie = switchRes.headers.get("set-cookie");
      assert.ok(setCookie, "Set-Cookie header must be returned");
      const newSessionToken = setCookie.split(";")[0]!.split("=")[1]!;
      const newSession = await store.session(newSessionToken);
      const empHeaders = {
        Cookie: `anvi_dev_session=${newSessionToken}`,
        Origin: config.APP_ORIGIN,
        "X-CSRF-Token": newSession.csrfToken,
      };

      const attRes = await fetch(`http://127.0.0.1:${PORT}/api/v1/attendance`, {
        headers: empHeaders,
      });
      assert.equal(
        attRes.status,
        200,
        "Attendance overview should return 200 OK",
      );
      const attData: AttendanceOverview = await attRes.json();

      assert.ok(attData.today, "Today's date should be present");
      assert.ok(attData.now, "Current clock should be present");
      assert.ok(Array.isArray(attData.days), "Days array should be returned");
      assert.equal(
        attData.days.length,
        30,
        "Default view should return 30 days",
      );
      assert.ok(attData.summary, "Summary object should be present");
      assert.equal(typeof attData.summary.totalWorkedMinutes, "number");
      assert.equal(typeof attData.summary.averageDailyMinutes, "number");
      assert.equal(typeof attData.summary.presentDays, "number");

      // Test specific month query
      const novRes = await fetch(
        `http://127.0.0.1:${PORT}/api/v1/attendance?month=2026-11`,
        {
          headers: empHeaders,
        },
      );
      assert.equal(
        novRes.status,
        200,
        "November attendance should return 200 OK",
      );
      const novData: AttendanceOverview = await novRes.json();
      assert.equal(novData.selectedMonth, "2026-11");
      assert.equal(novData.days.length, 30, "November has 30 days");
      assert.ok(novData.summary, "Month summary should be returned");
    },
  );
});
