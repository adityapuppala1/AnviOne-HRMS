-- Migration 098 (originally 074): Employee Activation and Day-1 Provisioning foundations

-- 1. Extend candidate_case with employee conversion linkage
ALTER TABLE candidate_case ADD COLUMN employee_id uuid;
ALTER TABLE candidate_case ADD COLUMN activated_at timestamptz;
ALTER TABLE candidate_case ADD COLUMN activated_by uuid;

ALTER TABLE candidate_case ADD CONSTRAINT candidate_case_employee_fk
  FOREIGN KEY (tenant_id, entity_id, employee_id)
  REFERENCES employee(tenant_id, entity_id, id);

CREATE UNIQUE INDEX candidate_case_employee_key
  ON candidate_case(tenant_id, entity_id, employee_id)
  WHERE employee_id IS NOT NULL;

-- 2. Grant permissions on person, employee, and candidate_case to anvione_app
GRANT SELECT, INSERT ON person TO anvione_app;
GRANT SELECT, INSERT ON employee TO anvione_app;
GRANT UPDATE(employee_id, activated_at, activated_by, version) ON candidate_case TO anvione_app;
GRANT EXECUTE ON FUNCTION issue_employee_code(uuid, uuid, uuid) TO anvione_app;
GRANT SELECT, INSERT ON identity_binding TO anvione_app;
GRANT INSERT(reviewed_by_employee, reviewer_label, review_note, reviewed_at) ON employee_document TO anvione_app;

-- 3. RLS policies for person and employee insert under anvione_app
CREATE POLICY person_app_insert ON person FOR INSERT TO anvione_app WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
);

CREATE POLICY employee_app_insert ON employee FOR INSERT TO anvione_app WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND coalesce(current_setting('app.onboarding_scope', true), 'none') IN ('entity', 'hr')
);

-- 4. RLS policies for intake document transfer to employee_document
CREATE POLICY employee_document_intake_transfer ON employee_document FOR INSERT TO anvione_app WITH CHECK(
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND current_setting('app.document_operation', true) = 'intake_transfer'
  AND coalesce(current_setting('app.onboarding_scope', true), 'none') IN ('entity', 'hr')
);

CREATE POLICY employee_document_content_intake_transfer ON employee_document_content FOR INSERT TO anvione_app WITH CHECK(
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND current_setting('app.document_operation', true) = 'intake_transfer'
  AND coalesce(current_setting('app.onboarding_scope', true), 'none') IN ('entity', 'hr')
);

-- 5. Update guard_employee_document to support intake transfer
CREATE OR REPLACE FUNCTION guard_employee_document() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 me uuid := nullif(current_setting('app.employee_id',true),'')::uuid;
 actor uuid := nullif(current_setting('app.actor_id',true),'')::uuid;
 scope text := coalesce(current_setting('app.document_scope',true),'none');
 verdict text;
BEGIN
 IF TG_OP='INSERT' THEN
  -- Support intake document transfer during employee activation
  IF current_setting('app.document_operation', true) = 'intake_transfer' THEN
   IF actor IS NULL OR coalesce(current_setting('app.onboarding_scope', true), 'none') NOT IN ('entity', 'hr')
     OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
     OR NEW.entity_id IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid THEN
    RAISE EXCEPTION 'Unauthorized intake document transfer' USING ERRCODE='DC006';
   END IF;
   IF NOT EXISTS(SELECT 1 FROM employee e WHERE e.tenant_id=NEW.tenant_id AND e.entity_id=NEW.entity_id
     AND e.id=NEW.employee_id AND e.status IN ('active','notice')) THEN
    RAISE EXCEPTION 'Target employee must be active' USING ERRCODE='DC006';
   END IF;
   NEW.status := 'verified';
   NEW.version := 1;
   NEW.uploaded_by_actor := actor;
   NEW.uploaded_at := now();
   NEW.reviewed_by_employee := coalesce(NEW.reviewed_by_employee, me);
   NEW.reviewer_label := coalesce(NEW.reviewer_label, nullif(current_setting('app.actor_label', true), ''));
   NEW.reviewed_at := coalesce(NEW.reviewed_at, now());
   RETURN NEW;
  END IF;

  IF me IS NULL OR actor IS NULL OR NEW.employee_id<>me OR scope NOT IN ('self','team')
    OR NEW.tenant_id IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'')::uuid
    OR NEW.entity_id IS DISTINCT FROM nullif(current_setting('app.entity_id',true),'')::uuid THEN
   RAISE EXCEPTION 'You can only upload your own documents' USING ERRCODE='DC006';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM employee e WHERE e.tenant_id=NEW.tenant_id AND e.entity_id=NEW.entity_id
    AND e.id=me AND e.status IN ('active','notice')) THEN
   RAISE EXCEPTION 'Only current employees can upload documents' USING ERRCODE='DC006';
  END IF;
  -- Per-person caps bound storage growth; withdrawn and rejected files do not count.
  PERFORM pg_advisory_xact_lock(hashtextextended('documents:'||me::text,0));
  IF (SELECT count(*) FROM employee_document d WHERE d.tenant_id=NEW.tenant_id
    AND d.employee_id=me AND d.status='pending')>=10 THEN
   RAISE EXCEPTION 'You have 10 documents waiting for HR; wait for a review or withdraw one' USING ERRCODE='DC003';
  END IF;
  IF (SELECT count(*) FROM employee_document d WHERE d.tenant_id=NEW.tenant_id
    AND d.employee_id=me AND d.status IN ('pending','verified'))>=25 THEN
   RAISE EXCEPTION 'You can keep up to 25 active documents' USING ERRCODE='DC003';
  END IF;
  NEW.status := 'pending';
  NEW.version := 1;
  NEW.uploaded_by_actor := actor;
  NEW.uploaded_at := now();
  NEW.reviewed_by_employee := NULL;
  NEW.reviewer_label := NULL;
  NEW.review_note := NULL;
  NEW.reviewed_at := NULL;
  RETURN NEW;
 END IF;

 IF (to_jsonb(NEW)-ARRAY['status','version','reviewed_by_employee','reviewer_label','review_note','reviewed_at'])
   IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','reviewed_by_employee','reviewer_label','review_note','reviewed_at'])
   OR NEW.version<>OLD.version+1 THEN
  RAISE EXCEPTION 'Documents change only through their review' USING ERRCODE='DC004';
 END IF;
 IF OLD.status<>'pending' OR NEW.status=OLD.status THEN
  RAISE EXCEPTION 'This document is already final' USING ERRCODE='DC004';
 END IF;
 IF NEW.status IN ('verified','rejected') THEN
  verdict := workflow_decision_error(OLD.tenant_id,OLD.entity_id,OLD.employee_id,'hr',NULL,me,scope);
  IF verdict='self' THEN
   RAISE EXCEPTION 'You cannot verify your own document' USING ERRCODE='DC005';
  ELSIF verdict='inactive' THEN
   RAISE EXCEPTION 'Only current employees can verify documents' USING ERRCODE='DC006';
  ELSIF verdict IS NOT NULL THEN
   RAISE EXCEPTION 'Only HR verifies documents' USING ERRCODE='DC006';
  END IF;
  IF NEW.status='rejected' AND NEW.review_note IS NULL THEN
   RAISE EXCEPTION 'Explain why the document is rejected' USING ERRCODE='DC003';
  END IF;
  NEW.reviewed_by_employee := me;
  NEW.reviewer_label := nullif(current_setting('app.actor_label',true),'');
 ELSIF NEW.status='withdrawn' THEN
  IF me IS NULL OR me<>OLD.employee_id OR scope NOT IN ('self','team') THEN
   RAISE EXCEPTION 'Only the owner can withdraw a document' USING ERRCODE='DC006';
  END IF;
  NEW.reviewed_by_employee := me;
  NEW.reviewer_label := nullif(current_setting('app.actor_label',true),'');
 ELSE
  RAISE EXCEPTION 'Unsupported document transition' USING ERRCODE='DC004';
 END IF;
 NEW.reviewed_at := now();
 RETURN NEW;
END $$;

-- 6. Update guard_employee_document_content to support intake transfer
CREATE OR REPLACE FUNCTION guard_employee_document_content() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN
  RAISE EXCEPTION 'Document content is immutable' USING ERRCODE='23514';
 END IF;
 IF current_setting('app.document_operation', true) = 'intake_transfer' THEN
  IF NOT EXISTS(SELECT 1 FROM employee_document d
    WHERE d.id=NEW.document_id AND d.tenant_id=NEW.tenant_id AND d.entity_id=NEW.entity_id
     AND d.status='verified'
     AND d.size_bytes=octet_length(NEW.bytes)
     AND d.sha256=encode(sha256(NEW.bytes),'hex')) THEN
   RAISE EXCEPTION 'Content must match its verified intake transfer record' USING ERRCODE='DC006';
  END IF;
  RETURN NEW;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM employee_document d
   WHERE d.id=NEW.document_id AND d.tenant_id=NEW.tenant_id AND d.entity_id=NEW.entity_id
    AND d.status='pending'
    AND d.employee_id=nullif(current_setting('app.employee_id',true),'')::uuid
    AND d.uploaded_by_actor=nullif(current_setting('app.actor_id',true),'')::uuid
    AND d.size_bytes=octet_length(NEW.bytes)
    AND d.sha256=encode(sha256(NEW.bytes),'hex')) THEN
  RAISE EXCEPTION 'Content must match its own pending upload' USING ERRCODE='DC006';
 END IF;
 RETURN NEW;
END $$;

ALTER FUNCTION guard_employee_document() OWNER TO anvione_document_keeper;
ALTER FUNCTION guard_employee_document_content() OWNER TO anvione_document_keeper;

-- 7. Add outbox event types
DO $$
DECLARE
  def text;
  types text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
  WHERE c.conrelid = 'public.outbox_event'::regclass AND c.conname = 'outbox_event_event_type_check';
  SELECT coalesce(array_agg(DISTINCT m[1]), '{}') INTO types FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_.]+)''', 'g') AS m;
  types := types || ARRAY['employee.activated.v1'];
  ALTER TABLE public.outbox_event DROP CONSTRAINT outbox_event_event_type_check;
  EXECUTE format('ALTER TABLE public.outbox_event ADD CONSTRAINT outbox_event_event_type_check CHECK(event_type IN (%s))',
    (SELECT string_agg(quote_literal(x), ',' ORDER BY x) FROM (SELECT DISTINCT unnest(types) AS x) u));
END $$;

