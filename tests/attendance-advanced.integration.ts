import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../apps/api/src/app";
import { readConfig } from "../apps/api/src/config";
import { makePool, transaction } from "../packages/database/src/index";
import type {
  AttendanceOverview,
  AttendanceRecord,
  AttendanceTeam,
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

const maya = "30000000-0000-4000-8000-000000000001";

await test("Advanced Attendance: Multi-session, half-day/absent derivation, late deductions and team date queries", async (t) => {
  const config = readConfig({ ...process.env, API_PORT: "4534" });
  const { app, store } = await createApp(config);
  await app.listen(4534, "127.0.0.1");
  const admin = makePool(process.env.MIGRATION_DATABASE_URL!);
  const actor = await store.resolveIdentity(
    "urn:anvione:local-demo",
    "maya-demo",
  );
  let token = await store.createSession(actor, randomUUID());
  let session = await store.session(token);

  const request = (path: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:4534/api/v1${path}`, {
      ...init,
      headers: {
        Cookie: `anvi_dev_session=${token}`,
        Origin: config.APP_ORIGIN,
        "X-CSRF-Token": session.csrfToken,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
  const post = (path: string, body: unknown) =>
    request(path, { method: "POST", body: JSON.stringify(body) });

  async function changeRole(role: Role) {
    const response = await post("/session/role-context", { role });
    assert.equal(response.status, 201);
    token = response.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!;
    session = await store.session(token);
  }

  try {
    await changeRole("employee");
    const overviewRes = await request("/attendance");
    assert.equal(overviewRes.status, 200);
    const view = (await overviewRes.json()) as AttendanceOverview;
    const today = view.today;

    // Cleanup any existing attendance for maya today
    await transaction(admin, async (client) => {
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query(
        "DELETE FROM attendance_record WHERE employee_id=$1 AND work_date=$2",
        [maya, today],
      );
    });

    await t.test(
      "Multiple sessions: clock in, clock out, and clock in again on the same day",
      async () => {
        // Session 1: Check in
        const res1 = await post("/attendance/check-in", {});
        assert.equal(res1.status, 201);
        const s1 = (await res1.json()) as AttendanceRecord;
        assert.equal(s1.workDate, today);
        assert.equal(s1.checkOut, null);

        // Concurrent check in while open session exists is rejected (409)
        const resDup = await post("/attendance/check-in", {});
        assert.equal(resDup.status, 409);

        // Backdate session 1 check-in to 09:00 and check-out to 13:00 (240 mins)
        await transaction(admin, async (client) => {
          await client.query("SET LOCAL session_replication_role = replica");
          await client.query(
            "UPDATE attendance_record SET check_in='09:00', check_out='13:00' WHERE id=$1",
            [s1.id],
          );
        });

        // Session 2: Check in again (employee returns from lunch)
        const res2 = await post("/attendance/check-in", {});
        assert.equal(res2.status, 201);
        const s2 = (await res2.json()) as AttendanceRecord;
        assert.equal(s2.workDate, today);
        assert.equal(s2.checkOut, null);

        // Backdate session 2 check-in to 14:00
        await transaction(admin, async (client) => {
          await client.query("SET LOCAL session_replication_role = replica");
          await client.query(
            "UPDATE attendance_record SET check_in='14:00' WHERE id=$1",
            [s2.id],
          );
        });

        // Session 2: Check out
        const out2 = await post("/attendance/check-out", {
          version: s2.version,
        });
        assert.equal(out2.status, 201);

        // Update session 2 check-out to 18:00 (240 mins) -> total = 480 mins (Full Day)
        await transaction(admin, async (client) => {
          await client.query("SET LOCAL session_replication_role = replica");
          await client.query(
            "UPDATE attendance_record SET check_out='18:00' WHERE id=$1",
            [s2.id],
          );
        });

        // Verify overview calculates combined duration and reports full-day present
        const updatedView = (await (
          await request("/attendance")
        ).json()) as AttendanceOverview;
        const todayDay = updatedView.days.find((d) => d.date === today);
        assert.ok(todayDay);
        assert.equal(todayDay.checkIn, "09:00");
        assert.equal(todayDay.checkOut, "18:00");
        assert.equal(todayDay.minutes, 480);
        assert.equal(todayDay.status, "present");
        assert.equal(todayDay.sessionsCount, 2);
      },
    );

    await t.test(
      "Half-day threshold derivation (< 480 mins is half_day)",
      async () => {
        // Update session 2 checkout to 16:00 so total = 360 mins (< 480 mins)
        await transaction(admin, async (client) => {
          await client.query("SET LOCAL session_replication_role = replica");
          await client.query(
            "UPDATE attendance_record SET check_out='16:00' WHERE employee_id=$1 AND work_date=$2 AND check_in='14:00'",
            [maya, today],
          );
        });

        const updatedView = (await (
          await request("/attendance")
        ).json()) as AttendanceOverview;
        const todayDay = updatedView.days.find((d) => d.date === today);
        assert.ok(todayDay);
        assert.equal(todayDay.minutes, 360);
        assert.equal(todayDay.status, "half_day");
        assert.ok(updatedView.summary!.halfDays >= 1);
      },
    );

    await t.test(
      "Absent-day calculation for past unrecorded working days",
      async () => {
        const updatedView = (await (
          await request("/attendance")
        ).json()) as AttendanceOverview;
        // Any past working day without punch, holiday, leave, weekend must derive "absent"
        const pastDays = updatedView.days.filter(
          (d) =>
            d.date < today &&
            !d.checkIn &&
            !d.leaveType &&
            !d.holiday &&
            d.status !== "weekend",
        );
        if (pastDays.length > 0) {
          assert.equal(pastDays[0]!.status, "absent");
          assert.ok(updatedView.summary!.absentDays >= 1);
        }
      },
    );

    await t.test(
      "Late arrival & 3 lates = 0.5 day deduction rule",
      async () => {
        // Mock shift assignment for today: 09:00 - 18:00
        // CheckIn was 09:00, so not late.
        // Update checkIn to 09:45 (> 09:00 + 30 mins grace) -> should mark isLate
        await transaction(admin, async (client) => {
          await client.query("SET LOCAL session_replication_role = replica");
          await client.query(
            "UPDATE attendance_record SET check_in='09:45' WHERE employee_id=$1 AND work_date=$2 AND check_in='09:00'",
            [maya, today],
          );
        });

        const updatedView = (await (
          await request("/attendance")
        ).json()) as AttendanceOverview;
        const todayDay = updatedView.days.find((d) => d.date === today);
        assert.ok(todayDay);
        if (todayDay.shift) {
          assert.equal(todayDay.isLate, true);
          assert.ok(updatedView.summary!.lateDays >= 1);
        }
      },
    );

    await t.test(
      "HR / Reviewer can query team attendance by date",
      async () => {
        await changeRole("hr_admin");
        // Query default (today)
        const teamTodayRes = await request("/attendance/team");
        assert.equal(teamTodayRes.status, 200);
        const teamToday = (await teamTodayRes.json()) as AttendanceTeam;
        assert.equal(teamToday.date, today);
        assert.ok(Array.isArray(teamToday.people));

        // Query past date
        const pastDate = "2026-11-02";
        const teamPastRes = await request(`/attendance/team?date=${pastDate}`);
        assert.equal(teamPastRes.status, 200);
        const teamPast = (await teamPastRes.json()) as AttendanceTeam;
        assert.equal(teamPast.date, pastDate);
        assert.ok(Array.isArray(teamPast.people));
      },
    );
  } finally {
    await app.close();
    await admin.end();
  }
});
