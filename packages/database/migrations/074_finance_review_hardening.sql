-- Independent review: fail closed for NULL expected versions and grant only
-- currently implemented capability families. Future domains widen these checks.
CREATE INDEX finance_membership_actor_idx ON finance_membership(actor_id,tenant_id) WHERE active;
ALTER TABLE finance_access_request ADD CONSTRAINT finance_access_current_actions CHECK(actions <@ ARRAY['workspace.read','accounting.read']);
ALTER TABLE finance_membership ADD CONSTRAINT finance_membership_current_actions CHECK(actions <@ ARRAY['workspace.read','accounting.read']);
CREATE OR REPLACE FUNCTION revoke_finance_access(p_id uuid,p_version integer,p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m public.finance_membership%ROWTYPE;
BEGIN
 IF session_user <> 'anvione_finance_reviewer' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Dedicated finance reviewer connection required'; END IF;
 SELECT * INTO m FROM public.finance_membership WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR m.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='Membership changed or unavailable'; END IF;
 UPDATE public.finance_membership SET active=false,version=version+1 WHERE id=p_id;
 INSERT INTO public.audit_event(id,tenant_id,entity_id,actor_id,actor_label,role,action,target,request_id)
 VALUES(gen_random_uuid(),m.tenant_id,m.entity_id,'71000000-0000-4000-8000-000000000002','Finance reviewer','finance_reviewer','finance.access_revoked',p_id::text,p_request);
 RETURN jsonb_build_object('id',p_id,'version',m.version+1,'active',false);
END $$;

