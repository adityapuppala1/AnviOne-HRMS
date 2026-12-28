-- Migration 097: Reporting manager assignment for HR/admin
-- Grants anvione_org_classifier narrow SELECT/UPDATE on employee.manager_id and
-- exposes set_employee_manager() with tenant/entity, active-employee and cycle checks.

GRANT SELECT (manager_id) ON employee TO anvione_org_classifier;
GRANT UPDATE (manager_id) ON employee TO anvione_org_classifier;

CREATE FUNCTION set_employee_manager(p_employee uuid, p_manager uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  tenant uuid := nullif(current_setting('app.tenant_id',true),'')::uuid;
  entity uuid := nullif(current_setting('app.entity_id',true),'')::uuid;
  e record;
  has_cycle boolean;
BEGIN
  IF tenant IS NULL OR entity IS NULL OR current_setting('app.hr_scope',true) IS DISTINCT FROM 'write' THEN
    RAISE EXCEPTION 'Only HR can update reporting managers' USING ERRCODE='OG005';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('employee_manager:'||p_employee::text,0));

  SELECT id, status, manager_id INTO e
  FROM public.employee
  WHERE id = p_employee AND tenant_id = tenant AND entity_id = entity
  FOR UPDATE;

  IF e.id IS NULL OR e.status NOT IN ('active','notice') THEN
    RAISE EXCEPTION 'This employee is unavailable' USING ERRCODE='OG003';
  END IF;

  IF p_manager IS NOT DISTINCT FROM e.manager_id THEN
    RETURN jsonb_build_object(
      'changed', false,
      'beforeManagerId', e.manager_id,
      'afterManagerId', e.manager_id
    );
  END IF;

  IF p_manager IS NOT NULL THEN
    IF p_manager = e.id THEN
      RAISE EXCEPTION 'An employee cannot report to themselves' USING ERRCODE='OG002';
    END IF;

    PERFORM 1
    FROM public.employee
    WHERE id = p_manager AND tenant_id = tenant AND entity_id = entity
      AND status IN ('active','notice')
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose an active reporting manager in this entity' USING ERRCODE='OG002';
    END IF;

    WITH RECURSIVE chain AS (
      SELECT m.id, m.manager_id
      FROM public.employee m
      WHERE m.id = p_manager AND m.tenant_id = tenant AND m.entity_id = entity
      UNION
      SELECT parent.id, parent.manager_id
      FROM public.employee parent
      JOIN chain c ON parent.id = c.manager_id
      WHERE parent.tenant_id = tenant AND parent.entity_id = entity
    )
    SELECT EXISTS(SELECT 1 FROM chain WHERE id = e.id OR manager_id = e.id) INTO has_cycle;

    IF has_cycle THEN
      RAISE EXCEPTION 'Reporting line cannot create a cycle' USING ERRCODE='OG002';
    END IF;
  END IF;

  UPDATE public.employee SET manager_id = p_manager WHERE id = e.id;

  RETURN jsonb_build_object(
    'changed', true,
    'beforeManagerId', e.manager_id,
    'afterManagerId', p_manager
  );
END $$;

ALTER FUNCTION set_employee_manager(uuid,uuid) OWNER TO anvione_org_classifier;
REVOKE ALL ON FUNCTION set_employee_manager(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION set_employee_manager(uuid,uuid) TO anvione_app;

DO $$
DECLARE
  def text;
  types text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
  WHERE c.conrelid = 'public.outbox_event'::regclass AND c.conname = 'outbox_event_event_type_check';
  SELECT coalesce(array_agg(DISTINCT m[1]), '{}') INTO types FROM regexp_matches(coalesce(def, ''), '''([a-z0-9_.]+)''', 'g') AS m;
  types := types || ARRAY['employee.manager_changed.v1'];
  ALTER TABLE public.outbox_event DROP CONSTRAINT outbox_event_event_type_check;
  EXECUTE format('ALTER TABLE public.outbox_event ADD CONSTRAINT outbox_event_event_type_check CHECK(event_type IN (%s))',
    (SELECT string_agg(quote_literal(x), ',' ORDER BY x) FROM (SELECT DISTINCT unnest(types) AS x) u));
END $$;
