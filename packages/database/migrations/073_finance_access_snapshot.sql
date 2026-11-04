-- Bind each approval to the membership version observed by its maker.
-- Old pending requests have no snapshot and must be prepared again.
ALTER TABLE finance_access_request ADD COLUMN expected_membership_version integer;
ALTER TABLE finance_access_request ADD COLUMN membership_id uuid;
ALTER TABLE finance_access_request ADD COLUMN membership_version integer;
ALTER TABLE identity_binding DROP CONSTRAINT identity_binding_external_check;
ALTER TABLE identity_binding ADD CONSTRAINT identity_binding_external_check CHECK (
  employee_id IS NOT NULL OR (cardinality(roles)=0 AND external_display_name IS NOT NULL AND length(btrim(external_display_name)) BETWEEN 2 AND 120)
);
CREATE OR REPLACE FUNCTION request_finance_access(p_id uuid,p_tenant uuid,p_entity uuid,p_issuer text,p_subject text,
 p_name text,p_role text,p_actions text[],p_expiry timestamptz,p_identity_evidence text,p_approval_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.finance_access_request%ROWTYPE; expected integer;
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
 SELECT coalesce((SELECT m.version FROM public.finance_membership m JOIN public.identity_binding b ON b.id=m.actor_id AND b.tenant_id=m.tenant_id WHERE b.issuer=p_issuer AND b.subject=p_subject AND m.tenant_id=p_tenant AND m.entity_id=p_entity AND m.role=p_role),0) INTO expected;
 INSERT INTO public.finance_access_request(expected_membership_version,id,tenant_id,entity_id,issuer,subject,display_name,role,actions,expires_at,identity_evidence,approval_evidence)
 VALUES(expected,p_id,p_tenant,p_entity,p_issuer,p_subject,p_name,p_role,p_actions,p_expiry,p_identity_evidence,p_approval_evidence);
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),p_tenant,p_entity,'71000000-0000-4000-8000-000000000001','Finance operator','finance_operator','finance.access_requested',p_id::text,p_id);
 RETURN jsonb_build_object('id',p_id,'state','pending');
END $$;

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
 UPDATE public.finance_access_request SET state=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,reviewed_at=now(),membership_id=m_id,membership_version=CASE WHEN p_approve THEN coalesce(current_version,0)+1 END WHERE id=p_id;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),r.tenant_id,r.entity_id,'71000000-0000-4000-8000-000000000002','Finance reviewer','finance_reviewer',
   CASE WHEN p_approve THEN 'finance.access_approved' ELSE 'finance.access_rejected' END,p_id::text,p_id);
 RETURN jsonb_build_object('id',p_id,'state',CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,'membershipId',m_id,'version',CASE WHEN p_approve THEN coalesce(current_version,0)+1 END);
END $$;

