import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import type { Pool } from "pg";
import { audit, scoped, type PoolClient } from "@anvi/database";
import type { Principal } from "@anvi/authz";
import {
  attendanceCheckInAttemptSchema,
  hrSettingsAuditEntrySchema,
  hrSettingsLeaveTypeSchema,
  hrSettingsResponseSchema,
  hrSettingsSchema,
  portalRuntimeSettingsSchema,
  type HrSettings,
  type HrSettingsResponse,
  type HrSettingsUpdate,
  type PortalRuntimeSettings,
} from "@anvi/contracts";
import type { PlatformStore } from "./platform.store";

const settingsColumns = `
  s.office_name AS "officeName",
  s.office_address AS "officeAddress",
  s.office_latitude AS "officeLatitude",
  s.office_longitude AS "officeLongitude",
  s.allowed_radius_meters AS "allowedRadiusMeters",
  s.max_gps_accuracy_meters AS "maxGpsAccuracyMeters",
  s.geofencing_enabled AS "geofencingEnabled",
  s.wfh_enabled AS "wfhEnabled",
  s.wfh_approval_required AS "wfhApprovalRequired",
  s.attendance_enabled AS "attendanceEnabled",
  s.check_in_out_enabled AS "checkInOutEnabled",
  to_char(s.work_start_time, 'HH24:MI') AS "workStartTime",
  to_char(s.work_end_time, 'HH24:MI') AS "workEndTime",
  s.late_grace_minutes AS "lateGraceMinutes",
  s.half_day_minutes AS "halfDayMinutes",
  s.full_day_minutes AS "fullDayMinutes",
  s.geolocation_required AS "geolocationRequired",
  s.regularization_enabled AS "regularizationEnabled",
  s.leave_requests_enabled AS "leaveRequestsEnabled",
  s.leave_approval_required AS "leaveApprovalRequired",
  s.leave_cancellation_enabled AS "leaveCancellationEnabled",
  s.maintenance_mode AS "maintenanceMode",
  s.maintenance_message AS "maintenanceMessage",
  s.employee_portal_enabled AS "employeePortalEnabled",
  s.candidate_portal_enabled AS "candidatePortalEnabled",
  s.email_notifications_enabled AS "emailNotificationsEnabled",
  s.in_app_notifications_enabled AS "inAppNotificationsEnabled",
  s.announcement_enabled AS "announcementEnabled",
  s.announcement_title AS "announcementTitle",
  s.announcement_message AS "announcementMessage",
  s.version,
  to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt"
`;

const DEFAULT_PORTAL_ACCESS = {
  maintenanceMode: false,
  maintenanceMessage:
    "The portal is temporarily undergoing scheduled maintenance. Please check back shortly.",
  employeePortalEnabled: true,
  candidatePortalEnabled: true,
};

export interface FullGeoSettingsRow {
  officeLatitude: number | null;
  officeLongitude: number | null;
  allowedRadiusMeters: number;
  maxGpsAccuracyMeters: number;
  geofencingEnabled: boolean;
  geolocationRequired: boolean;
}

const AUDITABLE_KEYS: Array<keyof HrSettings> = [
  "officeName",
  "officeAddress",
  "officeLatitude",
  "officeLongitude",
  "allowedRadiusMeters",
  "maxGpsAccuracyMeters",
  "geofencingEnabled",
  "wfhEnabled",
  "wfhApprovalRequired",
  "attendanceEnabled",
  "checkInOutEnabled",
  "workStartTime",
  "workEndTime",
  "lateGraceMinutes",
  "halfDayMinutes",
  "fullDayMinutes",
  "geolocationRequired",
  "regularizationEnabled",
  "leaveRequestsEnabled",
  "leaveApprovalRequired",
  "leaveCancellationEnabled",
  "maintenanceMode",
  "maintenanceMessage",
  "employeePortalEnabled",
  "candidatePortalEnabled",
  "emailNotificationsEnabled",
  "inAppNotificationsEnabled",
  "announcementEnabled",
  "announcementTitle",
  "announcementMessage",
];

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export async function readRuntimeSettings(
  client: PoolClient,
  tenantId: string,
  entityId: string,
): Promise<PortalRuntimeSettings> {
  const { rows } = await client.query<{ settings: PortalRuntimeSettings }>(
    `SELECT get_portal_runtime_settings($1, $2) AS settings`,
    [tenantId, entityId],
  );
  return portalRuntimeSettingsSchema.parse(rows[0]!.settings);
}

export async function readDefaultPortalAccess(pool: Pool) {
  const { rows } = await pool.query<{
    access: typeof DEFAULT_PORTAL_ACCESS;
  }>(`SELECT get_default_portal_access_settings() AS access`);
  return rows[0]?.access ?? DEFAULT_PORTAL_ACCESS;
}

export class SettingsStore {
  constructor(private readonly platform: PlatformStore) {}

  async runtime(actor: Principal): Promise<PortalRuntimeSettings> {
    return scoped(this.platform.pool, actor, (client) =>
      readRuntimeSettings(client, actor.tenantId, actor.entityId),
    );
  }

  async adminOverview(actor: Principal): Promise<HrSettingsResponse> {
    this.platform.require(actor, "settings.manage");
    return scoped(this.platform.pool, actor, (client) =>
      this.buildAdminOverview(client),
    );
  }

  async update(
    actor: Principal,
    input: HrSettingsUpdate,
    requestId: string,
  ): Promise<HrSettingsResponse> {
    this.platform.require(actor, "settings.manage");
    return scoped(this.platform.pool, actor, async (client) => {
      const { rows } = await client.query<HrSettings>(
        `SELECT ${settingsColumns} FROM hr_settings s FOR UPDATE`,
      );
      const current = rows[0] ? hrSettingsSchema.parse(rows[0]) : null;
      if (!current) {
        throw new NotFoundException("HR settings record is unavailable.");
      }
      if (current.version !== input.version) {
        throw new ConflictException(
          "Settings changed in another session. Reload before saving again.",
        );
      }

      const next: HrSettings = {
        ...current,
        officeName: input.officeName ?? current.officeName,
        officeAddress: input.officeAddress ?? current.officeAddress,
        officeLatitude:
          input.officeLatitude !== undefined
            ? input.officeLatitude
            : current.officeLatitude,
        officeLongitude:
          input.officeLongitude !== undefined
            ? input.officeLongitude
            : current.officeLongitude,
        allowedRadiusMeters:
          input.allowedRadiusMeters ?? current.allowedRadiusMeters,
        maxGpsAccuracyMeters:
          input.maxGpsAccuracyMeters ?? current.maxGpsAccuracyMeters,
        geofencingEnabled: input.geofencingEnabled ?? current.geofencingEnabled,
        wfhEnabled: input.wfhEnabled ?? current.wfhEnabled,
        wfhApprovalRequired:
          input.wfhApprovalRequired ?? current.wfhApprovalRequired,
        attendanceEnabled: input.attendanceEnabled ?? current.attendanceEnabled,
        checkInOutEnabled: input.checkInOutEnabled ?? current.checkInOutEnabled,
        workStartTime: input.workStartTime ?? current.workStartTime,
        workEndTime: input.workEndTime ?? current.workEndTime,
        lateGraceMinutes: input.lateGraceMinutes ?? current.lateGraceMinutes,
        halfDayMinutes: input.halfDayMinutes ?? current.halfDayMinutes,
        fullDayMinutes: input.fullDayMinutes ?? current.fullDayMinutes,
        geolocationRequired:
          input.geolocationRequired ?? current.geolocationRequired,
        regularizationEnabled:
          input.regularizationEnabled ?? current.regularizationEnabled,
        leaveRequestsEnabled:
          input.leaveRequestsEnabled ?? current.leaveRequestsEnabled,
        leaveApprovalRequired:
          input.leaveApprovalRequired ?? current.leaveApprovalRequired,
        leaveCancellationEnabled:
          input.leaveCancellationEnabled ?? current.leaveCancellationEnabled,
        maintenanceMode: input.maintenanceMode ?? current.maintenanceMode,
        maintenanceMessage:
          input.maintenanceMessage ?? current.maintenanceMessage,
        employeePortalEnabled:
          input.employeePortalEnabled ?? current.employeePortalEnabled,
        candidatePortalEnabled:
          input.candidatePortalEnabled ?? current.candidatePortalEnabled,
        emailNotificationsEnabled:
          input.emailNotificationsEnabled ?? current.emailNotificationsEnabled,
        inAppNotificationsEnabled:
          input.inAppNotificationsEnabled ?? current.inAppNotificationsEnabled,
        announcementEnabled:
          input.announcementEnabled ?? current.announcementEnabled,
        announcementTitle: input.announcementTitle ?? current.announcementTitle,
        announcementMessage:
          input.announcementMessage ?? current.announcementMessage,
      };

      if ((next.officeLatitude === null) !== (next.officeLongitude === null)) {
        throw new BadRequestException(
          "Provide both office latitude and office longitude, or clear both.",
        );
      }
      if (
        next.geofencingEnabled &&
        (next.officeLatitude === null || next.officeLongitude === null)
      ) {
        throw new BadRequestException(
          "Configure valid office latitude and longitude before enabling geofencing.",
        );
      }
      if (next.halfDayMinutes >= next.fullDayMinutes) {
        throw new BadRequestException(
          "Half-day threshold must be strictly less than full-day working hours.",
        );
      }
      if (
        timeToMinutes(next.workEndTime) <= timeToMinutes(next.workStartTime)
      ) {
        throw new BadRequestException(
          "Office end time must be after start time.",
        );
      }

      const changes = AUDITABLE_KEYS.filter((k) => current[k] !== next[k]).map(
        (k) => ({
          key: k,
          prev: current[k],
          next: next[k],
        }),
      );

      if (changes.length === 0) {
        return this.buildAdminOverview(client);
      }

      const updated = await client.query<{ version: number }>(
        `UPDATE hr_settings
         SET office_name = $1,
             office_address = $2,
             office_latitude = $3,
             office_longitude = $4,
             allowed_radius_meters = $5,
             max_gps_accuracy_meters = $6,
             geofencing_enabled = $7,
             wfh_enabled = $8,
             wfh_approval_required = $9,
             attendance_enabled = $10,
             check_in_out_enabled = $11,
             work_start_time = $12::time,
             work_end_time = $13::time,
             late_grace_minutes = $14,
             half_day_minutes = $15,
             full_day_minutes = $16,
             geolocation_required = $17,
             regularization_enabled = $18,
             leave_requests_enabled = $19,
             leave_approval_required = $20,
             leave_cancellation_enabled = $21,
             maintenance_mode = $22,
             maintenance_message = $23,
             employee_portal_enabled = $24,
             candidate_portal_enabled = $25,
             email_notifications_enabled = $26,
             in_app_notifications_enabled = $27,
             announcement_enabled = $28,
             announcement_title = $29,
             announcement_message = $30,
             version = version + 1,
             updated_at = now(),
             updated_by_employee = $31,
             updated_by_actor = $32
         WHERE version = $33
         RETURNING version`,
        [
          next.officeName,
          next.officeAddress,
          next.officeLatitude,
          next.officeLongitude,
          next.allowedRadiusMeters,
          next.maxGpsAccuracyMeters,
          next.geofencingEnabled,
          next.wfhEnabled,
          next.wfhApprovalRequired,
          next.attendanceEnabled,
          next.checkInOutEnabled,
          next.workStartTime,
          next.workEndTime,
          next.lateGraceMinutes,
          next.halfDayMinutes,
          next.fullDayMinutes,
          next.geolocationRequired,
          next.regularizationEnabled,
          next.leaveRequestsEnabled,
          next.leaveApprovalRequired,
          next.leaveCancellationEnabled,
          next.maintenanceMode,
          next.maintenanceMessage,
          next.employeePortalEnabled,
          next.candidatePortalEnabled,
          next.emailNotificationsEnabled,
          next.inAppNotificationsEnabled,
          next.announcementEnabled,
          next.announcementTitle,
          next.announcementMessage,
          actor.employeeId,
          actor.actorId,
          input.version,
        ],
      );

      if (!updated.rows[0]) {
        throw new ConflictException(
          "Settings changed in another session. Reload before saving again.",
        );
      }

      for (const change of changes) {
        await client.query(
          `INSERT INTO hr_settings_audit(
             id, tenant_id, entity_id, setting_key, previous_value, new_value,
             changed_by_employee, changed_by_actor, changed_by_label, request_id
           ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10)`,
          [
            randomUUID(),
            actor.tenantId,
            actor.entityId,
            change.key,
            JSON.stringify(change.prev),
            JSON.stringify(change.next),
            actor.employeeId,
            actor.actorId,
            actor.name,
            requestId,
          ],
        );
      }

      const nextVersion = updated.rows[0].version;
      await audit(
        client,
        actor,
        "settings.updated",
        `settings:${actor.entityId}:v${nextVersion}`,
        requestId,
        {
          details: {
            changedCount: changes.length,
            keys: changes.map((c) => c.key),
          },
        },
      );
      await client.query(
        `INSERT INTO outbox_event(id, tenant_id, entity_id, event_type, aggregate_id, aggregate_version)
         VALUES ($1, $2, $3, 'settings.updated.v1', $4, $5)`,
        [
          randomUUID(),
          actor.tenantId,
          actor.entityId,
          actor.entityId,
          nextVersion,
        ],
      );

      return this.buildAdminOverview(client);
    });
  }

  async toggleLeaveType(
    actor: Principal,
    leaveTypeId: string,
    active: boolean,
    requestId: string,
  ): Promise<HrSettingsResponse> {
    this.platform.require(actor, "settings.manage");
    return scoped(this.platform.pool, actor, async (client) => {
      try {
        const { rows } = await client.query<{
          result: {
            id: string;
            code: string;
            name: string;
            previousActive: boolean;
            active: boolean;
          };
        }>(`SELECT set_leave_type_active($1, $2, $3, $4) AS result`, [
          actor.tenantId,
          actor.entityId,
          leaveTypeId,
          active,
        ]);
        const info = rows[0]!.result;
        if (info.previousActive !== info.active) {
          await client.query(
            `INSERT INTO hr_settings_audit(
               id, tenant_id, entity_id, setting_key, previous_value, new_value,
               changed_by_employee, changed_by_actor, changed_by_label, request_id
             ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10)`,
            [
              randomUUID(),
              actor.tenantId,
              actor.entityId,
              `leaveType.${info.code}.active`,
              JSON.stringify(info.previousActive),
              JSON.stringify(info.active),
              actor.employeeId,
              actor.actorId,
              actor.name,
              requestId,
            ],
          );
          await audit(
            client,
            actor,
            "settings.leave_type_updated",
            `leave-type:${leaveTypeId}`,
            requestId,
            { details: { leaveTypeId, active: info.active } },
          );
          const outboxVerRes = await client.query<{ nextVer: number }>(
            `SELECT count(*)::int + 1 AS "nextVer"
             FROM hr_settings_audit
             WHERE tenant_id = $1 AND entity_id = $2 AND setting_key = $3`,
            [actor.tenantId, actor.entityId, `leaveType.${info.code}.active`],
          );
          await client.query(
            `INSERT INTO outbox_event(id, tenant_id, entity_id, event_type, aggregate_id, aggregate_version)
             VALUES ($1, $2, $3, 'settings.updated.v1', $4, $5)`,
            [
              randomUUID(),
              actor.tenantId,
              actor.entityId,
              leaveTypeId,
              outboxVerRes.rows[0]?.nextVer ?? 1,
            ],
          );
        }
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === "P0002") {
          throw new NotFoundException("Leave type is unavailable.");
        }
        throw e;
      }
      return this.buildAdminOverview(client);
    });
  }

  private async buildAdminOverview(
    client: PoolClient,
  ): Promise<HrSettingsResponse> {
    const [settingsRes, leaveTypesRes, auditRes, attemptsRes] =
      await Promise.all([
        client.query<HrSettings>(
          `SELECT ${settingsColumns} FROM hr_settings s`,
        ),
        client.query(
          `SELECT id, code, name, annual_days::float8 AS "annualDays", paid, active
           FROM leave_type
           ORDER BY annual_days IS NULL, annual_days DESC, code`,
        ),
        client.query(
          `SELECT id, setting_key AS "settingKey", previous_value AS "previousValue",
             new_value AS "newValue", changed_by_label AS "changedByLabel",
             to_char(changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "changedAt"
           FROM hr_settings_audit
           ORDER BY changed_at DESC, id
           LIMIT 50`,
        ),
        client.query(
          `SELECT a.id, a.employee_id AS "employeeId", d.name AS "employeeName",
             d.code AS "employeeCode", d.department,
             to_char(a.attempted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "attemptedAt",
             a.latitude, a.longitude, a.accuracy_meters AS "accuracyMeters",
             a.loc_status AS "locStatus", a.distance_meters AS "distanceMeters",
             a.allowed_radius_meters AS "allowedRadiusMeters",
             a.reason_code AS "reasonCode", a.reason_message AS "reasonMessage"
           FROM attendance_checkin_attempt a
           JOIN employee_directory d ON d.id = a.employee_id
           ORDER BY a.attempted_at DESC, a.id
           LIMIT 50`,
        ),
      ]);

    if (!settingsRes.rows[0]) {
      throw new NotFoundException("HR settings record is unavailable.");
    }

    return hrSettingsResponseSchema.parse({
      settings: hrSettingsSchema.parse(settingsRes.rows[0]),
      leaveTypes: leaveTypesRes.rows.map((r) =>
        hrSettingsLeaveTypeSchema.parse(r),
      ),
      audit: auditRes.rows.map((r) => hrSettingsAuditEntrySchema.parse(r)),
      failedCheckInAttempts: attemptsRes.rows.map((r) =>
        attendanceCheckInAttemptSchema.parse(r),
      ),
    });
  }
}
