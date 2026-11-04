-- Explicit Finance memberships never come from HR roles or department titles.
-- Separate operator/checker connections establish privileged access, including bootstrap.
CREATE ROLE anvione_finance_operator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE anvione_finance_reviewer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE anvione_finance_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO anvione_finance_operator, anvione_finance_reviewer, anvione_finance_writer;

ALTER TABLE identity_binding ALTER COLUMN employee_id DROP NOT NULL;
ALTER TABLE identity_binding ADD COLUMN external_display_name text;
ALTER TABLE identity_binding ADD CONSTRAINT identity_binding_external_check CHECK (
  employee_id IS NOT NULL OR (cardinality(roles)=0 AND length(btrim(external_display_name)) BETWEEN 2 AND 120)
);
ALTER TABLE identity_binding ADD CONSTRAINT identity_binding_tenant_id UNIQUE(tenant_id,id);
ALTER TABLE identity_binding ADD CONSTRAINT identity_binding_entity_fk FOREIGN KEY(tenant_id,entity_id) REFERENCES legal_entity(tenant_id,id);

CREATE TABLE finance_access_request (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, entity_id uuid NOT NULL,
  issuer text NOT NULL CHECK(length(issuer) BETWEEN 3 AND 500),
  subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 255),
  display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 2 AND 120),
  role text NOT NULL CHECK(role IN ('founder','super_admin')),
  actions text[] NOT NULL CHECK(cardinality(actions)>0 AND actions <@ ARRAY[
    'workspace.read','accounting.read','accounting.manage','journal.prepare','journal.post','period.close','access.manage']),
  expires_at timestamptz,
  identity_evidence text NOT NULL CHECK(length(btrim(identity_evidence)) BETWEEN 3 AND 300),
  approval_evidence text NOT NULL CHECK(length(btrim(approval_evidence)) BETWEEN 3 AND 300),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz,
  FOREIGN KEY(tenant_id,entity_id) REFERENCES legal_entity(tenant_id,id)
);
CREATE TABLE finance_membership (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, entity_id uuid NOT NULL,
  actor_id uuid NOT NULL, role text NOT NULL CHECK(role IN ('founder','super_admin')),
  actions text[] NOT NULL CHECK(cardinality(actions)>0 AND actions <@ ARRAY[
    'workspace.read','accounting.read','accounting.manage','journal.prepare','journal.post','period.close','access.manage']),
  active boolean NOT NULL DEFAULT true, expires_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  approved_request_id uuid NOT NULL REFERENCES finance_access_request(id),
  UNIQUE(tenant_id,entity_id,actor_id,role),
  FOREIGN KEY(tenant_id,entity_id) REFERENCES legal_entity(tenant_id,id),
  FOREIGN KEY(tenant_id,actor_id) REFERENCES identity_binding(tenant_id,id)
);
ALTER TABLE finance_access_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_access_request FORCE ROW LEVEL SECURITY;
ALTER TABLE finance_membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_membership FORCE ROW LEVEL SECURITY;
CREATE POLICY finance_access_writer ON finance_access_request TO anvione_finance_writer USING(true) WITH CHECK(true);
CREATE POLICY finance_membership_writer ON finance_membership TO anvione_finance_writer USING(true) WITH CHECK(true);
CREATE POLICY finance_membership_auth ON finance_membership TO anvione_identity_reader USING(true);
GRANT SELECT ON finance_membership TO anvione_identity_reader;
GRANT SELECT,INSERT,UPDATE ON finance_access_request,finance_membership TO anvione_finance_writer;
GRANT SELECT,INSERT ON identity_binding TO anvione_finance_writer;
GRANT SELECT ON legal_entity TO anvione_finance_writer;
GRANT INSERT ON audit_event TO anvione_finance_writer;
CREATE POLICY finance_operator_audit ON audit_event FOR INSERT TO anvione_finance_writer WITH CHECK(true);

CREATE FUNCTION request_finance_access(p_id uuid,p_tenant uuid,p_entity uuid,p_issuer text,p_subject text,
 p_name text,p_role text,p_actions text[],p_expiry timestamptz,p_identity_evidence text,p_approval_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.finance_access_request%ROWTYPE;
BEGIN
 IF session_user <> 'anvione_finance_operator' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dedicated finance operator connection required'; END IF;
 IF p_expiry IS NOT NULL AND p_expiry<=now() THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Expiry must be in the future'; END IF;
 -- Idempotent request ID; changed payload is a conflict, never an implicit update.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,71));
 SELECT * INTO r FROM public.finance_access_request WHERE id=p_id;
 IF FOUND THEN
   IF ROW(r.tenant_id,r.entity_id,r.issuer,r.subject,r.display_name,r.role,r.actions,r.expires_at,r.identity_evidence,r.approval_evidence)
      IS DISTINCT FROM ROW(p_tenant,p_entity,p_issuer,p_subject,p_name,p_role,p_actions,p_expiry,p_identity_evidence,p_approval_evidence)
   THEN RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='Request ID already used'; END IF;
   RETURN jsonb_build_object('id',r.id,'state',r.state);
 END IF;
 INSERT INTO public.finance_access_request(id,tenant_id,entity_id,issuer,subject,display_name,role,actions,expires_at,identity_evidence,approval_evidence)
 VALUES(p_id,p_tenant,p_entity,p_issuer,p_subject,p_name,p_role,p_actions,p_expiry,p_identity_evidence,p_approval_evidence);
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),p_tenant,p_entity,'71000000-0000-4000-8000-000000000001','Finance operator','finance_operator','finance.access_requested',p_id::text,p_id);
 RETURN jsonb_build_object('id',p_id,'state','pending');
END $$;

CREATE FUNCTION review_finance_access(p_id uuid,p_approve boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.finance_access_request%ROWTYPE; b public.identity_binding%ROWTYPE; m_id uuid;
BEGIN
 IF session_user <> 'anvione_finance_reviewer' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dedicated independent finance reviewer connection required'; END IF;
 SELECT * INTO r FROM public.finance_access_request WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Access request unavailable'; END IF;
 IF r.state<>'pending' THEN
   IF (r.state='approved') IS DISTINCT FROM p_approve THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Decision already recorded'; END IF;
   RETURN jsonb_build_object('id',p_id,'state',r.state);
 END IF;
 IF p_approve THEN
   IF r.expires_at IS NOT NULL AND r.expires_at<=now() THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Access request expired'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(r.issuer||chr(31)||r.subject,71));
   SELECT * INTO b FROM public.identity_binding WHERE issuer=r.issuer AND subject=r.subject;
   IF FOUND THEN
     IF b.tenant_id<>r.tenant_id OR NOT b.active THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Existing identity is unavailable for this scope'; END IF;
   ELSE
     INSERT INTO public.identity_binding(id,tenant_id,entity_id,employee_id,issuer,subject,active,roles,external_display_name)
     VALUES(gen_random_uuid(),r.tenant_id,r.entity_id,NULL,r.issuer,r.subject,true,ARRAY[]::text[],r.display_name) RETURNING * INTO b;
   END IF;
   INSERT INTO public.finance_membership(id,tenant_id,entity_id,actor_id,role,actions,expires_at,approved_request_id)
   VALUES(gen_random_uuid(),r.tenant_id,r.entity_id,b.id,r.role,r.actions,r.expires_at,p_id)
   ON CONFLICT(tenant_id,entity_id,actor_id,role) DO UPDATE SET actions=EXCLUDED.actions,expires_at=EXCLUDED.expires_at,
      active=true,version=finance_membership.version+1,approved_request_id=p_id RETURNING id INTO m_id;
 END IF;
 UPDATE public.finance_access_request SET state=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,reviewed_at=now() WHERE id=p_id;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),r.tenant_id,r.entity_id,'71000000-0000-4000-8000-000000000002','Finance reviewer','finance_reviewer',
   CASE WHEN p_approve THEN 'finance.access_approved' ELSE 'finance.access_rejected' END,p_id::text,p_id);
 RETURN jsonb_build_object('id',p_id,'state',CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,'membershipId',m_id);
END $$;

CREATE FUNCTION revoke_finance_access(p_id uuid,p_version integer,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m public.finance_membership%ROWTYPE;
BEGIN
 IF session_user <> 'anvione_finance_reviewer' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dedicated finance reviewer connection required'; END IF;
 SELECT * INTO m FROM public.finance_membership WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR m.version<>p_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Membership changed or unavailable'; END IF;
 UPDATE public.finance_membership SET active=false,version=version+1 WHERE id=p_id;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),m.tenant_id,m.entity_id,'71000000-0000-4000-8000-000000000002','Finance reviewer','finance_reviewer','finance.access_revoked',p_id::text,p_request);
 RETURN jsonb_build_object('id',p_id,'version',m.version+1,'active',false);
END $$;

ALTER FUNCTION request_finance_access(uuid,uuid,uuid,text,text,text,text,text[],timestamptz,text,text) OWNER TO anvione_finance_writer;
ALTER FUNCTION review_finance_access(uuid,boolean) OWNER TO anvione_finance_writer;
ALTER FUNCTION revoke_finance_access(uuid,integer,uuid) OWNER TO anvione_finance_writer;
REVOKE ALL ON FUNCTION request_finance_access(uuid,uuid,uuid,text,text,text,text,text[],timestamptz,text,text),review_finance_access(uuid,boolean),revoke_finance_access(uuid,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION request_finance_access(uuid,uuid,uuid,text,text,text,text,text[],timestamptz,text,text) TO anvione_finance_operator;
GRANT EXECUTE ON FUNCTION review_finance_access(uuid,boolean),revoke_finance_access(uuid,integer,uuid) TO anvione_finance_reviewer;

CREATE FUNCTION finance_roles(p_actor uuid,p_tenant uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(array_agg(DISTINCT role ORDER BY role),ARRAY[]::text[]) FROM public.finance_membership
 WHERE actor_id=p_actor AND tenant_id=p_tenant AND active AND (expires_at IS NULL OR expires_at>now());
$$;
ALTER FUNCTION finance_roles(uuid,uuid) OWNER TO anvione_identity_reader;
REVOKE ALL ON FUNCTION finance_roles(uuid,uuid) FROM PUBLIC;
-- Called only inside fixed authentication functions; runtime cannot enumerate other identities.

CREATE OR REPLACE FUNCTION resolve_identity(p_issuer text,p_subject text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('actorId',i.id,'employeeId',i.employee_id,'tenantId',i.tenant_id,'entityId',i.entity_id,
   'roles',i.roles||public.finance_roles(i.id,i.tenant_id),'name',coalesce(p.name,i.external_display_name))
 FROM public.identity_binding i JOIN public.legal_entity le ON le.tenant_id=i.tenant_id AND le.id=i.entity_id
 LEFT JOIN public.employee e ON e.id=i.employee_id AND e.tenant_id=i.tenant_id AND e.entity_id=i.entity_id
 LEFT JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 WHERE i.issuer=p_issuer AND i.subject=p_subject AND i.active
 AND ((i.employee_id IS NULL AND cardinality(public.finance_roles(i.id,i.tenant_id))>0)
   OR (e.status IN ('active','notice') AND e.joined_on<=(now() AT TIME ZONE le.timezone)::date));
$$;
CREATE OR REPLACE FUNCTION resolve_session(p_hash text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('actorId',i.id,'employeeId',i.employee_id,'tenantId',i.tenant_id,'entityId',i.entity_id,
   'role',s.role,'roles',i.roles||public.finance_roles(i.id,i.tenant_id),'name',coalesce(p.name,i.external_display_name),
   'csrfToken',s.csrf_token,'entityName',le.name)
 FROM public.app_session s JOIN public.identity_binding i ON i.id=s.actor_id
 JOIN public.legal_entity le ON le.id=i.entity_id AND le.tenant_id=i.tenant_id
 LEFT JOIN public.employee e ON e.id=i.employee_id AND e.tenant_id=i.tenant_id AND e.entity_id=i.entity_id
 LEFT JOIN public.person p ON p.id=e.person_id AND p.tenant_id=e.tenant_id
 WHERE s.token_hash=p_hash AND i.active AND s.role=ANY(i.roles||public.finance_roles(i.id,i.tenant_id))
 AND ((i.employee_id IS NULL AND s.role IN ('founder','super_admin'))
   OR (e.status IN ('active','notice') AND e.joined_on<=(now() AT TIME ZONE le.timezone)::date))
 AND s.expires_at>now() AND s.last_seen_at>now()-CASE WHEN s.role IN ('employee','manager') THEN interval '30 minutes' ELSE interval '15 minutes' END;
$$;
ALTER FUNCTION resolve_identity(text,text) OWNER TO anvione_identity_reader;
ALTER FUNCTION resolve_session(text) OWNER TO anvione_identity_reader;

CREATE FUNCTION finance_can(p_entity uuid,p_action text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.finance_membership m JOIN public.identity_binding b ON b.id=m.actor_id AND b.tenant_id=m.tenant_id
 WHERE m.tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid
 AND m.actor_id=nullif(current_setting('app.actor_id',true),'')::uuid AND m.entity_id=p_entity
 AND m.role=current_setting('app.active_role',true) AND m.role IN ('founder','super_admin')
 AND m.active AND b.active AND (m.expires_at IS NULL OR m.expires_at>now()) AND p_action=ANY(m.actions));
$$;
ALTER FUNCTION finance_can(uuid,text) OWNER TO anvione_identity_reader;
REVOKE ALL ON FUNCTION finance_can(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_can(uuid,text) TO anvione_app;

CREATE FUNCTION finance_workspace_entities() RETURNS TABLE(id uuid,name text,actions text[],version integer,expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT le.id,le.name,m.actions,m.version,m.expires_at FROM public.finance_membership m
 JOIN public.legal_entity le ON le.id=m.entity_id AND le.tenant_id=m.tenant_id
 WHERE m.actor_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND m.tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid
 AND m.role=current_setting('app.active_role',true) AND m.active
 AND (m.expires_at IS NULL OR m.expires_at>now()) AND 'workspace.read'=ANY(m.actions)
 ORDER BY le.name,le.id;
$$;
ALTER FUNCTION finance_workspace_entities() OWNER TO anvione_identity_reader;
REVOKE ALL ON FUNCTION finance_workspace_entities() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_workspace_entities() TO anvione_app;
