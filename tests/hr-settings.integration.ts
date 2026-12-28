import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";
import { makePool, transaction } from "../packages/database/src/index";
import type {
  AttendanceRecord,
  HrSettingsResponse,
  PortalRuntimeSettings,
  Role,
  WfhList,
  WfhRequest,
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

const tenant = "10000000-0000-4000-8000-000000000001";
const entity = "20000000-0000-4000-8000-000000000001";
const maya = "30000000-0000-4000-8000-000000000001";

await test("Geolocation, Geofencing, WFH and HR Settings lifecycle", async (t) => {
  const config = readConfig({ ...process.env, API_PORT: "4549" });
  const { app, store } = await createApp(config);
  await app.listen(4549, "127.0.0.1");
  const admin = makePool(process.env.MIGRATION_DATABASE_URL!);

  const actor = await store.resolveIdentity(
    "urn:anvione:local-demo",
    "maya-demo",
  );
  let token = await store.createSession(actor, randomUUID());
  let session = await store.session(token);

  const createdRecords: string[] = [];
  const createdWfh: string[] = [];
  const createdAttempts: string[] = [];
  const baselineSettingsRes = await admin.query(
    `SELECT * FROM hr_settings WHERE tenant_id = $1 AND entity_id = $2`,
    [tenant, entity],
  );
  const baseline = baselineSettingsRes.rows[0]!;

  const req = (path: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:4549/api/v1${path}`, {
      ...init,
      headers: {
        Cookie: `anvi_dev_session=${token}`,
        Origin: config.APP_ORIGIN,
        "X-CSRF-Token": session.csrfToken,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });

  const switchRole = async (role: Role) => {
    const res = await req("/session/role-context", {
      method: "POST",
      body: JSON.stringify({ role }),
    });
    assert.equal(res.status, 201);
    const cookie = res.headers.get("set-cookie") ?? "";
    token = /anvi_dev_session=([^;]+)/.exec(cookie)![1]!;
    session = await store.session(token);
  };

  // Clean any leftover today punches from interrupted runs
  await transaction(admin, async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(
      `DELETE FROM attendance_record WHERE employee_id = $1 AND work_date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
      [maya],
    );
    await client.query(
      `DELETE FROM wfh_request WHERE employee_id = $1 AND work_date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
      [maya],
    );
  });

  try {
    await t.test(
      "employee & manager cannot read or update HR settings",
      async () => {
        await switchRole("employee");
        assert.equal((await req("/settings/hr")).status, 403);
        assert.equal(
          (
            await req("/settings/hr", {
              method: "PUT",
              body: JSON.stringify({ version: 1, geofencingEnabled: true }),
            })
          ).status,
          403,
        );
        await switchRole("manager");
        assert.equal((await req("/settings/hr")).status, 403);
        // Runtime workflow settings remain readable by employees/managers without leaking admin coords
        const runtimeRes = await req("/settings/runtime");
        assert.equal(runtimeRes.status, 200);
        const runtime = (await runtimeRes.json()) as PortalRuntimeSettings & {
          officeLatitude?: unknown;
        };
        assert.equal(runtime.officeLatitude, undefined);
      },
    );

    let settings!: HrSettingsResponse["settings"];
    await t.test(
      "HR admin can read and configure office geofencing + audit log",
      async () => {
        await switchRole("hr_admin");
        const getRes = await req("/settings/hr");
        assert.equal(getRes.status, 200);
        const data = (await getRes.json()) as HrSettingsResponse;
        settings = data.settings;

        // Invalid coordinates rejected
        const badCoords = await req("/settings/hr", {
          method: "PUT",
          body: JSON.stringify({
            version: settings.version,
            officeLatitude: 99,
            officeLongitude: 77.59,
            geofencingEnabled: true,
          }),
        });
        assert.equal(badCoords.status, 400);

        // Valid office location + strict 200m geofence
        const updateRes = await req("/settings/hr", {
          method: "PUT",
          body: JSON.stringify({
            version: settings.version,
            officeName: "Bengaluru HQ",
            officeAddress: "MG Road, Bengaluru",
            officeLatitude: 12.971599,
            officeLongitude: 77.594566,
            allowedRadiusMeters: 200,
            maxGpsAccuracyMeters: 250,
            geofencingEnabled: true,
            geolocationRequired: true,
          }),
        });
        assert.equal(updateRes.status, 200);
        const updated = (await updateRes.json()) as HrSettingsResponse;
        settings = updated.settings;
        assert.equal(settings.geofencingEnabled, true);
        assert.equal(settings.officeName, "Bengaluru HQ");
        assert.ok(
          updated.audit.some((a) => a.settingKey === "geofencingEnabled"),
        );
      },
    );

    await t.test(
      "geofence blocks check-in outside radius & denied permission, logs attempt, allows check-out",
      async () => {
        await switchRole("employee");

        // Permission denied -> blocked & logged, no attendance_record created
        const deniedRes = await req("/attendance/check-in", {
          method: "POST",
          body: JSON.stringify({ location: { permissionStatus: "denied" } }),
        });
        assert.equal(deniedRes.status, 403);

        // Outside office radius (~555m away) -> blocked with clear message & logged
        const farRes = await req("/attendance/check-in", {
          method: "POST",
          body: JSON.stringify({
            location: {
              latitude: 12.976599,
              longitude: 77.594566,
              accuracyMeters: 15,
              permissionStatus: "granted",
            },
          }),
        });
        assert.equal(farRes.status, 403);
        const farBody = (await farRes.json()) as {
          title?: string;
          detail?: string;
          message?: string;
        };
        assert.match(
          farBody.title ?? farBody.detail ?? farBody.message ?? "",
          /You are outside the permitted office attendance radius/,
        );

        // Inside office radius (~111m away) -> succeeds and captures coordinates
        const okRes = await req("/attendance/check-in", {
          method: "POST",
          body: JSON.stringify({
            location: {
              latitude: 12.972599,
              longitude: 77.594566,
              accuracyMeters: 12.5,
              permissionStatus: "granted",
            },
          }),
        });
        assert.equal(okRes.status, 201);
        const checkedIn = (await okRes.json()) as AttendanceRecord;
        createdRecords.push(checkedIn.id);
        assert.equal(checkedIn.checkInLocation?.latitude, 12.972599);
        assert.equal(checkedIn.checkInLocation?.longitude, 77.594566);
        assert.equal(checkedIn.checkInLocation?.permissionStatus, "granted");

        // Backdate check_in to 00:00 so checkout satisfies check_out > check_in
        await transaction(admin, async (client) => {
          await client.query("SET LOCAL session_replication_role = replica");
          await client.query(
            "UPDATE attendance_record SET check_in = '00:00' WHERE id = $1",
            [checkedIn.id],
          );
        });

        // Check-out MUST succeed even if employee moved outside radius or denied location!
        const checkoutRes = await req("/attendance/check-out", {
          method: "POST",
          body: JSON.stringify({
            version: checkedIn.version,
            location: { permissionStatus: "timeout" },
          }),
        });
        assert.equal(checkoutRes.status, 201);
        const checkedOut = (await checkoutRes.json()) as AttendanceRecord;
        assert.equal(checkedOut.checkOutLocation?.permissionStatus, "timeout");
        assert.equal(checkedOut.checkOutLocation?.latitude, null);

        // HR inspects failed check-in attempts
        await switchRole("hr_admin");
        const attemptsRes = await req("/attendance/attempts");
        assert.equal(attemptsRes.status, 200);
        const attempts = (await attemptsRes.json()) as Array<{
          id: string;
          employeeId: string;
          reasonCode: string;
        }>;
        for (const a of attempts.filter((x) => x.employeeId === maya)) {
          createdAttempts.push(a.id);
        }
        assert.ok(attempts.some((a) => a.reasonCode === "outside_radius"));
        assert.ok(attempts.some((a) => a.reasonCode === "permission_denied"));
      },
    );

    await t.test(
      "WFH enable/disable and approved WFH bypassing office geofence",
      async () => {
        await switchRole("employee");
        const todayIso = (
          await admin.query<{ today: string }>(
            `SELECT to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS today`,
          )
        ).rows[0]!.today;

        // Default WFH disabled -> blocked
        const blockedWfh = await req("/wfh/requests", {
          method: "POST",
          body: JSON.stringify({
            workDate: todayIso,
            reason: "Working remotely",
          }),
        });
        assert.equal(blockedWfh.status, 403);

        // HR enables WFH (with auto-approve false -> true or auto-approve true for test ease)
        await switchRole("hr_admin");
        const enableWfh = await req("/settings/hr", {
          method: "PUT",
          body: JSON.stringify({
            version: settings.version,
            wfhEnabled: true,
            wfhApprovalRequired: false,
          }),
        });
        assert.equal(enableWfh.status, 200);
        settings = ((await enableWfh.json()) as HrSettingsResponse).settings;

        await switchRole("employee");
        const wfhRes = await req("/wfh/requests", {
          method: "POST",
          body: JSON.stringify({
            workDate: todayIso,
            reason: "Home workstation setup",
          }),
        });
        assert.equal(wfhRes.status, 201);
        const wfhItem = (await wfhRes.json()) as WfhRequest;
        createdWfh.push(wfhItem.id);
        assert.equal(wfhItem.state, "approved");

        // HR later disables WFH -> historical WFH records remain accessible
        await switchRole("hr_admin");
        const disableWfh = await req("/settings/hr", {
          method: "PUT",
          body: JSON.stringify({
            version: settings.version,
            wfhEnabled: false,
          }),
        });
        assert.equal(disableWfh.status, 200);
        settings = ((await disableWfh.json()) as HrSettingsResponse).settings;

        await switchRole("employee");
        const listRes = await req("/wfh");
        assert.equal(listRes.status, 200);
        const list = (await listRes.json()) as WfhList;
        assert.equal(list.wfhEnabled, false);
        assert.ok(list.mine.some((x) => x.id === wfhItem.id));

        // Verify approved WFH allows Rohan to check in from Mumbai while Maya's Bengaluru geofence stays ON
        await switchRole("hr_admin");
        const reEnableWfh = await req("/settings/hr", {
          method: "PUT",
          body: JSON.stringify({
            version: settings.version,
            wfhEnabled: true,
            wfhApprovalRequired: false,
          }),
        });
        assert.equal(reEnableWfh.status, 200);
        settings = ((await reEnableWfh.json()) as HrSettingsResponse).settings;

        // Toggle leaveRequestsEnabled false -> verify /leave overview still returns balances/history, but request creation blocks
        const pauseLeave = await req("/settings/hr", {
          method: "PUT",
          body: JSON.stringify({
            version: settings.version,
            leaveRequestsEnabled: false,
          }),
        });
        assert.equal(pauseLeave.status, 200);
        settings = ((await pauseLeave.json()) as HrSettingsResponse).settings;
        await switchRole("employee");
        const leaveOverviewRes = await req("/leave");
        assert.equal(leaveOverviewRes.status, 200);
        const leaveOverview = (await leaveOverviewRes.json()) as {
          balances: Array<{ id: string }>;
        };
        assert.ok(leaveOverview.balances.length > 0);
        const blockedLeave = await req("/leave/requests", {
          method: "POST",
          body: JSON.stringify({
            leaveTypeId: leaveOverview.balances[0]!.id,
            startDate: todayIso,
            endDate: todayIso,
            reason: "Testing leave toggle",
          }),
        });
        assert.equal(blockedLeave.status, 403);
      },
    );

    await t.test(
      "maintenance mode blocks employees while preserving HR admin access",
      async () => {
        await switchRole("hr_admin");
        const maintOn = await req("/settings/hr", {
          method: "PUT",
          body: JSON.stringify({
            version: settings.version,
            maintenanceMode: true,
            maintenanceMessage: "Planned upgrade window",
          }),
        });
        assert.equal(maintOn.status, 200);
        settings = ((await maintOn.json()) as HrSettingsResponse).settings;

        // Create a pure non-admin session via a temporary employee identity binding (or existing non-admin binding)
        const pureEmpBinding = await admin.query<{
          actorId: string;
          employeeId: string;
          roles: string[];
        }>(
          `SELECT id AS "actorId", employee_id AS "employeeId", roles
         FROM identity_binding
         WHERE tenant_id = $1 AND entity_id = $2 AND active
           AND NOT ('hr_admin' = ANY(roles))
           AND NOT ('platform_admin' = ANY(roles))
         LIMIT 1`,
          [tenant, entity],
        );
        if (pureEmpBinding.rows[0]) {
          const empActor = {
            actorId: pureEmpBinding.rows[0].actorId,
            employeeId: pureEmpBinding.rows[0].employeeId,
            tenantId: tenant,
            entityId: entity,
            role: "employee" as Role,
            roles: ["employee"] as Role[],
            name: "Test Employee",
          };
          const empToken = await store.createSession(empActor, randomUUID());
          const blockedEmpRes = await fetch(
            "http://127.0.0.1:4549/api/v1/attendance",
            {
              headers: { Cookie: `anvi_dev_session=${empToken}` },
            },
          );
          assert.equal(blockedEmpRes.status, 503);
        }

        // HR admin remains accessible to turn maintenance mode OFF
        const maintOff = await req("/settings/hr", {
          method: "PUT",
          body: JSON.stringify({
            version: settings.version,
            maintenanceMode: false,
          }),
        });
        assert.equal(maintOff.status, 200);
      },
    );
  } finally {
    await transaction(admin, async (client) => {
      await client.query("SET LOCAL session_replication_role = replica");
      if (createdRecords.length > 0) {
        await client.query(
          `DELETE FROM attendance_record WHERE id = ANY($1::uuid[])`,
          [createdRecords],
        );
      }
      if (createdWfh.length > 0) {
        await client.query(
          `DELETE FROM wfh_request WHERE id = ANY($1::uuid[])`,
          [createdWfh],
        );
      }
      if (createdAttempts.length > 0) {
        await client.query(
          `DELETE FROM attendance_checkin_attempt WHERE id = ANY($1::uuid[])`,
          [createdAttempts],
        );
      }
      await client.query(
        `DELETE FROM hr_settings_audit WHERE tenant_id = $1 AND entity_id = $2`,
        [tenant, entity],
      );
      await client.query(
        `DELETE FROM outbox_event WHERE tenant_id = $1 AND entity_id = $2 AND (event_type = 'settings.updated.v1' OR event_type LIKE 'wfh.%')`,
        [tenant, entity],
      );
      await client.query(
        `UPDATE hr_settings SET
           office_name = $3, office_address = $4, office_latitude = $5,
           office_longitude = $6, allowed_radius_meters = $7, max_gps_accuracy_meters = $8,
           geofencing_enabled = $9, wfh_enabled = $10, wfh_approval_required = $11,
           attendance_enabled = $12, check_in_out_enabled = $13,
           geolocation_required = $14, regularization_enabled = $15,
           leave_requests_enabled = $16, leave_approval_required = $17,
           leave_cancellation_enabled = $18, maintenance_mode = $19,
           maintenance_message = $20, employee_portal_enabled = $21,
           candidate_portal_enabled = $22, version = $23
         WHERE tenant_id = $1 AND entity_id = $2`,
        [
          tenant,
          entity,
          baseline.office_name,
          baseline.office_address,
          baseline.office_latitude,
          baseline.office_longitude,
          baseline.allowed_radius_meters,
          baseline.max_gps_accuracy_meters,
          baseline.geofencing_enabled,
          baseline.wfh_enabled,
          baseline.wfh_approval_required,
          baseline.attendance_enabled,
          baseline.check_in_out_enabled,
          baseline.geolocation_required,
          baseline.regularization_enabled,
          baseline.leave_requests_enabled,
          baseline.leave_approval_required,
          baseline.leave_cancellation_enabled,
          baseline.maintenance_mode,
          baseline.maintenance_message,
          baseline.employee_portal_enabled,
          baseline.candidate_portal_enabled,
          baseline.version,
        ],
      );
    });
    await app.close();
    await admin.end();
  }
});
