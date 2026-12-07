-- Migration 099 (originally 075): Align onboarding scope check to 'write' in employee activation policies and trigger

DROP POLICY IF EXISTS employee_app_insert ON employee;
CREATE POLICY employee_app_insert ON employee FOR INSERT TO anvione_app WITH CHECK (
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND coalesce(current_setting('app.onboarding_scope', true), 'none') IN ('write', 'entity', 'hr')
);

DROP POLICY IF EXISTS employee_document_intake_transfer ON employee_document;
CREATE POLICY employee_document_intake_transfer ON employee_document FOR INSERT TO anvione_app WITH CHECK(
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND current_setting('app.document_operation', true) = 'intake_transfer'
  AND coalesce(current_setting('app.onboarding_scope', true), 'none') IN ('write', 'entity', 'hr')
);

DROP POLICY IF EXISTS employee_document_content_intake_transfer ON employee_document_content;
CREATE POLICY employee_document_content_intake_transfer ON employee_document_content FOR INSERT TO anvione_app WITH CHECK(
  tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  AND entity_id = nullif(current_setting('app.entity_id', true), '')::uuid
  AND current_setting('app.document_operation', true) = 'intake_transfer'
  AND coalesce(current_setting('app.onboarding_scope', true), 'none') IN ('write', 'entity', 'hr')
);

CREATE OR REPLACE FUNCTION guard_employee_document() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 me uuid := nullif(current_setting('app.employee_id',true),'')::uuid;
 actor uuid := nullif(current_setting('app.actor_id',true),'')::uuid;
 scope text := coalesce(current_setting('app.document_scope',true),'none');
 onboarding_scope text := coalesce(current_setting('app.onboarding_scope',true),'none');
 verdict text;
BEGIN
 IF TG_OP='INSERT' THEN
  -- Support intake document transfer during employee activation
  IF current_setting('app.document_operation', true) = 'intake_transfer' THEN
   IF actor IS NULL OR onboarding_scope NOT IN ('write', 'entity', 'hr')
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

