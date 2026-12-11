-- 096_hr_self_leave_and_attendance.sql
-- Allow HR admins (whose leave_scope / attendance_scope is 'entity') to also
-- request/cancel their own leave, punch their own attendance, and submit/cancel
-- their own attendance corrections. Self-approval remains strictly blocked by
-- workflow_decision_error().

DROP POLICY IF EXISTS leave_request_submit ON leave_request;
CREATE POLICY leave_request_submit ON leave_request FOR INSERT TO anvione_app WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
  AND current_setting('app.leave_scope', true) IN ('self', 'team', 'entity')
);

CREATE OR REPLACE FUNCTION guard_leave_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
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
BEGIN
  SELECT (now() AT TIME ZONE le.timezone)::date INTO today
  FROM legal_entity le WHERE le.tenant_id = NEW.tenant_id AND le.id = NEW.entity_id;
  IF today IS NULL THEN
    RAISE EXCEPTION 'Your workspace calendar is unavailable' USING ERRCODE = 'LV006';
  END IF;

  IF TG_OP = 'INSERT' THEN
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
      SELECT coalesce(sum(r.days), 0) INTO reserved FROM leave_request r
      WHERE r.tenant_id = NEW.tenant_id AND r.employee_id = NEW.employee_id
        AND r.leave_type_id = NEW.leave_type_id AND r.state = 'pending'
        AND date_part('year', r.start_date) = date_part('year', NEW.start_date);
      IF kind.annual_days - used - reserved < NEW.days THEN
        RAISE EXCEPTION 'Not enough leave balance for these dates' USING ERRCODE = 'LV002';
      END IF;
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

  -- UPDATE: only the workflow columns may change, one version at a time.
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

DROP POLICY IF EXISTS attendance_record_punch ON attendance_record;
CREATE POLICY attendance_record_punch ON attendance_record FOR INSERT TO anvione_app WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
  AND current_setting('app.attendance_scope', true) IN ('self', 'team', 'entity')
);

DROP POLICY IF EXISTS attendance_record_checkout ON attendance_record;
CREATE POLICY attendance_record_checkout ON attendance_record FOR UPDATE TO anvione_app
  USING (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
    AND current_setting('app.attendance_scope', true) IN ('self', 'team', 'entity')
  )
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
    AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
  );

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
    IF NEW.source <> 'correction' OR NEW.correction_id IS DISTINCT FROM applying OR NOT EXISTS (
      SELECT 1 FROM attendance_correction c
      WHERE c.id = applying AND c.state = 'approved' AND c.tenant_id = NEW.tenant_id
        AND c.entity_id = NEW.entity_id AND c.employee_id = NEW.employee_id
        AND c.work_date = NEW.work_date AND c.check_in = NEW.check_in AND c.check_out = NEW.check_out
    ) THEN
      RAISE EXCEPTION 'Attendance changes only through an approved correction' USING ERRCODE = 'AT006';
    END IF;
    NEW.version := CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE OLD.version + 1 END;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- Punch path: self only, today only, stamped from the server clock.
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
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['check_out', 'version', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['check_out', 'version', 'updated_at'])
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

  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP POLICY IF EXISTS attendance_correction_submit ON attendance_correction;
CREATE POLICY attendance_correction_submit ON attendance_correction FOR INSERT TO anvione_app WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND employee_id = nullif(current_setting('app.employee_id', true), '')::uuid
  AND current_setting('app.attendance_scope', true) IN ('self', 'team', 'entity')
);

CREATE OR REPLACE FUNCTION guard_attendance_correction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  me uuid := nullif(current_setting('app.employee_id', true), '')::uuid;
  scope text := coalesce(current_setting('app.attendance_scope', true), 'none');
  today date;
  manager uuid;
  routed text;
  verdict text;
BEGIN
  SELECT (now() AT TIME ZONE le.timezone)::date INTO today
  FROM legal_entity le WHERE le.tenant_id = NEW.tenant_id AND le.id = NEW.entity_id;
  IF today IS NULL THEN
    RAISE EXCEPTION 'Your workspace calendar is unavailable' USING ERRCODE = 'AT006';
  END IF;

  IF TG_OP = 'INSERT' THEN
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
