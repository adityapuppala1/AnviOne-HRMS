-- 112_attendance_enhancements.sql (originally 088)
-- Supports multiple clock-in/clock-out sessions per day, replaces single-punch constraint,
-- updates triggers to allow multiple sessions while preventing concurrent open sessions,
-- and allows approved corrections to canonically replace past punches.

ALTER TABLE attendance_record
  DROP CONSTRAINT IF EXISTS attendance_record_tenant_id_employee_id_work_date_key;

CREATE UNIQUE INDEX IF NOT EXISTS attendance_record_open_key
  ON attendance_record(tenant_id, employee_id, work_date) WHERE check_out IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS attendance_record_punch_minute_key
  ON attendance_record(tenant_id, employee_id, work_date, check_in);

GRANT DELETE ON attendance_record TO anvione_attendance_keeper;

CREATE OR REPLACE FUNCTION reject_attendance_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF nullif(current_setting('attendance.applying', true), '') IS NOT NULL THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Attendance history is append-only' USING ERRCODE='23514';
END $$;

CREATE OR REPLACE FUNCTION guard_attendance_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  me uuid := nullif(current_setting('app.employee_id', true), '')::uuid;
  scope text := coalesce(current_setting('app.attendance_scope', true), 'none');
  applying uuid := nullif(current_setting('attendance.applying', true), '')::uuid;
  local timestamp;
  v_last_checkout time(0);
BEGIN
  -- Correction path: the write must reproduce an approved correction exactly.
  IF applying IS NOT NULL THEN
    IF NEW.source <> 'correction' OR NEW.correction_id IS DISTINCT FROM applying OR NOT EXISTS(
      SELECT 1 FROM attendance_correction c
      WHERE c.id = applying AND c.state = 'approved' AND c.tenant_id = NEW.tenant_id
        AND c.entity_id = NEW.entity_id AND c.employee_id = NEW.employee_id
        AND c.work_date = NEW.work_date AND c.check_in = NEW.check_in AND c.check_out = NEW.check_out
    ) THEN
      RAISE EXCEPTION 'Attendance changes only through an approved correction' USING ERRCODE='AT006';
    END IF;
    NEW.version := CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE OLD.version + 1 END;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- Punch path: self only, today only, stamped from the server clock.
  IF me IS NULL OR scope NOT IN ('self', 'team') OR NEW.employee_id <> me
      OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
      OR NEW.entity_id IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid THEN
    RAISE EXCEPTION 'You can only record your own attendance' USING ERRCODE='AT006';
  END IF;

  SELECT now() AT TIME ZONE le.timezone INTO local FROM legal_entity le
  WHERE le.tenant_id = NEW.tenant_id AND le.id = NEW.entity_id;
  IF local IS NULL THEN
    RAISE EXCEPTION 'Your workspace calendar is unavailable' USING ERRCODE='AT006';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS(SELECT 1 FROM employee e WHERE e.tenant_id = NEW.tenant_id
      AND e.entity_id = NEW.entity_id AND e.id = me AND e.status IN ('active', 'notice')) THEN
      RAISE EXCEPTION 'Only current employees can record attendance' USING ERRCODE='AT006';
    END IF;

    -- Multiple sessions: prevent concurrent open sessions today
    IF EXISTS(SELECT 1 FROM attendance_record r WHERE r.tenant_id = NEW.tenant_id
      AND r.entity_id = NEW.entity_id AND r.employee_id = me AND r.work_date = local::date
      AND r.check_out IS NULL) THEN
      RAISE EXCEPTION 'You are already checked in' USING ERRCODE='AT001';
    END IF;

    -- Ensure check_in is strictly later than any previous session checkout today
    SELECT max(r.check_out) INTO v_last_checkout FROM attendance_record r
    WHERE r.tenant_id = NEW.tenant_id AND r.entity_id = NEW.entity_id AND r.employee_id = me
      AND r.work_date = local::date;
    IF v_last_checkout IS NOT NULL AND date_trunc('minute', local)::time <= v_last_checkout THEN
      RAISE EXCEPTION 'Wait a minute before checking in again' USING ERRCODE='AT003';
    END IF;

    NEW.work_date := local::date;
    NEW.check_in := date_trunc('minute', local)::time;
    NEW.check_out := NULL;
    NEW.source := 'web';
    NEW.correction_id := NULL;
    NEW.version := 1;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['check_out', 'version', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['check_out', 'version', 'updated_at'])
      OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'Attendance changes only by checking out' USING ERRCODE='AT004';
  END IF;

  IF OLD.check_out IS NOT NULL THEN
    RAISE EXCEPTION 'This attendance session has already ended' USING ERRCODE='AT001';
  END IF;

  IF OLD.work_date <> local::date THEN
    RAISE EXCEPTION 'Request a correction to change a past day' USING ERRCODE='AT007';
  END IF;

  NEW.check_out := date_trunc('minute', local)::time;
  IF NEW.check_out <= OLD.check_in THEN
    RAISE EXCEPTION 'Wait a minute after checking in before checking out' USING ERRCODE='AT003';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION apply_attendance_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF OLD.state = 'pending' AND NEW.state = 'approved' THEN
    PERFORM set_config('attendance.applying', NEW.id::text, true);
    -- Remove any previous records for this day so the approved correction canonically replaces them
    DELETE FROM attendance_record
    WHERE tenant_id = NEW.tenant_id AND entity_id = NEW.entity_id AND employee_id = NEW.employee_id
      AND work_date = NEW.work_date;

    INSERT INTO attendance_record(id, tenant_id, entity_id, employee_id, work_date, check_in, check_out, source, correction_id, version)
    VALUES(gen_random_uuid(), NEW.tenant_id, NEW.entity_id, NEW.employee_id, NEW.work_date,
      NEW.check_in, NEW.check_out, 'correction', NEW.id, 1);

    PERFORM set_config('attendance.applying', '', true);
  END IF;
  RETURN NULL;
END $$;

ALTER FUNCTION guard_attendance_record() OWNER TO anvione_attendance_keeper;
ALTER FUNCTION apply_attendance_correction() OWNER TO anvione_attendance_keeper;
ALTER FUNCTION reject_attendance_delete() OWNER TO anvione_attendance_keeper;
REVOKE ALL ON FUNCTION guard_attendance_record(), apply_attendance_correction(), reject_attendance_delete() FROM PUBLIC;
