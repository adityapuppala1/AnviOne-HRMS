-- 102_notification_recipients_rpc.sql
-- Adds strictly tenant/entity-scoped SECURITY DEFINER functions for resolving
-- notification recipient emails (active employees, role holders like hr_admin,
-- and entity broadcasts) without exposing identity_binding or cross-scope employee
-- rows under RLS.

CREATE OR REPLACE FUNCTION resolve_notification_employees(
  p_tenant uuid,
  p_entity uuid,
  p_employee_ids uuid[]
)
RETURNS TABLE (employee_id uuid, name text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_tenant IS NULL
     OR p_entity IS NULL
     OR p_tenant IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
     OR p_entity IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid
     OR nullif(current_setting('app.employee_id', true), '')::uuid IS NULL THEN
    RAISE EXCEPTION 'Active tenant and entity context required for notification recipient lookup' USING ERRCODE = '42501';
  END IF;

  IF p_employee_ids IS NULL OR cardinality(p_employee_ids) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT e.id AS employee_id, e.name, e.email
  FROM public.employee e
  WHERE e.tenant_id = p_tenant
    AND e.entity_id = p_entity
    AND e.id = ANY(p_employee_ids)
    AND e.status IN ('active', 'notice')
    AND length(trim(e.email)) > 0
  ORDER BY e.name, e.id;
END $$;

CREATE OR REPLACE FUNCTION resolve_role_notification_recipients(
  p_tenant uuid,
  p_entity uuid,
  p_roles text[]
)
RETURNS TABLE (employee_id uuid, name text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_tenant IS NULL
     OR p_entity IS NULL
     OR p_tenant IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
     OR p_entity IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid
     OR nullif(current_setting('app.employee_id', true), '')::uuid IS NULL THEN
    RAISE EXCEPTION 'Active tenant and entity context required for role notification lookup' USING ERRCODE = '42501';
  END IF;

  IF p_roles IS NULL OR cardinality(p_roles) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT DISTINCT e.id AS employee_id, e.name, e.email
  FROM public.identity_binding i
  JOIN public.employee e
    ON e.tenant_id = i.tenant_id
   AND e.entity_id = i.entity_id
   AND e.id = i.employee_id
  WHERE i.tenant_id = p_tenant
    AND i.entity_id = p_entity
    AND i.active = true
    AND i.roles && p_roles
    AND e.status IN ('active', 'notice')
    AND length(trim(e.email)) > 0
  ORDER BY e.name, e.id;
END $$;

CREATE OR REPLACE FUNCTION resolve_entity_active_employee_emails(
  p_tenant uuid,
  p_entity uuid
)
RETURNS TABLE (employee_id uuid, name text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_tenant IS NULL
     OR p_entity IS NULL
     OR p_tenant IS DISTINCT FROM nullif(current_setting('app.tenant_id', true), '')::uuid
     OR p_entity IS DISTINCT FROM nullif(current_setting('app.entity_id', true), '')::uuid
     OR nullif(current_setting('app.employee_id', true), '')::uuid IS NULL
     OR current_setting('app.directory_scope', true) IS DISTINCT FROM 'entity' THEN
    RAISE EXCEPTION 'Entity directory scope required for broadcast notification lookup' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT e.id AS employee_id, e.name, e.email
  FROM public.employee e
  WHERE e.tenant_id = p_tenant
    AND e.entity_id = p_entity
    AND e.status IN ('active', 'notice')
    AND length(trim(e.email)) > 0
  ORDER BY e.name, e.id;
END $$;

ALTER FUNCTION resolve_notification_employees(uuid, uuid, uuid[]) OWNER TO anvione_identity_reader;
ALTER FUNCTION resolve_role_notification_recipients(uuid, uuid, text[]) OWNER TO anvione_identity_reader;
ALTER FUNCTION resolve_entity_active_employee_emails(uuid, uuid) OWNER TO anvione_identity_reader;

REVOKE ALL ON FUNCTION
  resolve_notification_employees(uuid, uuid, uuid[]),
  resolve_role_notification_recipients(uuid, uuid, text[]),
  resolve_entity_active_employee_emails(uuid, uuid)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  resolve_notification_employees(uuid, uuid, uuid[]),
  resolve_role_notification_recipients(uuid, uuid, text[]),
  resolve_entity_active_employee_emails(uuid, uuid)
TO anvione_app;
