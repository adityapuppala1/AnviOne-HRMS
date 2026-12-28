import { z } from "zod";

const hhmmSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM 24-hour format.");

export const geoPermissionStatusSchema = z.enum([
  "granted",
  "denied",
  "unavailable",
  "timeout",
  "not_requested",
]);
export type GeoPermissionStatus = z.infer<typeof geoPermissionStatusSchema>;

export const attendanceGeoInputSchema = z.strictObject({
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  accuracyMeters: z.number().min(0).max(100000).nullable().optional(),
  permissionStatus: geoPermissionStatusSchema.optional(),
});
export type AttendanceGeoInput = z.infer<typeof attendanceGeoInputSchema>;

export const attendancePunchLocationSchema = z.strictObject({
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  accuracyMeters: z.number().min(0).nullable(),
  permissionStatus: geoPermissionStatusSchema,
  capturedAt: z.string().nullable(),
});
export type AttendancePunchLocation = z.infer<
  typeof attendancePunchLocationSchema
>;

export const attendanceCheckInAttemptReasonSchema = z.enum([
  "outside_radius",
  "permission_denied",
  "location_unavailable",
  "location_timeout",
  "low_accuracy",
  "disabled",
  "not_configured",
]);
export type AttendanceCheckInAttemptReason = z.infer<
  typeof attendanceCheckInAttemptReasonSchema
>;

export const attendanceCheckInAttemptSchema = z.strictObject({
  id: z.uuid(),
  employeeId: z.uuid(),
  employeeName: z.string().optional(),
  employeeCode: z.string().nullable().optional(),
  department: z.string().optional(),
  attemptedAt: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  accuracyMeters: z.number().nullable(),
  locStatus: geoPermissionStatusSchema,
  distanceMeters: z.number().nullable(),
  allowedRadiusMeters: z.number().int().nullable(),
  reasonCode: attendanceCheckInAttemptReasonSchema,
  reasonMessage: z.string(),
});
export type AttendanceCheckInAttempt = z.infer<
  typeof attendanceCheckInAttemptSchema
>;

export const hrSettingsSchema = z.strictObject({
  // Office & Location
  officeName: z.string().trim().min(1).max(120),
  officeAddress: z.string().trim().max(300),
  officeLatitude: z.number().min(-90).max(90).nullable(),
  officeLongitude: z.number().min(-180).max(180).nullable(),
  allowedRadiusMeters: z.number().int().min(25).max(50000),
  maxGpsAccuracyMeters: z.number().int().min(10).max(5000),
  geofencingEnabled: z.boolean(),
  // Work From Home
  wfhEnabled: z.boolean(),
  wfhApprovalRequired: z.boolean(),
  // Attendance Policies
  attendanceEnabled: z.boolean(),
  checkInOutEnabled: z.boolean(),
  workStartTime: hhmmSchema,
  workEndTime: hhmmSchema,
  lateGraceMinutes: z.number().int().min(0).max(240),
  halfDayMinutes: z.number().int().min(30).max(720),
  fullDayMinutes: z.number().int().min(60).max(960),
  geolocationRequired: z.boolean(),
  regularizationEnabled: z.boolean(),
  // Leave Management
  leaveRequestsEnabled: z.boolean(),
  leaveApprovalRequired: z.boolean(),
  leaveCancellationEnabled: z.boolean(),
  // Portal & Notifications
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string().trim().min(1).max(400),
  employeePortalEnabled: z.boolean(),
  candidatePortalEnabled: z.boolean(),
  emailNotificationsEnabled: z.boolean(),
  inAppNotificationsEnabled: z.boolean(),
  announcementEnabled: z.boolean(),
  announcementTitle: z.string().trim().max(120),
  announcementMessage: z.string().trim().max(400),
  version: z.number().int().positive(),
  updatedAt: z.string(),
});
export type HrSettings = z.infer<typeof hrSettingsSchema>;

export const hrSettingsUpdateSchema = z.strictObject({
  officeName: z.string().trim().min(1).max(120).optional(),
  officeAddress: z.string().trim().max(300).optional(),
  officeLatitude: z.number().min(-90).max(90).nullable().optional(),
  officeLongitude: z.number().min(-180).max(180).nullable().optional(),
  allowedRadiusMeters: z.number().int().min(25).max(50000).optional(),
  maxGpsAccuracyMeters: z.number().int().min(10).max(5000).optional(),
  geofencingEnabled: z.boolean().optional(),
  wfhEnabled: z.boolean().optional(),
  wfhApprovalRequired: z.boolean().optional(),
  attendanceEnabled: z.boolean().optional(),
  checkInOutEnabled: z.boolean().optional(),
  workStartTime: hhmmSchema.optional(),
  workEndTime: hhmmSchema.optional(),
  lateGraceMinutes: z.number().int().min(0).max(240).optional(),
  halfDayMinutes: z.number().int().min(30).max(720).optional(),
  fullDayMinutes: z.number().int().min(60).max(960).optional(),
  geolocationRequired: z.boolean().optional(),
  regularizationEnabled: z.boolean().optional(),
  leaveRequestsEnabled: z.boolean().optional(),
  leaveApprovalRequired: z.boolean().optional(),
  leaveCancellationEnabled: z.boolean().optional(),
  maintenanceMode: z.boolean().optional(),
  maintenanceMessage: z.string().trim().min(1).max(400).optional(),
  employeePortalEnabled: z.boolean().optional(),
  candidatePortalEnabled: z.boolean().optional(),
  emailNotificationsEnabled: z.boolean().optional(),
  inAppNotificationsEnabled: z.boolean().optional(),
  announcementEnabled: z.boolean().optional(),
  announcementTitle: z.string().trim().max(120).optional(),
  announcementMessage: z.string().trim().max(400).optional(),
  version: z.number().int().positive(),
});
export type HrSettingsUpdate = z.infer<typeof hrSettingsUpdateSchema>;

export const portalRuntimeSettingsSchema = z.strictObject({
  officeName: z.string(),
  geofencingEnabled: z.boolean(),
  allowedRadiusMeters: z.number().int(),
  maxGpsAccuracyMeters: z.number().int(),
  wfhEnabled: z.boolean(),
  wfhApprovalRequired: z.boolean(),
  attendanceEnabled: z.boolean(),
  checkInOutEnabled: z.boolean(),
  workStartTime: hhmmSchema,
  workEndTime: hhmmSchema,
  lateGraceMinutes: z.number().int(),
  halfDayMinutes: z.number().int(),
  fullDayMinutes: z.number().int(),
  geolocationRequired: z.boolean(),
  regularizationEnabled: z.boolean(),
  leaveRequestsEnabled: z.boolean(),
  leaveApprovalRequired: z.boolean(),
  leaveCancellationEnabled: z.boolean(),
  maintenanceMode: z.boolean(),
  maintenanceMessage: z.string(),
  employeePortalEnabled: z.boolean(),
  candidatePortalEnabled: z.boolean(),
  emailNotificationsEnabled: z.boolean(),
  inAppNotificationsEnabled: z.boolean(),
  announcementEnabled: z.boolean(),
  announcementTitle: z.string(),
  announcementMessage: z.string(),
});
export type PortalRuntimeSettings = z.infer<typeof portalRuntimeSettingsSchema>;

export const hrSettingsAuditEntrySchema = z.strictObject({
  id: z.uuid(),
  settingKey: z.string(),
  previousValue: z.unknown(),
  newValue: z.unknown(),
  changedByLabel: z.string().nullable(),
  changedAt: z.string(),
});
export type HrSettingsAuditEntry = z.infer<typeof hrSettingsAuditEntrySchema>;

export const hrSettingsLeaveTypeSchema = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  annualDays: z.number().nullable(),
  paid: z.boolean(),
  active: z.boolean(),
});
export type HrSettingsLeaveType = z.infer<typeof hrSettingsLeaveTypeSchema>;

export const hrSettingsLeaveTypeToggleSchema = z.strictObject({
  active: z.boolean(),
});

export const hrSettingsResponseSchema = z.strictObject({
  settings: hrSettingsSchema,
  leaveTypes: z.array(hrSettingsLeaveTypeSchema),
  audit: z.array(hrSettingsAuditEntrySchema),
  failedCheckInAttempts: z.array(attendanceCheckInAttemptSchema),
});
export type HrSettingsResponse = z.infer<typeof hrSettingsResponseSchema>;

export const wfhStateSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "cancelled",
]);
export type WfhState = z.infer<typeof wfhStateSchema>;

export const wfhRequestSchema = z.strictObject({
  id: z.uuid(),
  employeeId: z.uuid(),
  employeeName: z.string(),
  initials: z.string(),
  department: z.string(),
  location: z.string().nullable().optional(),
  managerId: z.uuid().nullable().optional(),
  managerName: z.string().nullable().optional(),
  workDate: z.iso.date(),
  reason: z.string(),
  state: wfhStateSchema,
  approver: z.enum(["manager", "hr", "auto"]),
  version: z.number().int().positive(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decidedBy: z.string().nullable(),
  decisionNote: z.string().nullable(),
  canDecide: z.boolean(),
  canCancel: z.boolean(),
});
export type WfhRequest = z.infer<typeof wfhRequestSchema>;

export const wfhRequestCreateSchema = z.strictObject({
  workDate: z.iso.date(),
  reason: z.string().trim().min(3).max(300),
});
export type WfhRequestCreate = z.infer<typeof wfhRequestCreateSchema>;

export const wfhCancelSchema = z.strictObject({
  version: z.number().int().positive(),
});

export const wfhDecisionSchema = z.strictObject({
  version: z.number().int().positive(),
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(300).nullable().optional(),
});

export const wfhListSchema = z.strictObject({
  wfhEnabled: z.boolean(),
  wfhApprovalRequired: z.boolean(),
  mine: z.array(wfhRequestSchema),
  teamPending: z.array(wfhRequestSchema),
  teamDecided: z.array(wfhRequestSchema),
});
export type WfhList = z.infer<typeof wfhListSchema>;
