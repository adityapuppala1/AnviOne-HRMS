-- Review reads are confined to the dedicated checker, never the application.
CREATE FUNCTION inspect_finance_access(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r jsonb;
BEGIN
 IF session_user <> 'anvione_finance_reviewer' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dedicated finance reviewer connection required'; END IF;
 SELECT to_jsonb(q) INTO r FROM public.finance_access_request q WHERE id=p_id;
 IF r IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Access request unavailable'; END IF;
 RETURN r;
END $$;
ALTER FUNCTION inspect_finance_access(uuid) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION inspect_finance_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inspect_finance_access(uuid) TO anvione_finance_reviewer;

-- Validate employment and binding state in RLS too, including stale direct contexts.
CREATE OR REPLACE FUNCTION finance_can(p_entity uuid,p_action text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.finance_membership m
 JOIN public.identity_binding b ON b.id=m.actor_id AND b.tenant_id=m.tenant_id
 JOIN public.legal_entity le ON le.tenant_id=b.tenant_id AND le.id=b.entity_id
 LEFT JOIN public.employee e ON e.tenant_id=b.tenant_id AND e.entity_id=b.entity_id AND e.id=b.employee_id
 WHERE m.tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid
 AND m.actor_id=nullif(current_setting('app.actor_id',true),'')::uuid AND m.entity_id=p_entity
 AND m.role=current_setting('app.active_role',true) AND m.role IN ('founder','super_admin')
 AND m.active AND b.active AND (m.expires_at IS NULL OR m.expires_at>now()) AND p_action=ANY(m.actions)
 AND (b.employee_id IS NULL OR (e.status IN ('active','notice') AND e.joined_on<=(now() AT TIME ZONE le.timezone)::date)));
$$;
ALTER FUNCTION finance_can(uuid,text) OWNER TO anvione_identity_reader;
CREATE OR REPLACE FUNCTION finance_workspace_entities() RETURNS TABLE(id uuid,name text,actions text[],version integer,expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT le.id,le.name,m.actions,m.version,m.expires_at FROM public.finance_membership m
 JOIN public.legal_entity le ON le.id=m.entity_id AND le.tenant_id=m.tenant_id
 WHERE m.actor_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND m.tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid
 AND m.role=current_setting('app.active_role',true) AND public.finance_can(m.entity_id,'workspace.read')
 ORDER BY le.name,le.id;
$$;
ALTER FUNCTION finance_workspace_entities() OWNER TO anvione_identity_reader;
GRANT EXECUTE ON FUNCTION finance_can(uuid,text) TO anvione_identity_reader;
