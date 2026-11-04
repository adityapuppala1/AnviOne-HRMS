-- A renewed/reassigned grant must not revive a token invalidated by revocation.
-- Only fixed writer functions receive this privilege; operator/checker cannot delete sessions directly.
GRANT DELETE ON app_session TO anvione_finance_writer;
CREATE OR REPLACE FUNCTION review_finance_access(p_id uuid,p_approve boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.finance_access_request%ROWTYPE; expected integer; b public.identity_binding%ROWTYPE; m_id uuid; current_version integer;
BEGIN
 IF session_user <> 'anvione_finance_reviewer' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dedicated independent finance reviewer connection required'; END IF;
 SELECT * INTO r FROM public.finance_access_request WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Access request unavailable'; END IF;
 IF r.state<>'pending' THEN
   IF (r.state='approved') IS DISTINCT FROM p_approve THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Decision already recorded'; END IF;
   RETURN jsonb_build_object('id',p_id,'state',r.state,'membershipId',r.membership_id,'version',r.membership_version);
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
   SELECT version INTO current_version FROM public.finance_membership WHERE tenant_id=r.tenant_id AND entity_id=r.entity_id AND actor_id=b.id AND role=r.role FOR UPDATE;
   IF r.expected_membership_version IS NULL OR coalesce(current_version,0)<>r.expected_membership_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Membership changed since this request; prepare a new request'; END IF;
   INSERT INTO public.finance_membership(id,tenant_id,entity_id,actor_id,role,actions,expires_at,approved_request_id)
   VALUES(gen_random_uuid(),r.tenant_id,r.entity_id,b.id,r.role,r.actions,r.expires_at,p_id)
   ON CONFLICT(tenant_id,entity_id,actor_id,role) DO UPDATE SET actions=EXCLUDED.actions,expires_at=EXCLUDED.expires_at,
      active=true,version=finance_membership.version+1,approved_request_id=p_id WHERE finance_membership.version=r.expected_membership_version RETURNING id INTO m_id;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Membership changed'; END IF;
 END IF;
 IF p_approve THEN DELETE FROM public.app_session WHERE actor_id=b.id AND role=r.role; END IF;
 UPDATE public.finance_access_request SET state=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,reviewed_at=now(),membership_id=m_id,membership_version=CASE WHEN p_approve THEN coalesce(current_version,0)+1 END WHERE id=p_id;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),r.tenant_id,r.entity_id,'71000000-0000-4000-8000-000000000002','Finance reviewer','finance_reviewer',
   CASE WHEN p_approve THEN 'finance.access_approved' ELSE 'finance.access_rejected' END,p_id::text,p_id);
 RETURN jsonb_build_object('id',p_id,'state',CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,'membershipId',m_id,'version',CASE WHEN p_approve THEN coalesce(current_version,0)+1 END);
END $$;


CREATE OR REPLACE FUNCTION revoke_finance_access(p_id uuid,p_version integer,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m public.finance_membership%ROWTYPE;
BEGIN
 IF session_user <> 'anvione_finance_reviewer' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dedicated finance reviewer connection required'; END IF;
 SELECT * INTO m FROM public.finance_membership WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR m.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Membership changed or unavailable'; END IF;
 UPDATE public.finance_membership SET active=false,version=version+1 WHERE id=p_id;
 DELETE FROM public.app_session WHERE actor_id=m.actor_id AND role=m.role;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),m.tenant_id,m.entity_id,'71000000-0000-4000-8000-000000000002','Finance reviewer','finance_reviewer','finance.access_revoked',p_id::text,p_request);
 RETURN jsonb_build_object('id',p_id,'version',m.version+1,'active',false);
END $$;

