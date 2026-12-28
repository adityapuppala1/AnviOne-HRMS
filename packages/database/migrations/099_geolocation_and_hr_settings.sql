-- 099_geolocation_and_hr_settings.sql
-- Adds check-in / check-out geolocation columns, failed check-in audit attempts,
-- centralized entity-scoped HR settings + audit trail, and Work From Home (WFH) requests.

-- 1. Settings keeper role for safe cross-workflow runtime settings & leave type toggles
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anvione_settings_keeper') THEN
    CREATE ROLE anvione_settings_keeper NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO anvione_settings_keeper;
GRANT SELECT ON tenant, legal_entity TO anvione_settings_keeper;

-- 2. Geolocation tracking columns on attendance_record
ALTER TABLE attendance_record
  ADD COLUMN IF NOT EXISTS check_in_lat double precision
    CHECK (check_in_lat IS NULL OR (check_in_lat >= -90 AND check_in_lat <= 90)),
  ADD COLUMN IF NOT EXISTS check_in_lng double precision
    CHECK (check_in_lng IS NULL OR (check_in_lng >= -180 AND check_in_lng <= 180)),
  ADD COLUMN IF NOT EXISTS check_in_accuracy double precision
    CHECK (check_in_accuracy IS NULL OR check_in_accuracy >= 0),
  ADD COLUMN IF NOT EXISTS check_in_loc_status text NOT NULL DEFAULT 'not_requested'
    CHECK (check_in_loc_status IN ('granted', 'denied', 'unavailable', 'timeout', 'not_requested')),
  ADD COLUMN IF NOT EXISTS check_in_captured_at timestamptz,
  ADD COLUMN IF NOT EXISTS check_out_lat double precision
    CHECK (check_out_lat IS NULL OR (check_out_lat >= -90 AND check_out_lat <= 90)),
  ADD COLUMN IF NOT EXISTS check_out_lng double precision
    CHECK (check_out_lng IS NULL OR (check_out_lng >= -180 AND check_out_lng <= 180)),
  ADD COLUMN IF NOT EXISTS check_out_accuracy double precision
    CHECK (check_out_accuracy IS NULL OR check_out_accuracy >= 0),
  ADD COLUMN IF NOT EXISTS check_out_loc_status text NOT NULL DEFAULT 'not_requested'
    CHECK (check_out_loc_status IN ('granted', 'denied', 'unavailable', 'timeout', 'not_requested')),
  ADD COLUMN IF NOT EXISTS check_out_captured_at timestamptz;

GRANT INSERT(check_in_lat, check_in_lng, check_in_accuracy, check_in_loc_status)
  ON attendance_record TO anvione_app;
GRANT UPDATE(check_out_lat, check_out_lng, check_out_accuracy, check_out_loc_status)
  ON attendance_record TO anvione_app;

-- 3. Failed / blocked check-in attempts (for geofence / geolocation HR audit)
CREATE TABLE IF NOT EXISTS attendance_checkin_attempt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  latitude double precision CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  longitude double precision CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  accuracy_meters double precision CHECK (accuracy_meters IS NULL OR accuracy_meters >= 0),
  loc_status text NOT NULL CHECK (loc_status IN ('granted', 'denied', 'unavailable', 'timeout', 'not_requested')),
  distance_meters double precision CHECK (distance_meters IS NULL OR distance_meters >= 0),
  allowed_radius_meters integer CHECK (allowed_radius_meters IS NULL OR allowed_radius_meters > 0),
  reason_code text NOT NULL CHECK (reason_code IN (
    'outside_radius', 'permission_denied', 'location_unavailable',
    'location_timeout', 'low_accuracy', 'disabled', 'not_configured'
  )),
  reason_message text NOT NULL,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id),
  FOREIGN KEY (tenant_id, entity_id, employee_id) REFERENCES employee(tenant_id, entity_id, id)
);

CREATE INDEX IF NOT EXISTS attendance_checkin_attempt_entity_idx
  ON attendance_checkin_attempt(tenant_id, entity_id, attempted_at DESC);
CREATE INDEX IF NOT EXISTS attendance_checkin_attempt_emp_idx
  ON attendance_checkin_attempt(employee_id, attempted_at DESC);

ALTER TABLE attendance_checkin_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_checkin_attempt FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS attendance_checkin_attempt_visible ON attendance_checkin_attempt;
CREATE POLICY attendance_checkin_attempt_visible ON attendance_checkin_attempt
  FOR SELECT TO anvione_app USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND (
      (current_setting('app.attendance_scope', true) IN ('self', 'team', 'entity')
        AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid)
      OR (current_setting('app.attendance_scope', true) = 'team'
        AND EXISTS (
          SELECT 1 FROM employee e
          WHERE e.id = attendance_checkin_attempt.employee_id
            AND e.manager_id = nullif(current_setting('app.employee_id', true), '')::uuid
        ))
      OR current_setting('app.attendance_scope', true) = 'entity'
    )
  );

DROP POLICY IF EXISTS attendance_checkin_attempt_insert ON attendance_checkin_attempt;
CREATE POLICY attendance_checkin_attempt_insert ON attendance_checkin_attempt
  FOR INSERT TO anvione_app WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
    AND current_setting('app.attendance_scope', true) IN ('self', 'team', 'entity')
  );

GRANT SELECT, INSERT ON attendance_checkin_attempt TO anvione_app;

-- 4. Centralized HR & Portal Settings (one row per tenant + legal entity)
CREATE TABLE IF NOT EXISTS hr_settings (
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  -- Office & Location
  office_name text NOT NULL DEFAULT 'Main Office',
  office_address text NOT NULL DEFAULT '',
  office_latitude double precision CHECK (office_latitude IS NULL OR (office_latitude >= -90 AND office_latitude <= 90)),
  office_longitude double precision CHECK (office_longitude IS NULL OR (office_longitude >= -180 AND office_longitude <= 180)),
  allowed_radius_meters integer NOT NULL DEFAULT 200 CHECK (allowed_radius_meters BETWEEN 25 AND 50000),
  max_gps_accuracy_meters integer NOT NULL DEFAULT 250 CHECK (max_gps_accuracy_meters BETWEEN 10 AND 5000),
  geofencing_enabled boolean NOT NULL DEFAULT false,
  -- Work From Home
  wfh_enabled boolean NOT NULL DEFAULT false,
  wfh_approval_required boolean NOT NULL DEFAULT true,
  -- Attendance Policies
  attendance_enabled boolean NOT NULL DEFAULT true,
  check_in_out_enabled boolean NOT NULL DEFAULT true,
  work_start_time time(0) NOT NULL DEFAULT '09:30',
  work_end_time time(0) NOT NULL DEFAULT '18:30',
  late_grace_minutes integer NOT NULL DEFAULT 30 CHECK (late_grace_minutes BETWEEN 0 AND 240),
  half_day_minutes integer NOT NULL DEFAULT 240 CHECK (half_day_minutes BETWEEN 30 AND 720),
  full_day_minutes integer NOT NULL DEFAULT 480 CHECK (full_day_minutes BETWEEN 60 AND 960),
  geolocation_required boolean NOT NULL DEFAULT false,
  regularization_enabled boolean NOT NULL DEFAULT true,
  -- Leave Management Policies
  leave_requests_enabled boolean NOT NULL DEFAULT true,
  leave_approval_required boolean NOT NULL DEFAULT true,
  leave_cancellation_enabled boolean NOT NULL DEFAULT true,
  -- Portal & Notifications
  maintenance_mode boolean NOT NULL DEFAULT false,
  maintenance_message text NOT NULL DEFAULT 'The portal is temporarily undergoing scheduled maintenance. Please check back shortly.',
  employee_portal_enabled boolean NOT NULL DEFAULT true,
  candidate_portal_enabled boolean NOT NULL DEFAULT true,
  email_notifications_enabled boolean NOT NULL DEFAULT true,
  in_app_notifications_enabled boolean NOT NULL DEFAULT true,
  announcement_enabled boolean NOT NULL DEFAULT false,
  announcement_title text NOT NULL DEFAULT '',
  announcement_message text NOT NULL DEFAULT '',
  -- Metadata
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_employee uuid REFERENCES employee(id),
  updated_by_actor uuid,
  PRIMARY KEY (tenant_id, entity_id),
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id),
  CHECK (half_day_minutes < full_day_minutes)
);

-- Seed default settings for existing legal entities
INSERT INTO hr_settings(tenant_id, entity_id)
SELECT le.tenant_id, le.id FROM legal_entity le
ON CONFLICT (tenant_id, entity_id) DO NOTHING;

-- Auto-seed settings when a new legal_entity is created
CREATE OR REPLACE FUNCTION seed_hr_settings_for_entity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO hr_settings(tenant_id, entity_id)
  VALUES (NEW.tenant_id, NEW.id)
  ON CONFLICT (tenant_id, entity_id) DO NOTHING;
  RETURN NEW;
END $$;

ALTER FUNCTION seed_hr_settings_for_entity() OWNER TO anvione_settings_keeper;
DROP TRIGGER IF EXISTS legal_entity_seed_hr_settings ON legal_entity;
CREATE TRIGGER legal_entity_seed_hr_settings AFTER INSERT ON legal_entity
FOR EACH ROW EXECUTE FUNCTION seed_hr_settings_for_entity();

-- Audit log for HR settings modifications
CREATE TABLE IF NOT EXISTS hr_settings_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  setting_key text NOT NULL,
  previous_value jsonb,
  new_value jsonb,
  changed_by_employee uuid REFERENCES employee(id),
  changed_by_actor uuid,
  changed_by_label text,
  changed_at timestamptz NOT NULL DEFAULT now(),
  request_id text,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS hr_settings_audit_entity_idx
  ON hr_settings_audit(tenant_id, entity_id, changed_at DESC);

ALTER TABLE hr_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE hr_settings_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_settings_audit FORCE ROW LEVEL SECURITY;

-- Keepers need SELECT on hr_settings across workflow guards
GRANT SELECT, INSERT ON hr_settings TO anvione_settings_keeper;
GRANT SELECT ON hr_settings TO anvione_attendance_keeper, anvione_leave_keeper;

DROP POLICY IF EXISTS hr_settings_keeper_read ON hr_settings;
CREATE POLICY hr_settings_keeper_read ON hr_settings
  FOR SELECT TO anvione_settings_keeper, anvione_attendance_keeper, anvione_leave_keeper USING (true);

DROP POLICY IF EXISTS hr_settings_keeper_insert ON hr_settings;
CREATE POLICY hr_settings_keeper_insert ON hr_settings
  FOR INSERT TO anvione_settings_keeper WITH CHECK (true);

-- App role: full admin read/update restricted strictly to settings.manage ('entity')
DROP POLICY IF EXISTS hr_settings_admin_select ON hr_settings;
CREATE POLICY hr_settings_admin_select ON hr_settings
  FOR SELECT TO anvione_app USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND current_setting('app.hr_settings_scope', true) = 'entity'
  );

DROP POLICY IF EXISTS hr_settings_admin_update ON hr_settings;
CREATE POLICY hr_settings_admin_update ON hr_settings
  FOR UPDATE TO anvione_app
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND current_setting('app.hr_settings_scope', true) = 'entity'
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND current_setting('app.hr_settings_scope', true) = 'entity'
  );

GRANT SELECT, UPDATE ON hr_settings TO anvione_app;

DROP POLICY IF EXISTS hr_settings_audit_admin_select ON hr_settings_audit;
CREATE POLICY hr_settings_audit_admin_select ON hr_settings_audit
  FOR SELECT TO anvione_app USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND current_setting('app.hr_settings_scope', true) = 'entity'
  );

DROP POLICY IF EXISTS hr_settings_audit_admin_insert ON hr_settings_audit;
CREATE POLICY hr_settings_audit_admin_insert ON hr_settings_audit
  FOR INSERT TO anvione_app WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND current_setting('app.hr_settings_scope', true) = 'entity'
  );

GRANT SELECT, INSERT ON hr_settings_audit TO anvione_app;

-- Safe non-sensitive workflow settings projection for authenticated employees & public auth/candidate gates
CREATE OR REPLACE FUNCTION get_portal_runtime_settings(p_tenant uuid, p_entity uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'officeName', coalesce(s.office_name, 'Main Office'),
    'geofencingEnabled', coalesce(s.geofencing_enabled, false),
    'allowedRadiusMeters', coalesce(s.allowed_radius_meters, 200),
    'maxGpsAccuracyMeters', coalesce(s.max_gps_accuracy_meters, 250),
    'wfhEnabled', coalesce(s.wfh_enabled, false),
    'wfhApprovalRequired', coalesce(s.wfh_approval_required, true),
    'attendanceEnabled', coalesce(s.attendance_enabled, true),
    'checkInOutEnabled', coalesce(s.check_in_out_enabled, true),
    'workStartTime', to_char(coalesce(s.work_start_time, time '09:30'), 'HH24:MI'),
    'workEndTime', to_char(coalesce(s.work_end_time, time '18:30'), 'HH24:MI'),
    'lateGraceMinutes', coalesce(s.late_grace_minutes, 30),
    'halfDayMinutes', coalesce(s.half_day_minutes, 240),
    'fullDayMinutes', coalesce(s.full_day_minutes, 480),
    'geolocationRequired', coalesce(s.geolocation_required, false),
    'regularizationEnabled', coalesce(s.regularization_enabled, true),
    'leaveRequestsEnabled', coalesce(s.leave_requests_enabled, true),
    'leaveApprovalRequired', coalesce(s.leave_approval_required, true),
    'leaveCancellationEnabled', coalesce(s.leave_cancellation_enabled, true),
    'maintenanceMode', coalesce(s.maintenance_mode, false),
    'maintenanceMessage', coalesce(s.maintenance_message, 'The portal is temporarily undergoing scheduled maintenance. Please check back shortly.'),
    'employeePortalEnabled', coalesce(s.employee_portal_enabled, true),
    'candidatePortalEnabled', coalesce(s.candidate_portal_enabled, true),
    'emailNotificationsEnabled', coalesce(s.email_notifications_enabled, true),
    'inAppNotificationsEnabled', coalesce(s.in_app_notifications_enabled, true),
    'announcementEnabled', coalesce(s.announcement_enabled, false),
    'announcementTitle', coalesce(s.announcement_title, ''),
    'announcementMessage', coalesce(s.announcement_message, '')
  )
  FROM (SELECT 1) AS dummy
  LEFT JOIN public.hr_settings s ON s.tenant_id = p_tenant AND s.entity_id = p_entity;
$$;

CREATE OR REPLACE FUNCTION get_default_portal_access_settings()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (
      SELECT jsonb_build_object(
        'maintenanceMode', s.maintenance_mode,
        'maintenanceMessage', s.maintenance_message,
        'employeePortalEnabled', s.employee_portal_enabled,
        'candidatePortalEnabled', s.candidate_portal_enabled
      )
      FROM public.hr_settings s
      JOIN public.legal_entity le ON le.tenant_id = s.tenant_id AND le.id = s.entity_id
      ORDER BY le.name, le.id
      LIMIT 1
    ),
    jsonb_build_object(
      'maintenanceMode', false,
      'maintenanceMessage', 'The portal is temporarily undergoing scheduled maintenance. Please check back shortly.',
      'employeePortalEnabled', true,
      'candidatePortalEnabled', true
    )
  );
$$;

ALTER FUNCTION get_portal_runtime_settings(uuid, uuid) OWNER TO anvione_settings_keeper;
ALTER FUNCTION get_default_portal_access_settings() OWNER TO anvione_settings_keeper;
REVOKE ALL ON FUNCTION get_portal_runtime_settings(uuid, uuid), get_default_portal_access_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_portal_runtime_settings(uuid, uuid), get_default_portal_access_settings() TO anvione_app;

-- Controlled leave_type active/inactive toggle without touching leave balances or history
CREATE OR REPLACE FUNCTION set_leave_type_active(
  p_tenant uuid,
  p_entity uuid,
  p_leave_type_id uuid,
  p_active boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_code text;
  v_name text;
  v_prev boolean;
BEGIN
  IF p_tenant IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
     OR p_entity IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid
     OR current_setting('app.hr_settings_scope', true) IS DISTINCT FROM 'entity' THEN
    RAISE EXCEPTION 'Settings permission required to update leave types' USING ERRCODE = '42501';
  END IF;

  SELECT code, name, active INTO v_code, v_name, v_prev
  FROM public.leave_type
  WHERE tenant_id = p_tenant AND entity_id = p_entity AND id = p_leave_type_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Leave type not found' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.leave_type
  SET active = p_active
  WHERE tenant_id = p_tenant AND entity_id = p_entity AND id = p_leave_type_id;

  RETURN jsonb_build_object(
    'id', p_leave_type_id,
    'code', v_code,
    'name', v_name,
    'previousActive', v_prev,
    'active', p_active
  );
END $$;

GRANT UPDATE ON leave_type TO anvione_leave_keeper;
ALTER FUNCTION set_leave_type_active(uuid, uuid, uuid, boolean) OWNER TO anvione_leave_keeper;
REVOKE ALL ON FUNCTION set_leave_type_active(uuid, uuid, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION set_leave_type_active(uuid, uuid, uuid, boolean) TO anvione_app;

-- 5. Work From Home (WFH) requests & workflow
CREATE TABLE IF NOT EXISTS wfh_request (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  reason text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'rejected', 'cancelled')),
  approver text NOT NULL DEFAULT 'manager' CHECK (approver IN ('manager', 'hr', 'auto')),
  manager_id uuid,
  version integer NOT NULL DEFAULT 1,
  requested_by_actor uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by_employee uuid,
  decided_by_label text,
  decision_note text,
  FOREIGN KEY (tenant_id, entity_id) REFERENCES legal_entity(tenant_id, id),
  FOREIGN KEY (tenant_id, entity_id, employee_id) REFERENCES employee(tenant_id, entity_id, id)
);

CREATE INDEX IF NOT EXISTS wfh_request_emp_idx
  ON wfh_request(tenant_id, entity_id, employee_id, work_date DESC);

ALTER TABLE wfh_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE wfh_request FORCE ROW LEVEL SECURITY;

GRANT SELECT ON wfh_request TO anvione_attendance_keeper;
DROP POLICY IF EXISTS wfh_request_keeper ON wfh_request;
CREATE POLICY wfh_request_keeper ON wfh_request FOR SELECT TO anvione_attendance_keeper USING (true);

DROP POLICY IF EXISTS wfh_request_visible ON wfh_request;
CREATE POLICY wfh_request_visible ON wfh_request FOR SELECT TO anvione_app USING (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND (
    (current_setting('app.attendance_scope', true) IN ('self', 'team', 'entity')
      AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid)
    OR (current_setting('app.attendance_scope', true) = 'team'
      AND EXISTS (
        SELECT 1 FROM employee e
        WHERE e.id = wfh_request.employee_id
          AND e.manager_id = nullif(current_setting('app.employee_id', true), '')::uuid
      ))
    OR current_setting('app.attendance_scope', true) = 'entity'
  )
);

DROP POLICY IF EXISTS wfh_request_insert ON wfh_request;
CREATE POLICY wfh_request_insert ON wfh_request FOR INSERT TO anvione_app WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
  AND current_setting('app.attendance_scope', true) IN ('self', 'team', 'entity')
);

DROP POLICY IF EXISTS wfh_request_update ON wfh_request;
CREATE POLICY wfh_request_update ON wfh_request FOR UPDATE TO anvione_app
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND (
      employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
      OR (current_setting('app.attendance_scope', true) = 'team'
        AND EXISTS (
          SELECT 1 FROM employee e
          WHERE e.id = wfh_request.employee_id
            AND e.manager_id = nullif(current_setting('app.employee_id', true), '')::uuid
        ))
      OR current_setting('app.attendance_scope', true) = 'entity'
    )
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  );

GRANT SELECT ON wfh_request TO anvione_app;
GRANT INSERT(id, tenant_id, entity_id, employee_id, work_date, reason, state, approver, version, requested_by_actor)
  ON wfh_request TO anvione_app;
GRANT UPDATE(state, version, decision_note)
  ON wfh_request TO anvione_app;

CREATE OR REPLACE FUNCTION guard_wfh_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := nullif(current_setting('app.employee_id', true), '')::uuid;
  scope text := coalesce(current_setting('app.attendance_scope', true), 'none');
  today date;
  v_wfh_enabled boolean := false;
  v_wfh_approval boolean := true;
  manager uuid;
  routed text;
  verdict text;
BEGIN
  SELECT (now() AT TIME ZONE le.timezone)::date INTO today
  FROM legal_entity le WHERE le.tenant_id = NEW.tenant_id AND le.id = NEW.entity_id;
  IF today IS NULL THEN
    RAISE EXCEPTION 'Your workspace calendar is unavailable' USING ERRCODE = 'AT006';
  END IF;

  SELECT coalesce(s.wfh_enabled, false), coalesce(s.wfh_approval_required, true)
  INTO v_wfh_enabled, v_wfh_approval
  FROM hr_settings s
  WHERE s.tenant_id = NEW.tenant_id AND s.entity_id = NEW.entity_id;

  IF TG_OP = 'INSERT' THEN
    IF me IS NULL OR NEW.employee_id <> me OR scope NOT IN ('self', 'team', 'entity')
      OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
      OR NEW.entity_id IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid THEN
      RAISE EXCEPTION 'You can only request Work From Home for yourself' USING ERRCODE = 'AT006';
    END IF;
    IF NOT coalesce(v_wfh_enabled, false) THEN
      RAISE EXCEPTION 'Work From Home requests are currently disabled by HR settings' USING ERRCODE = 'AT006';
    END IF;
    IF nullif(current_setting('app.actor_id', true), '') IS NULL THEN
      RAISE EXCEPTION 'Sign in again before submitting a request' USING ERRCODE = 'AT006';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('wfh:' || NEW.employee_id::text, 0));
    SELECT r.approver, r.manager INTO routed, manager
    FROM workflow_route(NEW.tenant_id, NEW.entity_id, NEW.employee_id) r;
    IF routed IS NULL THEN
      RAISE EXCEPTION 'Only current employees can request Work From Home' USING ERRCODE = 'AT006';
    END IF;
    IF NEW.work_date < today - 7 OR NEW.work_date > today + 90 THEN
      RAISE EXCEPTION 'Work From Home must be within the last 7 days or next 90 days' USING ERRCODE = 'AT003';
    END IF;
    IF EXISTS (
      SELECT 1 FROM wfh_request w
      WHERE w.tenant_id = NEW.tenant_id AND w.employee_id = NEW.employee_id
        AND w.work_date = NEW.work_date AND w.state IN ('pending', 'approved')
    ) THEN
      RAISE EXCEPTION 'A Work From Home request already exists for this date' USING ERRCODE = 'AT001';
    END IF;
    NEW.manager_id := manager;
    NEW.version := 1;
    NEW.requested_by_actor := nullif(current_setting('app.actor_id', true), '')::uuid;
    NEW.created_at := now();
    NEW.decision_note := NULL;
    IF NOT coalesce(v_wfh_approval, true) THEN
      NEW.approver := 'auto';
      NEW.state := 'approved';
      NEW.decided_at := now();
      NEW.decided_by_employee := NULL;
      NEW.decided_by_label := 'Auto-approved policy';
    ELSE
      NEW.approver := routed;
      NEW.state := 'pending';
      NEW.decided_at := NULL;
      NEW.decided_by_employee := NULL;
      NEW.decided_by_label := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['state', 'version', 'decided_at', 'decided_by_employee', 'decided_by_label', 'decision_note'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state', 'version', 'decided_at', 'decided_by_employee', 'decided_by_label', 'decision_note'])
    OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Work From Home requests change only through their workflow' USING ERRCODE = 'AT004';
  END IF;
  IF OLD.state IN ('rejected', 'cancelled') OR NEW.state = OLD.state THEN
    RAISE EXCEPTION 'This Work From Home request is already final' USING ERRCODE = 'AT004';
  END IF;
  IF NEW.state IN ('approved', 'rejected') THEN
    IF OLD.state <> 'pending' THEN
      RAISE EXCEPTION 'Only pending requests can be decided' USING ERRCODE = 'AT004';
    END IF;
    verdict := workflow_decision_error(OLD.tenant_id, OLD.entity_id, OLD.employee_id,
      OLD.approver, OLD.manager_id, me, scope);
    IF verdict = 'self' THEN
      RAISE EXCEPTION 'You cannot decide your own Work From Home request' USING ERRCODE = 'AT005';
    ELSIF verdict = 'inactive' THEN
      RAISE EXCEPTION 'Only current employees can decide Work From Home requests' USING ERRCODE = 'AT006';
    ELSIF verdict IS NOT NULL THEN
      RAISE EXCEPTION 'This request is routed to another approver' USING ERRCODE = 'AT006';
    END IF;
    IF NEW.state = 'rejected' AND NEW.decision_note IS NULL THEN
      RAISE EXCEPTION 'Explain why the Work From Home request is declined' USING ERRCODE = 'AT003';
    END IF;
  ELSIF NEW.state = 'cancelled' THEN
    IF me IS NULL OR me <> OLD.employee_id OR scope NOT IN ('self', 'team', 'entity') THEN
      RAISE EXCEPTION 'Only the requester can cancel a Work From Home request' USING ERRCODE = 'AT006';
    END IF;
    IF NOT (OLD.state = 'pending' OR (OLD.state = 'approved' AND OLD.work_date > today)) THEN
      RAISE EXCEPTION 'Work From Home for today or past dates cannot be cancelled' USING ERRCODE = 'AT007';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported Work From Home transition' USING ERRCODE = 'AT004';
  END IF;

  NEW.decided_at := now();
  NEW.decided_by_employee := me;
  NEW.decided_by_label := nullif(current_setting('app.actor_label', true), '');
  RETURN NEW;
END $$;

ALTER FUNCTION guard_wfh_request() OWNER TO anvione_attendance_keeper;
REVOKE ALL ON FUNCTION guard_wfh_request() FROM PUBLIC;
DROP TRIGGER IF EXISTS wfh_request_guard ON wfh_request;
CREATE TRIGGER wfh_request_guard BEFORE INSERT OR UPDATE ON wfh_request
FOR EACH ROW EXECUTE FUNCTION guard_wfh_request();

-- 6. Update guard_attendance_record, guard_attendance_correction, guard_leave_request
-- to enforce geolocation immutability and HR Settings toggles cleanly.
CREATE OR REPLACE FUNCTION guard_attendance_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := nullif(current_setting('app.employee_id', true), '')::uuid;
  scope text := coalesce(current_setting('app.attendance_scope', true), 'none');
  applying uuid := nullif(current_setting('attendance.applying', true), '')::uuid;
  local timestamp;
  v_last_checkout time(0);
  v_attendance_enabled boolean := true;
  v_check_in_out_enabled boolean := true;
BEGIN
  IF applying IS NOT NULL THEN
    IF NEW.source <> 'correction' OR NEW.correction_id IS DISTINCT FROM applying OR NOT EXISTS (
      SELECT 1 FROM attendance_correction c
      WHERE c.id = applying AND c.state = 'approved' AND c.tenant_id = NEW.tenant_id
        AND c.entity_id = NEW.entity_id AND c.employee_id = NEW.employee_id
        AND c.work_date = NEW.work_date AND c.check_in = NEW.check_in AND c.check_out = NEW.check_out
    ) THEN
      RAISE EXCEPTION 'Attendance changes only through an approved correction' USING ERRCODE = 'AT006';
    END IF;
    IF TG_OP = 'INSERT' THEN
      NEW.check_in_loc_status := 'not_requested';
      NEW.check_out_loc_status := 'not_requested';
    END IF;
    NEW.version := CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE OLD.version + 1 END;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF me IS NULL OR scope NOT IN ('self', 'team', 'entity') OR NEW.employee_id <> me
      OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
      OR NEW.entity_id IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid THEN
    RAISE EXCEPTION 'You can only record your own attendance' USING ERRCODE = 'AT006';
  END IF;

  SELECT now() AT TIME ZONE le.timezone INTO local FROM legal_entity le
  WHERE le.tenant_id = NEW.tenant_id AND le.id = NEW.entity_id;
  IF local IS NULL THEN
    RAISE EXCEPTION 'Your workspace calendar is unavailable' USING ERRCODE = 'AT006';
  END IF;

  SELECT coalesce(s.attendance_enabled, true), coalesce(s.check_in_out_enabled, true)
  INTO v_attendance_enabled, v_check_in_out_enabled
  FROM hr_settings s
  WHERE s.tenant_id = NEW.tenant_id AND s.entity_id = NEW.entity_id;

  IF NOT coalesce(v_attendance_enabled, true) OR NOT coalesce(v_check_in_out_enabled, true) THEN
    RAISE EXCEPTION 'Attendance check-in/check-out is currently disabled by HR settings' USING ERRCODE = 'AT006';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM employee e WHERE e.tenant_id = NEW.tenant_id
      AND e.entity_id = NEW.entity_id AND e.id = me AND e.status IN ('active', 'notice')) THEN
      RAISE EXCEPTION 'Only current employees can record attendance' USING ERRCODE = 'AT006';
    END IF;

    IF EXISTS (SELECT 1 FROM attendance_record r WHERE r.tenant_id = NEW.tenant_id
      AND r.entity_id = NEW.entity_id AND r.employee_id = me AND r.work_date = local::date
      AND r.check_out IS NULL) THEN
      RAISE EXCEPTION 'You are already checked in' USING ERRCODE = 'AT001';
    END IF;

    SELECT max(r.check_out) INTO v_last_checkout FROM attendance_record r
    WHERE r.tenant_id = NEW.tenant_id AND r.entity_id = NEW.entity_id AND r.employee_id = me
      AND r.work_date = local::date;
    IF v_last_checkout IS NOT NULL AND date_trunc('minute', local)::time <= v_last_checkout THEN
      RAISE EXCEPTION 'Wait a minute before checking in again' USING ERRCODE = 'AT003';
    END IF;

    NEW.work_date := local::date;
    NEW.check_in := date_trunc('minute', local)::time;
    NEW.check_out := NULL;
    NEW.source := 'web';
    NEW.correction_id := NULL;
    NEW.version := 1;
    NEW.updated_at := now();

    NEW.check_in_loc_status := coalesce(NEW.check_in_loc_status, 'not_requested');
    IF NEW.check_in_loc_status = 'granted' AND NEW.check_in_lat IS NOT NULL AND NEW.check_in_lng IS NOT NULL THEN
      NEW.check_in_captured_at := now();
    ELSE
      NEW.check_in_lat := NULL;
      NEW.check_in_lng := NULL;
      NEW.check_in_accuracy := NULL;
      NEW.check_in_captured_at := NULL;
    END IF;

    NEW.check_out_lat := NULL;
    NEW.check_out_lng := NULL;
    NEW.check_out_accuracy := NULL;
    NEW.check_out_loc_status := 'not_requested';
    NEW.check_out_captured_at := NULL;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['check_out', 'version', 'updated_at',
      'check_out_lat', 'check_out_lng', 'check_out_accuracy', 'check_out_loc_status', 'check_out_captured_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['check_out', 'version', 'updated_at',
      'check_out_lat', 'check_out_lng', 'check_out_accuracy', 'check_out_loc_status', 'check_out_captured_at'])
      OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Attendance changes only by checking out' USING ERRCODE = 'AT004';
  END IF;

  IF OLD.check_out IS NOT NULL THEN
    RAISE EXCEPTION 'This attendance session has already ended' USING ERRCODE = 'AT001';
  END IF;

  IF OLD.work_date <> local::date THEN
    RAISE EXCEPTION 'Request a correction to change a past day' USING ERRCODE = 'AT007';
  END IF;

  NEW.check_out := date_trunc('minute', local)::time;
  IF NEW.check_out <= OLD.check_in THEN
    RAISE EXCEPTION 'Wait a minute after checking in before checking out' USING ERRCODE = 'AT003';
  END IF;

  NEW.check_out_loc_status := coalesce(NEW.check_out_loc_status, 'not_requested');
  IF NEW.check_out_loc_status = 'granted' AND NEW.check_out_lat IS NOT NULL AND NEW.check_out_lng IS NOT NULL THEN
    NEW.check_out_captured_at := now();
  ELSE
    NEW.check_out_lat := NULL;
    NEW.check_out_lng := NULL;
    NEW.check_out_accuracy := NULL;
    NEW.check_out_captured_at := NULL;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_attendance_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := nullif(current_setting('app.employee_id', true), '')::uuid;
  scope text := coalesce(current_setting('app.attendance_scope', true), 'none');
  today date;
  manager uuid;
  routed text;
  verdict text;
  v_reg_enabled boolean := true;
  v_attendance_enabled boolean := true;
BEGIN
  SELECT (now() AT TIME ZONE le.timezone)::date INTO today
  FROM legal_entity le WHERE le.tenant_id = NEW.tenant_id AND le.id = NEW.entity_id;
  IF today IS NULL THEN
    RAISE EXCEPTION 'Your workspace calendar is unavailable' USING ERRCODE = 'AT006';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT coalesce(s.attendance_enabled, true), coalesce(s.regularization_enabled, true)
    INTO v_attendance_enabled, v_reg_enabled
    FROM hr_settings s WHERE s.tenant_id = NEW.tenant_id AND s.entity_id = NEW.entity_id;

    IF NOT coalesce(v_attendance_enabled, true) OR NOT coalesce(v_reg_enabled, true) THEN
      RAISE EXCEPTION 'Attendance regularization requests are currently disabled by HR settings' USING ERRCODE = 'AT006';
    END IF;

    IF me IS NULL OR NEW.employee_id <> me OR scope NOT IN ('self', 'team', 'entity')
      OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
      OR NEW.entity_id IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid THEN
      RAISE EXCEPTION 'You can only correct your own attendance' USING ERRCODE = 'AT006';
    END IF;
    IF nullif(current_setting('app.actor_id', true), '') IS NULL THEN
      RAISE EXCEPTION 'Sign in again before requesting a correction' USING ERRCODE = 'AT006';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('attendance:' || NEW.employee_id::text, 0));
    SELECT r.approver, r.manager INTO routed, manager
    FROM workflow_route(NEW.tenant_id, NEW.entity_id, NEW.employee_id) r;
    IF routed IS NULL THEN
      RAISE EXCEPTION 'Only current employees can request corrections' USING ERRCODE = 'AT006';
    END IF;
    IF NEW.work_date >= today OR NEW.work_date < today - 30 THEN
      RAISE EXCEPTION 'Corrections cover one of the previous 30 days' USING ERRCODE = 'AT003';
    END IF;
    IF NEW.check_out <= NEW.check_in THEN
      RAISE EXCEPTION 'Check-out must be after check-in' USING ERRCODE = 'AT003';
    END IF;
    IF EXISTS (SELECT 1 FROM attendance_correction c WHERE c.tenant_id = NEW.tenant_id
      AND c.employee_id = NEW.employee_id AND c.work_date = NEW.work_date AND c.state = 'pending') THEN
      RAISE EXCEPTION 'A correction for this day is already awaiting a decision' USING ERRCODE = 'AT001';
    END IF;
    NEW.manager_id := manager;
    NEW.approver := routed;
    NEW.state := 'pending';
    NEW.version := 1;
    NEW.requested_by_actor := nullif(current_setting('app.actor_id', true), '')::uuid;
    NEW.created_at := now();
    NEW.decided_at := NULL;
    NEW.decided_by_employee := NULL;
    NEW.decided_by_label := NULL;
    NEW.decision_note := NULL;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['state', 'version', 'decided_at', 'decided_by_employee', 'decided_by_label', 'decision_note'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state', 'version', 'decided_at', 'decided_by_employee', 'decided_by_label', 'decision_note'])
    OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Corrections change only through their workflow' USING ERRCODE = 'AT004';
  END IF;
  IF OLD.state <> 'pending' THEN
    RAISE EXCEPTION 'This correction is already final' USING ERRCODE = 'AT004';
  END IF;
  IF NEW.state IN ('approved', 'rejected') THEN
    verdict := workflow_decision_error(OLD.tenant_id, OLD.entity_id, OLD.employee_id,
      OLD.approver, OLD.manager_id, me, scope);
    IF verdict = 'self' THEN
      RAISE EXCEPTION 'You cannot decide your own correction' USING ERRCODE = 'AT005';
    ELSIF verdict = 'inactive' THEN
      RAISE EXCEPTION 'Only current employees can decide corrections' USING ERRCODE = 'AT006';
    ELSIF verdict IS NOT NULL THEN
      RAISE EXCEPTION 'This correction is routed to another approver' USING ERRCODE = 'AT006';
    END IF;
    IF NEW.state = 'rejected' AND NEW.decision_note IS NULL THEN
      RAISE EXCEPTION 'Explain why the correction is declined' USING ERRCODE = 'AT003';
    END IF;
  ELSIF NEW.state = 'cancelled' THEN
    IF me IS NULL OR me <> OLD.employee_id OR scope NOT IN ('self', 'team', 'entity') THEN
      RAISE EXCEPTION 'Only the requester can cancel a correction' USING ERRCODE = 'AT006';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported correction transition' USING ERRCODE = 'AT004';
  END IF;
  NEW.decided_at := now();
  NEW.decided_by_employee := me;
  NEW.decided_by_label := nullif(current_setting('app.actor_label', true), '');
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_leave_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  me uuid := nullif(current_setting('app.employee_id', true), '')::uuid;
  scope text := coalesce(current_setting('app.leave_scope', true), 'none');
  today date;
  kind record;
  used numeric;
  reserved numeric;
  manager uuid;
  routed text;
  verdict text;
  v_req_enabled boolean := true;
  v_approval_req boolean := true;
  v_cancel_enabled boolean := true;
BEGIN
  SELECT (now() AT TIME ZONE le.timezone)::date INTO today
  FROM legal_entity le WHERE le.tenant_id = NEW.tenant_id AND le.id = NEW.entity_id;
  IF today IS NULL THEN
    RAISE EXCEPTION 'Your workspace calendar is unavailable' USING ERRCODE = 'LV006';
  END IF;

  SELECT coalesce(s.leave_requests_enabled, true),
         coalesce(s.leave_approval_required, true),
         coalesce(s.leave_cancellation_enabled, true)
  INTO v_req_enabled, v_approval_req, v_cancel_enabled
  FROM hr_settings s
  WHERE s.tenant_id = NEW.tenant_id AND s.entity_id = NEW.entity_id;

  IF TG_OP = 'INSERT' THEN
    IF NOT coalesce(v_req_enabled, true) THEN
      RAISE EXCEPTION 'New leave requests are currently disabled by HR settings' USING ERRCODE = 'LV006';
    END IF;
    IF me IS NULL OR NEW.employee_id <> me OR scope NOT IN ('self', 'team', 'entity')
      OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
      OR NEW.entity_id IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid THEN
      RAISE EXCEPTION 'Leave can only be requested for yourself' USING ERRCODE = 'LV006';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('leave:' || NEW.employee_id::text, 0));
    SELECT r.approver, r.manager INTO routed, manager
    FROM workflow_route(NEW.tenant_id, NEW.entity_id, NEW.employee_id) r;
    IF routed IS NULL THEN
      RAISE EXCEPTION 'Only current employees can request leave' USING ERRCODE = 'LV006';
    END IF;
    IF nullif(current_setting('app.actor_id', true), '') IS NULL THEN
      RAISE EXCEPTION 'Sign in again before requesting leave' USING ERRCODE = 'LV006';
    END IF;
    IF NEW.end_date < NEW.start_date OR NEW.end_date - NEW.start_date > 31
      OR date_part('year', NEW.start_date) <> date_part('year', NEW.end_date) THEN
      RAISE EXCEPTION 'Choose up to 31 days within one calendar year' USING ERRCODE = 'LV003';
    END IF;
    IF NEW.start_date < today - 30 OR NEW.start_date > today + 365 THEN
      RAISE EXCEPTION 'Leave must start within the last 30 days or the next year' USING ERRCODE = 'LV003';
    END IF;
    NEW.days := calendar_business_days(NEW.tenant_id, NEW.entity_id, NEW.employee_id, NEW.start_date, NEW.end_date);
    IF NEW.days = 0 THEN
      RAISE EXCEPTION 'Choose dates that include a working day' USING ERRCODE = 'LV003';
    END IF;
    SELECT * INTO kind FROM leave_type t
    WHERE t.tenant_id = NEW.tenant_id AND t.entity_id = NEW.entity_id AND t.id = NEW.leave_type_id AND t.active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This leave type is unavailable' USING ERRCODE = 'LV003';
    END IF;
    IF EXISTS (
      SELECT 1 FROM leave_request r
      WHERE r.tenant_id = NEW.tenant_id AND r.employee_id = NEW.employee_id
        AND r.state IN ('pending', 'approved')
        AND daterange(r.start_date, r.end_date, '[]') && daterange(NEW.start_date, NEW.end_date, '[]')
    ) THEN
      RAISE EXCEPTION 'These dates overlap another leave request' USING ERRCODE = 'LV001';
    END IF;
    IF kind.annual_days IS NOT NULL THEN
      SELECT coalesce(sum(CASE WHEN l.kind = 'debit' THEN l.days ELSE -l.days END), 0) INTO used
      FROM leave_ledger l
      WHERE l.tenant_id = NEW.tenant_id AND l.employee_id = NEW.employee_id
        AND l.leave_type_id = NEW.leave_type_id AND l.leave_year = date_part('year', NEW.start_date);
      SELECT coalesce(sum(r.days), 0) INTO reserved
      FROM leave_request r
      WHERE r.tenant_id = NEW.tenant_id AND r.employee_id = NEW.employee_id
        AND r.leave_type_id = NEW.leave_type_id AND r.state = 'pending'
        AND date_part('year', r.start_date) = date_part('year', NEW.start_date);
      IF used + reserved + NEW.days > kind.annual_days THEN
        RAISE EXCEPTION 'Not enough leave balance for these dates' USING ERRCODE = 'LV002';
      END IF;
    END IF;
    NEW.manager_id := manager;
    NEW.version := 1;
    NEW.requested_by_actor := nullif(current_setting('app.actor_id', true), '')::uuid;
    NEW.created_at := now();
    NEW.decision_note := NULL;
    IF NOT coalesce(v_approval_req, true) THEN
      NEW.approver := routed;
      NEW.state := 'approved';
      NEW.decided_at := now();
      NEW.decided_by_employee := NULL;
      NEW.decided_by_label := 'Auto-approved policy';
    ELSE
      NEW.approver := routed;
      NEW.state := 'pending';
      NEW.decided_at := NULL;
      NEW.decided_by_employee := NULL;
      NEW.decided_by_label := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['state', 'version', 'decided_at', 'decided_by_employee', 'decided_by_label', 'decision_note'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state', 'version', 'decided_at', 'decided_by_employee', 'decided_by_label', 'decision_note'])
    OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Leave requests change only through their workflow' USING ERRCODE = 'LV004';
  END IF;
  IF OLD.state IN ('rejected', 'cancelled') OR NEW.state = OLD.state THEN
    RAISE EXCEPTION 'This leave request is already final' USING ERRCODE = 'LV004';
  END IF;
  IF NEW.state IN ('approved', 'rejected') THEN
    IF OLD.state <> 'pending' THEN
      RAISE EXCEPTION 'Only pending requests can be decided' USING ERRCODE = 'LV004';
    END IF;
    verdict := workflow_decision_error(OLD.tenant_id, OLD.entity_id, OLD.employee_id,
      OLD.approver, OLD.manager_id, me, scope);
    IF verdict = 'self' THEN
      RAISE EXCEPTION 'You cannot decide your own leave' USING ERRCODE = 'LV005';
    ELSIF verdict = 'inactive' THEN
      RAISE EXCEPTION 'Only current employees can decide leave' USING ERRCODE = 'LV006';
    ELSIF verdict IS NOT NULL THEN
      RAISE EXCEPTION 'This request is routed to another approver' USING ERRCODE = 'LV006';
    END IF;
    IF NEW.state = 'rejected' AND NEW.decision_note IS NULL THEN
      RAISE EXCEPTION 'Explain why the request is declined' USING ERRCODE = 'LV003';
    END IF;
  ELSIF NEW.state = 'cancelled' THEN
    IF NOT coalesce(v_cancel_enabled, true) THEN
      RAISE EXCEPTION 'Leave cancellations are currently disabled by HR settings' USING ERRCODE = 'LV006';
    END IF;
    IF me IS NULL OR me <> OLD.employee_id OR scope NOT IN ('self', 'team', 'entity') THEN
      RAISE EXCEPTION 'Only the requester can cancel leave' USING ERRCODE = 'LV006';
    END IF;
    IF NOT (OLD.state = 'pending' OR (OLD.state = 'approved' AND OLD.start_date > today)) THEN
      RAISE EXCEPTION 'Leave that has started cannot be cancelled here' USING ERRCODE = 'LV007';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported leave transition' USING ERRCODE = 'LV004';
  END IF;
  NEW.decided_at := now();
  NEW.decided_by_employee := me;
  NEW.decided_by_label := nullif(current_setting('app.actor_label', true), '');
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION record_auto_approved_leave_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.state = 'approved' THEN
    INSERT INTO leave_ledger(id, tenant_id, entity_id, employee_id, leave_type_id, leave_year, kind, days, request_id)
    VALUES (gen_random_uuid(), NEW.tenant_id, NEW.entity_id, NEW.employee_id, NEW.leave_type_id,
      date_part('year', NEW.start_date)::int, 'debit', NEW.days, NEW.id);
  END IF;
  RETURN NULL;
END $$;

ALTER FUNCTION record_auto_approved_leave_ledger() OWNER TO anvione_leave_keeper;
REVOKE ALL ON FUNCTION record_auto_approved_leave_ledger() FROM PUBLIC;
DROP TRIGGER IF EXISTS leave_request_ledger_insert ON leave_request;
CREATE TRIGGER leave_request_ledger_insert AFTER INSERT ON leave_request
FOR EACH ROW EXECUTE FUNCTION record_auto_approved_leave_ledger();

-- 7. Extend outbox_event_event_type_check dynamically
DO $$
DECLARE
  def text;
  types text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
  WHERE c.conrelid = 'public.outbox_event'::regclass AND c.conname = 'outbox_event_event_type_check';
  SELECT coalesce(array_agg(DISTINCT m[1]), '{}') INTO types FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_.]+)''', 'g') AS m;
  types := types || ARRAY[
    'settings.updated.v1',
    'wfh.requested.v1',
    'wfh.approved.v1',
    'wfh.rejected.v1',
    'wfh.cancelled.v1'
  ];
  ALTER TABLE public.outbox_event DROP CONSTRAINT outbox_event_event_type_check;
  EXECUTE format('ALTER TABLE public.outbox_event ADD CONSTRAINT outbox_event_event_type_check CHECK(event_type IN (%s))',
    (SELECT string_agg(quote_literal(x), ',' ORDER BY x) FROM (SELECT DISTINCT unnest(types) AS x) u));
END $$;
